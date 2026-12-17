import { describe, expect, it } from 'vitest';

import { restaurantThemeSchema } from '../theme.js';
import {
  e164PhoneSchema,
  enabledLocalesSchema,
  initialEnabledLocales,
  instagramHandleSchema,
  listExchangeRatesQuerySchema,
  phoneSchema,
  restaurantSettingsIssues,
  setExchangeRateSchema,
  slugAvailabilityQuerySchema,
  timeZoneSchema,
  updateRestaurantSchema,
} from './restaurants.js';

const ok = (input: unknown) => updateRestaurantSchema.safeParse(input).success;

describe('updateRestaurantSchema (ADR-037)', () => {
  it('accepts any one section on its own', () => {
    for (const patch of [
      { name: { en: 'Beit Tayta', ar: 'بيت تيتا' } },
      { description: null, address: { ar: 'مار مخايل' }, city: 'Beirut' },
      { phone: '01 234 567', whatsappNumber: '+961 70 123 456', instagramHandle: '@BeitTayta' },
      { defaultLocale: 'ar', enabledLocales: ['ar', 'en'] },
      { taxRateBps: 1_100, serviceChargeBps: 1_000, lbpRoundingStep: 5_000 },
      { orderingMode: 'diner_with_approval', lockNewJoinersDefault: true },
      { theme: { preset: 'sumac', primaryColor: '#AA3355' } },
      { menuLayout: 'category' },
      { openingHours: [{ day: 5, open: '18:00', close: '02:00' }] },
      { timezone: 'Asia/Beirut' },
    ]) {
      expect(ok(patch), JSON.stringify(patch)).toBe(true);
    }
  });

  it('refuses an empty patch and fields that are not settings', () => {
    for (const patch of [
      {},
      { lbpRate: 90_000 },
      { status: 'live' },
      { organizationId: '0199f2a4-5b6c-7d8e-9f01-23456789abcd' },
      { aiAssistantEnabled: false },
      { publishedMenuVersionId: null },
      { slugChangedAt: null },
    ]) {
      expect(ok(patch), JSON.stringify(patch)).toBe(false);
    }
  });

  it('takes a logo and a cover by asset ID, or null to remove one', () => {
    const id = '0199f2a4-5b6c-7d8e-9f01-23456789abcd';
    expect(ok({ logoAssetId: id })).toBe(true);
    expect(ok({ coverAssetId: id, logoAssetId: null })).toBe(true);
    for (const patch of [
      { logoAssetId: 'logo.png' },
      { coverAssetId: '' },
      { logo: { assetId: id } },
      { cover: null },
    ]) {
      expect(ok(patch), JSON.stringify(patch)).toBe(false);
    }
  });

  it('takes one of the two menu layouts, never null (ADR-050)', () => {
    expect(ok({ menuLayout: 'list' })).toBe(true);
    expect(ok({ menuLayout: 'category' })).toBe(true);
    for (const menuLayout of [null, '', 'tabs', 'LIST']) expect(ok({ menuLayout })).toBe(false);
  });

  it('allows only the LBP rounding steps 0, 1000, 5000 and 10000', () => {
    for (const step of [0, 1_000, 5_000, 10_000]) expect(ok({ lbpRoundingStep: step })).toBe(true);
    for (const step of [500, 2_000, 2_500, 50_000, -1_000, 1_000.5]) {
      expect(ok({ lbpRoundingStep: step }), String(step)).toBe(false);
    }
    expect(ok({ lbpRoundingMode: 'up' })).toBe(true);
    expect(ok({ lbpRoundingMode: 'down' })).toBe(false);
  });

  it('keeps tax and service between 0 and 3000 basis points, whole numbers only', () => {
    for (const field of ['taxRateBps', 'serviceChargeBps']) {
      expect(ok({ [field]: 0 })).toBe(true);
      expect(ok({ [field]: 3_000 })).toBe(true);
      for (const bad of [-1, 3_001, 10_000, 11.5, '1100']) {
        expect(ok({ [field]: bad }), `${field} ${String(bad)}`).toBe(false);
      }
    }
  });

  it('requires the default language among the enabled ones when both are sent', () => {
    expect(ok({ defaultLocale: 'fr', enabledLocales: ['en', 'ar'] })).toBe(false);
    const result = updateRestaurantSchema.safeParse({
      defaultLocale: 'fr',
      enabledLocales: ['en', 'ar'],
    });
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([['enabledLocales']]);
    // One of the two alone is checked against the saved restaurant by the API.
    expect(ok({ defaultLocale: 'fr' })).toBe(true);
  });

  it('normalises the slug, the WhatsApp number, the handle and the languages', () => {
    expect(
      updateRestaurantSchema.parse({
        slug: ' Beit-Tayta-2 ',
        whatsappNumber: '+961 (70) 123-456',
        instagramHandle: '@Beit.Tayta',
        enabledLocales: ['fr', 'ar', 'en'],
        theme: { preset: 'plain', primaryColor: '#AABBCC' },
      }),
    ).toEqual({
      slug: 'beit-tayta-2',
      whatsappNumber: '+96170123456',
      instagramHandle: 'beit.tayta',
      enabledLocales: ['en', 'ar', 'fr'],
      theme: { preset: 'plain', primaryColor: '#aabbcc' },
    });
  });

  it('clears optional profile fields with null but never the name or the slug', () => {
    for (const field of [
      'description',
      'address',
      'city',
      'phone',
      'whatsappNumber',
      'instagramHandle',
      'serviceChargeLabel',
    ]) {
      expect(ok({ [field]: null }), field).toBe(true);
    }
    for (const field of ['name', 'slug', 'timezone', 'theme', 'openingHours', 'taxRateBps']) {
      expect(ok({ [field]: null }), field).toBe(false);
    }
  });

  it('refuses overlapping opening hours', () => {
    expect(
      ok({
        openingHours: [
          { day: 1, open: '12:00', close: '16:00' },
          { day: 1, open: '15:00', close: '23:00' },
        ],
      }),
    ).toBe(false);
  });
});

describe('field rules', () => {
  it('takes WhatsApp numbers in international format only', () => {
    for (const value of ['+96170123456', '+1 415 555 0100', '+44 (20) 7946-0958']) {
      expect(e164PhoneSchema.safeParse(value).success, value).toBe(true);
    }
    for (const value of [
      '70123456',
      '0096170123456',
      '+0123456789',
      '+961',
      '+9617012345678901',
      'call me',
    ]) {
      expect(e164PhoneSchema.safeParse(value).success, value).toBe(false);
    }
  });

  it('takes a printed phone number with digits, spaces and brackets', () => {
    for (const value of ['01 234 567', '+961 1 234 567', '(01) 234-567']) {
      expect(phoneSchema.safeParse(value).success, value).toBe(true);
    }
    for (const value of ['1234', 'call 01 234 567', '01 234 567 ext', '+']) {
      expect(phoneSchema.safeParse(value).success, value).toBe(false);
    }
  });

  it('takes Instagram handles without the @', () => {
    expect(instagramHandleSchema.parse('@Beit_Tayta')).toBe('beit_tayta');
    for (const value of ['beit tayta', '', '@', 'x'.repeat(31), 'https://instagram.com/x']) {
      expect(instagramHandleSchema.safeParse(value).success, value).toBe(false);
    }
  });

  it('takes IANA timezones in their canonical spelling', () => {
    expect(timeZoneSchema.parse('Asia/Beirut')).toBe('Asia/Beirut');
    expect(timeZoneSchema.parse('asia/beirut')).toBe('Asia/Beirut');
    for (const value of ['Mars/Olympus', 'GMT+2:30:99', '']) {
      expect(timeZoneSchema.safeParse(value).success, value).toBe(false);
    }
  });

  it('takes each language once, stored English first', () => {
    expect(enabledLocalesSchema.parse(['ar', 'en'])).toEqual(['en', 'ar']);
    for (const value of [[], ['en', 'en'], ['de'], ['en', 'ar', 'fr', 'en']]) {
      expect(enabledLocalesSchema.safeParse(value).success, JSON.stringify(value)).toBe(false);
    }
  });

  it('takes a preset and an optional #rrggbb primary colour', () => {
    expect(restaurantThemeSchema.parse({ preset: 'zaatar' })).toEqual({ preset: 'zaatar' });
    for (const value of [
      {},
      { preset: 'neon' },
      { preset: 'zaatar', primaryColor: 'red' },
      { preset: 'zaatar', primaryColor: '#abc' },
      { preset: 'zaatar', dark: true },
    ]) {
      expect(restaurantThemeSchema.safeParse(value).success, JSON.stringify(value)).toBe(false);
    }
  });
});

describe('restaurantSettingsIssues', () => {
  it('flags a default language that is not enabled', () => {
    expect(restaurantSettingsIssues({ defaultLocale: 'en', enabledLocales: ['en', 'ar'] })).toEqual(
      [],
    );
    const issues = restaurantSettingsIssues({ defaultLocale: 'fr', enabledLocales: ['en'] });
    expect(issues.map((issue) => issue.path)).toEqual([['enabledLocales']]);
  });
});

describe('a new restaurant', () => {
  it('starts with English and Arabic, plus its default language', () => {
    expect(initialEnabledLocales('en')).toEqual(['en', 'ar']);
    expect(initialEnabledLocales('ar')).toEqual(['en', 'ar']);
    expect(initialEnabledLocales('fr')).toEqual(['en', 'ar', 'fr']);
  });
});

describe('exchange rate and slug queries', () => {
  it('takes a whole, positive LBP rate under the typo ceiling', () => {
    expect(setExchangeRateSchema.parse({ lbpRate: 89_500 })).toEqual({ lbpRate: 89_500 });
    for (const lbpRate of [0, -1, 89_500.5, 10_000_001, '89500']) {
      expect(setExchangeRateSchema.safeParse({ lbpRate }).success, String(lbpRate)).toBe(false);
    }
  });

  it('pages the history and normalises the slug to check', () => {
    expect(listExchangeRatesQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(listExchangeRatesQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
    expect(slugAvailabilityQuerySchema.parse({ slug: ' Beit-Tayta ' })).toEqual({
      slug: 'beit-tayta',
    });
    expect(slugAvailabilityQuerySchema.safeParse({ slug: 'no spaces' }).success).toBe(false);
  });
});
