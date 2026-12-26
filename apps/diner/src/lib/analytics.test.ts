import { describe, expect, it } from 'vitest';

import { ANALYTICS_LIMITS, menuEventBatchSchema, menuEventInputSchema } from '@radd/shared';

import {
  ANALYTICS_SENDING,
  type AnalyticsBrowser,
  type MenuEventDetail,
  MenuEventQueue,
  parseStoredEvents,
  uuidFromBytes,
} from './analytics';

const ENDPOINT = 'https://api.example.test/v1/public/events';
const R1 = '0199f2a4-5b6c-7d8e-9f01-000000000001';
const R2 = '0199f2a4-5b6c-7d8e-9f01-000000000002';
const DISH = '0199f2a4-5b6c-7d8e-9f01-0000000000d1';
const CATEGORY = '0199f2a4-5b6c-7d8e-9f01-0000000000c1';

let phones = 0;

/** A phone the test controls: the clock, the storage, the network and the beacons it sent. */
function fakePhone(options: { storage?: boolean; shared?: { value: string | null } } = {}) {
  const shared = options.shared ?? { value: null };
  phones += 1;
  const phone = phones;
  const state = { now: Date.parse('2026-12-12T18:00:00Z'), online: true, accepts: true, ids: 0 };
  const beacons: { url: string; body: { restaurantId: string; events: unknown[] } }[] = [];
  const browser: AnalyticsBrowser = {
    now: () => state.now,
    uuid: () => {
      state.ids += 1;
      // Unique across the phones of a test, as a real phone's random IDs are.
      const bytes = new Uint8Array(16);
      bytes[0] = phone;
      bytes[14] = state.ids >> 8;
      bytes[15] = state.ids & 0xff;
      return uuidFromBytes(bytes);
    },
    store:
      options.storage === false
        ? null
        : {
            read: () => shared.value,
            write: (value) => {
              shared.value = value;
            },
          },
    send: (url, body) => {
      if (!state.accepts) return false;
      beacons.push({ url, body: JSON.parse(body) as (typeof beacons)[number]['body'] });
      return true;
    },
    canSend: () => state.online,
  };
  return { browser, state, beacons, shared, queue: new MenuEventQueue(browser, ENDPOINT) };
}

const EVERY_DETAIL: MenuEventDetail[] = [
  { type: 'scan' },
  { type: 'menu_view' },
  { type: 'category_view', categoryId: CATEGORY },
  { type: 'dish_view', dishId: DISH },
  { type: 'bill_view' },
  { type: 'receipt_view' },
  { type: 'search', query: 'fatoush', results: 2 },
  { type: 'filter', diets: ['vegetarian'], avoid: ['peanuts'], maxPrice: 1500, maxSpice: 1 },
];

describe('MenuEventQueue', () => {
  it('sends events in the shape the API accepts', () => {
    const phone = fakePhone();
    for (const detail of EVERY_DETAIL) phone.queue.track(R1, detail, 'ar');
    expect(phone.queue.flush()).toBe(EVERY_DETAIL.length);

    expect(phone.beacons).toHaveLength(1);
    const [beacon] = phone.beacons;
    expect(beacon?.url).toBe(ENDPOINT);
    expect(menuEventBatchSchema.safeParse(beacon?.body).success).toBe(true);
    for (const event of beacon?.body.events ?? []) {
      expect(menuEventInputSchema.safeParse(event).error).toBeUndefined();
    }
    expect(beacon?.body.events.map((event) => (event as { type: string }).type)).toEqual(
      EVERY_DETAIL.map((detail) => detail.type),
    );
  });

  it('keeps the events in storage until it sends them, then forgets them', () => {
    const phone = fakePhone();
    phone.queue.track(R1, { type: 'menu_view' });
    phone.queue.track(R1, { type: 'dish_view', dishId: DISH });
    expect(phone.beacons).toHaveLength(0);
    expect(parseStoredEvents(phone.shared.value)).toHaveLength(2);
    expect(phone.queue.pending).toBe(2);

    phone.queue.flush();
    expect(phone.shared.value).toBeNull();
    expect(phone.queue.pending).toBe(0);
    // Nothing kept: nothing sent.
    expect(phone.queue.flush()).toBe(0);
    expect(phone.beacons).toHaveLength(1);
  });

  it('gives each event its own ID, time and language', () => {
    const phone = fakePhone();
    phone.queue.track(R1, { type: 'menu_view' }, 'en');
    phone.state.now += 1_000;
    phone.queue.track(R1, { type: 'menu_view' });
    phone.queue.flush();
    const events = phone.beacons[0]?.body.events as { id: string; occurredAt: string }[];
    expect(new Set(events.map((event) => event.id)).size).toBe(2);
    expect(events.map((event) => event.occurredAt)).toEqual([
      '2026-12-12T18:00:00.000Z',
      '2026-12-12T18:00:01.000Z',
    ]);
    expect(events[0]).toHaveProperty('locale', 'en');
    expect(events[1]).not.toHaveProperty('locale');
  });

  it('sends what an earlier page kept, with the same IDs, so the API counts them once', () => {
    const shared = { value: null as string | null };
    const first = fakePhone({ shared });
    first.state.online = false;
    first.queue.track(R1, { type: 'scan' });
    first.queue.track(R1, { type: 'menu_view' });
    // Offline: the events stay for later.
    expect(first.queue.flush()).toBe(0);
    const keptIds = parseStoredEvents(shared.value).map((stored) => stored.event.id);

    // The diner reloads the page, back online: the new page sends the old events as they were.
    const second = fakePhone({ shared });
    second.state.now = first.state.now + 60_000;
    expect(second.queue.flush()).toBe(2);
    expect(second.beacons[0]?.body.events.map((event) => (event as { id: string }).id)).toEqual(
      keptIds,
    );
  });

  it('keeps the events when the browser does not take the beacon', () => {
    const phone = fakePhone();
    phone.state.accepts = false;
    phone.queue.track(R1, { type: 'menu_view' });
    expect(phone.queue.flush()).toBe(0);
    expect(phone.queue.pending).toBe(1);
    phone.state.accepts = true;
    expect(phone.queue.flush()).toBe(1);
    expect(phone.queue.pending).toBe(0);
  });

  it('sends at most 50 events a request, and one restaurant each', () => {
    const phone = fakePhone();
    for (let n = 0; n < 120; n += 1) phone.queue.track(R1, { type: 'dish_view', dishId: DISH });
    phone.queue.track(R2, { type: 'menu_view' });
    expect(phone.queue.flush()).toBe(121);
    expect(
      phone.beacons.map((beacon) => [beacon.body.restaurantId, beacon.body.events.length]),
    ).toEqual([
      [R1, 50],
      [R1, 50],
      [R1, 20],
      [R2, 1],
    ]);
    expect(ANALYTICS_SENDING.batchMax).toBe(ANALYTICS_LIMITS.batchMax);
  });

  it('stays under the API limit of requests a minute, and sends the rest later', () => {
    const phone = fakePhone();
    const count = ANALYTICS_SENDING.batchMax * (ANALYTICS_SENDING.sendsPerMinute + 1);
    for (let n = 0; n < count; n += 1) phone.queue.track(R1, { type: 'menu_view' });
    // The store holds at most `keepMax`: the oldest went.
    const kept = Math.min(count, ANALYTICS_SENDING.keepMax);
    expect(phone.queue.flush()).toBe(kept);
    expect(phone.beacons.length).toBeLessThanOrEqual(ANALYTICS_SENDING.sendsPerMinute);
    expect(ANALYTICS_SENDING.sendsPerMinute).toBeLessThan(
      ANALYTICS_LIMITS.requestsPerDevicePerMinute,
    );

    // A full minute of sends: the next waits.
    const limited = fakePhone();
    for (let round = 0; round < ANALYTICS_SENDING.sendsPerMinute; round += 1) {
      limited.queue.track(R1, { type: 'menu_view' });
      limited.queue.flush();
      limited.state.now += 1_000;
    }
    limited.queue.track(R1, { type: 'menu_view' });
    expect(limited.queue.flush()).toBe(0);
    expect(limited.queue.pending).toBe(1);
    limited.state.now += 60_000;
    expect(limited.queue.flush()).toBe(1);
  });

  it('drops what the API would refuse as too old, and caps what it keeps', () => {
    const phone = fakePhone();
    phone.state.online = false;
    phone.queue.track(R1, { type: 'menu_view' });
    phone.state.now += ANALYTICS_SENDING.maxAgeMs;
    phone.queue.track(R1, { type: 'dish_view', dishId: DISH });
    phone.state.online = true;
    expect(phone.queue.flush()).toBe(1);
    expect((phone.beacons[0]?.body.events[0] as { type: string }).type).toBe('dish_view');

    const full = fakePhone();
    for (let n = 0; n < ANALYTICS_SENDING.keepMax + 5; n += 1) {
      full.queue.track(R1, { type: 'menu_view' });
    }
    expect(full.queue.pending).toBe(ANALYTICS_SENDING.keepMax);
  });

  it('cuts a search to the length the API takes', () => {
    const phone = fakePhone();
    phone.queue.track(R1, { type: 'search', query: 'x'.repeat(500), results: 0 });
    phone.queue.flush();
    const [event] = phone.beacons[0]?.body.events ?? [];
    expect((event as { query: string }).query).toHaveLength(ANALYTICS_LIMITS.rawQueryMax);
    expect(menuEventInputSchema.safeParse(event).success).toBe(true);
  });

  it('works for the page alone when the browser refuses storage', () => {
    const phone = fakePhone({ storage: false });
    phone.queue.track(R1, { type: 'menu_view' });
    expect(phone.queue.pending).toBe(1);
    expect(phone.queue.flush()).toBe(1);
    expect(phone.queue.pending).toBe(0);
  });

  it('keeps an event another tab stored while this one was sending', () => {
    const shared = { value: null as string | null };
    const tab = fakePhone({ shared });
    const other = fakePhone({ shared });
    tab.queue.track(R1, { type: 'menu_view' });
    // The other tab stores an event as this one's beacon goes out.
    const { browser } = tab;
    const send = browser.send.bind(browser);
    browser.send = (url, body) => {
      other.queue.track(R1, { type: 'dish_view', dishId: DISH });
      return send(url, body);
    };
    expect(tab.queue.flush()).toBe(1);
    expect(parseStoredEvents(shared.value).map((stored) => stored.event.type)).toEqual([
      'dish_view',
    ]);
  });
});

describe('parseStoredEvents', () => {
  it('ignores storage that is not ours', () => {
    expect(parseStoredEvents(null)).toEqual([]);
    expect(parseStoredEvents('not json')).toEqual([]);
    expect(parseStoredEvents('{"a":1}')).toEqual([]);
    expect(parseStoredEvents('[1,{"restaurantId":"x"},null]')).toEqual([]);
  });
});

describe('uuidFromBytes', () => {
  it('makes a version 4 UUID the API accepts', () => {
    const id = uuidFromBytes(new Uint8Array(16).fill(255));
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
    const event = { id, type: 'menu_view', occurredAt: '2026-12-12T18:00:00.000Z' };
    expect(menuEventInputSchema.safeParse(event).success).toBe(true);
  });
});
