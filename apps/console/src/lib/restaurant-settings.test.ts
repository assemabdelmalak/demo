import { type FieldValues, type ResolverOptions } from 'react-hook-form';
import { describe, expect, it } from 'vitest';

import {
  chargesInput,
  chargesResolver,
  chargesToForm,
  createRestaurantInput,
  createRestaurantResolver,
  type CreateRestaurantForm,
  languagesResolver,
  localizedFromForm,
  localizedToForm,
  nextOpeningHoursSlot,
  openingHoursResolver,
  openingHoursToForm,
  profileInput,
  profileResolver,
  profileToForm,
  type RestaurantDetail,
  serverFieldErrors,
  themeInput,
  themeResolver,
  exchangeRateResolver,
  orderingResolver,
  orderingToForm,
  type MenuLayoutForm,
  menuLayoutResolver,
  menuLayoutToForm,
  SETTINGS_SECTIONS,
} from './restaurant-settings';

const restaurant: RestaurantDetail = {
  id: '0199f2a4-5b6c-7d8e-9f01-23456789abcd',
  organizationId: '0199f2a4-5b6c-7d8e-9f01-23456789abce',
  slug: 'beit-tayta',
  name: { en: 'Beit Tayta', ar: 'بيت تيتا' },
  status: 'draft',
  defaultLocale: 'ar',
  timezone: 'Asia/Beirut',
  createdAt: '2026-12-08T10:00:00.000Z',
  description: null,
  address: { ar: 'مار مخايل' },
  city: 'Beirut',
  phone: null,
  whatsappNumber: '+96170123456',
  instagramHandle: null,
  openingHours: [{ day: 5, open: '12:00', close: '01:00' }],
  enabledLocales: ['en', 'ar'],
  baseCurrency: 'USD',
  showSecondaryCurrency: true,
  lbpRate: 89_500,
  lbpRoundingStep: 5_000,
  lbpRoundingMode: 'nearest',
  taxRateBps: 1_100,
  taxInclusive: true,
  taxAppliesToService: false,
  serviceChargeBps: 1_050,
  serviceChargeLabel: null,
  orderingMode: 'diner_with_approval',
  groupOrderingEnabled: true,
  requireStaffApproval: true,
  lockNewJoinersDefault: false,
  theme: { preset: 'zaatar' },
  menuLayout: 'list',
  logoAssetId: null,
  coverAssetId: null,
  logo: null,
  cover: null,
  slugChangedAt: null,
  updatedAt: '2026-12-08T10:00:00.000Z',
};

/** What react-hook-form passes a resolver, for any form. */
function options<F extends FieldValues>(): ResolverOptions<F> {
  return { fields: {}, shouldUseNativeValidation: false };
}

/** The error types a resolver sets, by dotted path. */
async function errorTypes<F extends object>(
  resolver: (values: F, context: unknown, options: ResolverOptions<F>) => unknown,
  values: F,
): Promise<Record<string, string>> {
  const result = (await resolver(values, undefined, options<F>())) as {
    errors: Record<string, unknown>;
  };
  const found: Record<string, string> = {};
  const walk = (node: unknown, path: string) => {
    if (!node || typeof node !== 'object') return;
    const { type } = node as { type?: unknown };
    if (typeof type === 'string') found[path] = type;
    for (const [key, child] of Object.entries(node)) {
      if (key !== 'ref' && key !== 'type' && key !== 'message') {
        walk(child, path ? `${path}.${key}` : key);
      }
    }
  };
  walk(result.errors, '');
  return found;
}

describe('localized text in forms', () => {
  it('fills every language and keeps only those with text', () => {
    expect(localizedToForm({ ar: 'بيت' })).toEqual({ en: '', ar: 'بيت', fr: '' });
    expect(localizedToForm(null)).toEqual({ en: '', ar: '', fr: '' });
    expect(localizedFromForm({ en: ' ', ar: 'بيت', fr: '' })).toEqual({ ar: 'بيت' });
    expect(localizedFromForm({ en: '', ar: '  ', fr: '' })).toBeNull();
  });
});

describe('create restaurant', () => {
  const form: CreateRestaurantForm = {
    name: 'بيت تيتا',
    slug: 'Beit-Tayta',
    defaultLocale: 'ar',
    baseCurrency: 'LBP',
  };

  it('sends the name in the main language the owner picked', () => {
    expect(createRestaurantInput(form)).toEqual({
      name: { ar: 'بيت تيتا' },
      slug: 'Beit-Tayta',
      defaultLocale: 'ar',
      baseCurrency: 'LBP',
    });
  });

  it('hands the submit handler what the API will store', async () => {
    const result = await createRestaurantResolver(form, undefined, options());
    expect(result.values).toEqual({
      name: { ar: 'بيت تيتا' },
      slug: 'beit-tayta',
      defaultLocale: 'ar',
      baseCurrency: 'LBP',
    });
  });

  it('shows name issues on the one name field', async () => {
    expect(await errorTypes(createRestaurantResolver, { ...form, name: '  ', slug: 'x' })).toEqual({
      name: 'too_small',
      slug: 'invalid_format',
    });
    expect(await errorTypes(createRestaurantResolver, { ...form, name: 'x'.repeat(101) })).toEqual({
      name: 'too_big',
    });
  });
});

describe('profile', () => {
  it('round-trips the restaurant, with empty text for nothing', () => {
    const form = profileToForm(restaurant);
    expect(form.phone).toBe('');
    expect(form.description).toEqual({ en: '', ar: '', fr: '' });
    expect(profileInput(form)).toEqual({
      name: { en: 'Beit Tayta', ar: 'بيت تيتا' },
      slug: 'beit-tayta',
      description: null,
      address: { ar: 'مار مخايل' },
      city: 'Beirut',
      phone: null,
      whatsappNumber: '+96170123456',
      instagramHandle: null,
      timezone: 'Asia/Beirut',
    });
  });

  it('checks each field as the API does', async () => {
    const form = {
      ...profileToForm(restaurant),
      name: { en: '', ar: '', fr: '' },
      phone: '12',
      whatsappNumber: '70 123 456',
      instagramHandle: 'has space',
      timezone: 'Mars/Olympus',
      description: { en: 'x'.repeat(501), ar: '', fr: '' },
    };
    expect(await errorTypes(profileResolver, form)).toEqual({
      name: 'custom',
      phone: 'invalid_format',
      whatsappNumber: 'invalid_format',
      instagramHandle: 'invalid_format',
      timezone: 'custom',
      'description.en': 'too_big',
    });
  });

  it('normalises what it accepts', async () => {
    const form = {
      ...profileToForm(restaurant),
      whatsappNumber: '+961 (70) 123-456',
      instagramHandle: '@BeitTayta',
      timezone: 'asia/beirut',
    };
    const result = await profileResolver(form, undefined, options());
    expect(result.values).toMatchObject({
      whatsappNumber: '+96170123456',
      instagramHandle: 'beittayta',
      timezone: 'Asia/Beirut',
    });
  });
});

describe('opening hours', () => {
  it('keeps days as strings in the form and numbers on the wire', async () => {
    const form = openingHoursToForm(restaurant);
    expect(form).toEqual({ openingHours: [{ day: '5', open: '12:00', close: '01:00' }] });
    const result = await openingHoursResolver(form, undefined, options());
    expect(result.values).toEqual({ openingHours: [{ day: 5, open: '12:00', close: '01:00' }] });
  });

  it('marks overlaps, equal times and bad times on their rows', async () => {
    const types = await errorTypes(openingHoursResolver, {
      openingHours: [
        { day: '5', open: '12:00', close: '01:00' },
        { day: '6', open: '00:30', close: '10:00' },
        { day: '1', open: '09:00', close: '09:00' },
        { day: '2', open: '9am', close: '17:00' },
      ],
    });
    expect(types).toEqual({
      'openingHours.1': 'custom',
      'openingHours.2.close': 'custom',
      'openingHours.3.open': 'invalid_format',
    });
  });

  it('suggests the next day at the same times', () => {
    expect(nextOpeningHoursSlot([])).toEqual({ day: '1', open: '12:00', close: '23:00' });
    expect(nextOpeningHoursSlot([{ day: '6', open: '18:00', close: '02:00' }])).toEqual({
      day: '0',
      open: '18:00',
      close: '02:00',
    });
  });
});

describe('languages', () => {
  it('needs the main language among the enabled ones', async () => {
    expect(
      await errorTypes(languagesResolver, { defaultLocale: 'fr', enabledLocales: ['en', 'ar'] }),
    ).toEqual({ enabledLocales: 'custom' });
    expect(
      await errorTypes(languagesResolver, { defaultLocale: 'en', enabledLocales: [] }),
    ).toEqual({ enabledLocales: 'too_small' });
    const result = await languagesResolver(
      { defaultLocale: 'ar', enabledLocales: ['ar', 'en'] },
      undefined,
      options(),
    );
    expect(result.values).toEqual({ defaultLocale: 'ar', enabledLocales: ['en', 'ar'] });
  });
});

describe('charges', () => {
  it('shows basis points as percentages and sends them back as basis points', () => {
    const form = chargesToForm(restaurant);
    expect(form).toMatchObject({ taxRate: '11', serviceCharge: '10.5', lbpRoundingStep: '5000' });
    expect(chargesInput({ ...form, taxRate: '11.25' })).toMatchObject({
      taxRateBps: 1_125,
      serviceChargeBps: 1_050,
      lbpRoundingStep: 5_000,
      serviceChargeLabel: null,
    });
  });

  it('marks the percentage fields, not the basis-point names', async () => {
    const form = chargesToForm(restaurant);
    expect(
      await errorTypes(chargesResolver, { ...form, taxRate: 'eleven', serviceCharge: '31' }),
    ).toEqual({ taxRate: 'invalid_type', serviceCharge: 'too_big' });
    expect(await errorTypes(chargesResolver, { ...form, lbpRoundingStep: '2000' })).toEqual({
      lbpRoundingStep: 'custom',
    });
  });
});

describe('exchange rate', () => {
  it('reads the rate as typed and checks its range', async () => {
    const result = await exchangeRateResolver({ lbpRate: '٨٩٬٥٠٠' }, undefined, options());
    expect(result.values).toEqual({ lbpRate: 89_500 });
    expect(await errorTypes(exchangeRateResolver, { lbpRate: '89.5' })).toEqual({
      lbpRate: 'invalid_type',
    });
    expect(await errorTypes(exchangeRateResolver, { lbpRate: '0' })).toEqual({
      lbpRate: 'too_small',
    });
    expect(await errorTypes(exchangeRateResolver, { lbpRate: '100000000' })).toEqual({
      lbpRate: 'too_big',
    });
  });
});

describe('ordering', () => {
  it('leaves the staff-approval column to the ordering mode', async () => {
    const form = orderingToForm(restaurant);
    expect(form).toEqual({
      orderingMode: 'diner_with_approval',
      groupOrderingEnabled: true,
      lockNewJoinersDefault: false,
    });
    const result = await orderingResolver(form, undefined, options());
    expect(result.values).toEqual(form);
  });
});

describe('menu layout (ADR-050)', () => {
  it('sends the chosen layout and refuses one it does not know', async () => {
    expect(menuLayoutToForm(restaurant)).toEqual({ menuLayout: 'list' });
    const result = await menuLayoutResolver({ menuLayout: 'category' }, undefined, options());
    expect(result.values).toEqual({ menuLayout: 'category' });
    const unknownLayout = { menuLayout: 'tabs' } as unknown as MenuLayoutForm;
    expect(await errorTypes(menuLayoutResolver, unknownLayout)).toEqual({
      menuLayout: 'invalid_value',
    });
  });

  it('sits between ordering and theme on the settings page', () => {
    expect(SETTINGS_SECTIONS.slice(-3)).toEqual(['ordering', 'layout', 'theme']);
  });
});

describe('theme', () => {
  it('sends no colour for "use the style\'s colour" and checks a typed one', async () => {
    expect(themeInput({ preset: 'sumac', primaryColor: ' ' })).toEqual({
      theme: { preset: 'sumac' },
    });
    const result = await themeResolver(
      { preset: 'sumac', primaryColor: '#AA3355' },
      undefined,
      options(),
    );
    expect(result.values).toEqual({ theme: { preset: 'sumac', primaryColor: '#aa3355' } });
    expect(await errorTypes(themeResolver, { preset: 'sumac', primaryColor: 'red' })).toEqual({
      primaryColor: 'invalid_format',
    });
  });
});

describe('serverFieldErrors', () => {
  it('marks a taken slug and each refused field where the form shows it', () => {
    expect(serverFieldErrors({ kind: 'code', code: 'SLUG_TAKEN', status: 409 })).toEqual({
      slug: 'taken',
    });
    expect(
      serverFieldErrors(
        { kind: 'code', code: 'VALIDATION_FAILED', status: 400, fields: ['taxRateBps', 'phone'] },
        (path) => (path === 'taxRateBps' ? 'taxRate' : path),
      ),
    ).toEqual({ taxRate: 'server', phone: 'server' });
    expect(serverFieldErrors({ kind: 'network' })).toEqual({});
    expect(serverFieldErrors({ kind: 'code', code: 'SLUG_LOCKED', status: 409 })).toEqual({});
  });
});
