import { describe, expect, it } from 'vitest';

import {
  analyticsSearchQuery,
  ANALYTICS_LIMITS,
  decodeMenuEventRecord,
  encodeMenuEventRecord,
  MENU_EVENT_TYPES,
  MENU_EVENTS_STREAM,
  menuEventBatchSchema,
  menuEventInputSchema,
  type MenuEventScope,
  PHASE_3_EVENT_TYPES,
  prepareMenuEvents,
} from './analytics.js';
import { uuidv7 } from './ids.js';

const NOW = new Date('2026-12-12T10:00:00.000Z');
const dish = uuidv7();
const category = uuidv7();
const deviceId = uuidv7();
const scope: MenuEventScope = {
  organizationId: uuidv7(),
  restaurantId: uuidv7(),
  timezone: 'Asia/Beirut',
  dishIds: new Set([dish]),
  categoryIds: new Set([category]),
};

const at = (msBeforeNow: number) => new Date(NOW.getTime() - msBeforeNow).toISOString();
const event = (fields: Record<string, unknown>) => ({
  id: uuidv7(),
  occurredAt: at(1_000),
  ...fields,
});
const prepare = (inputs: unknown[]) => prepareMenuEvents(inputs, { scope, deviceId, now: NOW });

describe('analytics event types (ADR-056)', () => {
  it('names every DATA_MODEL type, Phase 3 sending the first six', () => {
    expect(MENU_EVENT_TYPES).toHaveLength(13);
    expect(PHASE_3_EVENT_TYPES).toEqual([
      'scan',
      'menu_view',
      'category_view',
      'dish_view',
      'search',
      'filter',
    ]);
  });

  it('accepts later phases’ types with the common fields and an optional dish only', () => {
    for (const type of MENU_EVENT_TYPES.slice(6)) {
      expect(menuEventInputSchema.safeParse(event({ type })).success).toBe(true);
      expect(menuEventInputSchema.safeParse(event({ type, dishId: dish })).success).toBe(true);
      expect(menuEventInputSchema.safeParse(event({ type, note: 'hi' })).success).toBe(false);
    }
  });

  it('refuses unknown fields, so nothing extra can be smuggled in', () => {
    expect(menuEventInputSchema.safeParse(event({ type: 'menu_view' })).success).toBe(true);
    for (const extra of [{ ip: '1.2.3.4' }, { userAgent: 'x' }, { payload: { a: 1 } }]) {
      expect(menuEventInputSchema.safeParse(event({ type: 'menu_view', ...extra })).success).toBe(
        false,
      );
    }
    expect(menuEventInputSchema.safeParse(event({ type: 'dish_view' })).success).toBe(false);
  });

  it('takes 1 to 50 events for one restaurant, nothing else in the envelope', () => {
    const restaurantId = uuidv7();
    const many = (n: number) => Array.from({ length: n }, () => event({ type: 'menu_view' }));
    expect(menuEventBatchSchema.safeParse({ restaurantId, events: many(50) }).success).toBe(true);
    expect(menuEventBatchSchema.safeParse({ restaurantId, events: many(51) }).success).toBe(false);
    expect(menuEventBatchSchema.safeParse({ restaurantId, events: [] }).success).toBe(false);
    expect(
      menuEventBatchSchema.safeParse({ restaurantId, events: many(1), sessionId: uuidv7() })
        .success,
    ).toBe(false);
  });
});

describe('analyticsSearchQuery', () => {
  it('keeps the normalised words of a search', () => {
    expect(analyticsSearchQuery('  Fattoûsh, SALAD! ')).toBe('fattoush salad');
    expect(analyticsSearchQuery('فَتّوش')).toBe('فتوش');
    expect(analyticsSearchQuery('?!')).toBeUndefined();
  });

  it('drops a word with more than four digits: a phone number is not a dish', () => {
    expect(analyticsSearchQuery('call 70123456 hummus')).toBe('call hummus');
    expect(analyticsSearchQuery('٧٠١٢٣٤٥٦')).toBeUndefined();
    expect(analyticsSearchQuery('7up 2024')).toBe('7up 2024');
  });

  it('keeps at most 8 words and 64 characters', () => {
    expect(analyticsSearchQuery('a b c d e f g h i j')).toBe('a b c d e f g h');
    const long = analyticsSearchQuery(`${'x'.repeat(40)} ${'y'.repeat(30)} z`) ?? '';
    expect(long).toBe('x'.repeat(40));
    expect(long.length).toBeLessThanOrEqual(ANALYTICS_LIMITS.queryMaxLength);
  });
});

describe('prepareMenuEvents', () => {
  it('keeps valid events as stream records, with no address or user agent', () => {
    const view = event({ type: 'dish_view', dishId: dish, locale: 'ar' });
    const { events, dropped } = prepare([view]);
    expect(dropped).toBe(0);
    expect(events).toEqual([
      {
        dedupeKey: `${MENU_EVENTS_STREAM.seenPrefix}event:${deviceId}:${view.id}`,
        record: {
          organizationId: scope.organizationId,
          restaurantId: scope.restaurantId,
          deviceId,
          type: 'dish_view',
          dishId: dish,
          categoryId: null,
          payload: null,
          locale: 'ar',
          occurredAt: view.occurredAt,
        },
      },
    ]);
  });

  it('drops dishes and categories that are not on the current menu', () => {
    const { events, dropped } = prepare([
      event({ type: 'dish_view', dishId: uuidv7() }),
      event({ type: 'category_view', categoryId: uuidv7() }),
      event({ type: 'add_to_cart', dishId: uuidv7() }),
      event({ type: 'category_view', categoryId: category }),
    ]);
    expect(dropped).toBe(3);
    expect(events.map((kept) => kept.record.categoryId)).toEqual([category]);
  });

  it('drops invalid and stale events, and sets a clock running ahead back to now', () => {
    const { events, dropped } = prepare([
      { type: 'menu_view' },
      'menu_view',
      event({ type: 'menu_view', occurredAt: at(ANALYTICS_LIMITS.maxAgeMs + 1_000) }),
      event({ type: 'menu_view', occurredAt: at(-ANALYTICS_LIMITS.maxClockAheadMs - 1_000) }),
      event({ type: 'menu_view', occurredAt: at(-60_000) }),
    ]);
    expect(dropped).toBe(4);
    expect(events.map((kept) => kept.record.occurredAt)).toEqual([NOW.toISOString()]);
  });

  it('stores a search as its normalised words and drops one with nothing left', () => {
    const { events, dropped } = prepare([
      event({ type: 'search', query: 'Kebbé 961123456', results: 2 }),
      event({ type: 'search', query: '123456789', results: 0 }),
    ]);
    expect(dropped).toBe(1);
    expect(events[0]?.record.payload).toEqual({ query: 'kebbe', results: 2 });
  });

  it('stores a filter’s choices from the fixed lists only', () => {
    const filter = { diets: ['vegan'], avoid: ['peanuts'], maxPrice: 1_500, maxSpice: 1 };
    const { events } = prepare([event({ type: 'filter', ...filter })]);
    expect(events[0]?.record.payload).toEqual(filter);
    expect(prepare([event({ type: 'filter', ...filter, diets: ['keto'] })]).dropped).toBe(1);
    expect(prepare([event({ type: 'filter', ...filter, maxSpice: 3 })]).dropped).toBe(1);
  });

  it('counts a scan once per device, restaurant and local day', () => {
    // 23:30 UTC on the 11th is already the 12th in Beirut.
    const late = new Date('2026-12-11T23:30:00.000Z').toISOString();
    const morning = new Date('2026-12-12T08:00:00.000Z').toISOString();
    const keys = prepare([
      event({ type: 'scan', occurredAt: late }),
      event({ type: 'scan', occurredAt: morning }),
    ]).events.map((kept) => kept.dedupeKey);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[0]).toBe(
      `${MENU_EVENTS_STREAM.seenPrefix}scan:${scope.restaurantId}:${deviceId}:2026-12-12`,
    );
  });
});

describe('stream records', () => {
  it('round-trips a record and refuses anything else', () => {
    const [kept] = prepare([event({ type: 'menu_view' })]).events;
    if (!kept) throw new Error('no event');
    expect(decodeMenuEventRecord(encodeMenuEventRecord(kept.record))).toEqual(kept.record);
    expect(decodeMenuEventRecord('not json')).toBeUndefined();
    expect(
      decodeMenuEventRecord(JSON.stringify({ ...kept.record, ip: '1.2.3.4' })),
    ).toBeUndefined();
    expect(decodeMenuEventRecord(undefined)).toBeUndefined();
  });
});
