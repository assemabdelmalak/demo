import { decode } from 'notepack.io';
import { describe, expect, it } from 'vitest';

import { RedisEmitterPublisher, type RedisPublishClient } from './realtime-publisher.js';
import {
  MAX_REALTIME_PAYLOAD_BYTES,
  namespacesForRoom,
  outboxEventInputSchema,
  realtimeEnvelopeSchema,
  realtimeEventFromOutbox,
  REALTIME_EVENT_PAYLOADS,
  realtimeEventTypeSchema,
  realtimeRooms,
  menuAvailabilityChangedPayloads,
  menuPublishedPayloadSchema,
  itemRemovedPayloadSchema,
  itemUpsertedPayloadSchema,
  participantLeftPayloadSchema,
  restaurantSettingsChangedPayloadSchema,
  sessionUpdatedPayloadSchema,
} from './realtime.js';

const ID = '0199f2a4-5b6c-7d8e-9f01-23456789abcd';

describe('realtime rooms', () => {
  it('maps every room kind to its namespaces, and staff rooms never to the diner one', () => {
    expect(namespacesForRoom(realtimeRooms.session(ID))).toEqual(['/diner', '/staff']);
    expect(namespacesForRoom(realtimeRooms.participant(ID))).toEqual(['/diner']);
    expect(namespacesForRoom(realtimeRooms.restaurantPublic(ID))).toEqual(['/diner']);
    expect(namespacesForRoom(realtimeRooms.restaurantStaff(ID))).toEqual(['/staff']);
    expect(namespacesForRoom(realtimeRooms.restaurantKitchen(ID))).toEqual(['/staff']);
    expect(namespacesForRoom(realtimeRooms.organizationImports(ID))).toEqual(['/staff']);
  });

  it('knows no other room', () => {
    for (const room of [
      'session:not-a-uuid',
      'participant:not-a-uuid',
      `restaurant:${ID}:admin`,
      `restaurant:${ID}`,
      `session:${ID}:extra`,
      `SESSION:${ID}`,
      '',
    ]) {
      expect(namespacesForRoom(room), room).toBeUndefined();
    }
  });
});

describe('event payloads', () => {
  it('names every registered event type in the dotted form', () => {
    for (const type of Object.keys(REALTIME_EVENT_PAYLOADS)) {
      expect(realtimeEventTypeSchema.safeParse(type).success, type).toBe(true);
    }
  });

  it('keeps restaurant.settings_changed to what changed and the new rate', () => {
    const payload = { restaurantId: ID, fields: ['lbpRate'], lbpRate: 89_500 };
    expect(restaurantSettingsChangedPayloadSchema.parse(payload)).toEqual(payload);
    for (const bad of [
      { ...payload, fields: [] },
      { ...payload, fields: ['taxRateBps'] },
      { ...payload, lbpRate: 0 },
      { ...payload, lbpRate: 1.5 },
      { ...payload, name: 'Beit Tayta' },
    ]) {
      expect(restaurantSettingsChangedPayloadSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('keeps menu.published to the new version number', () => {
    expect(menuPublishedPayloadSchema.parse({ version: 3 })).toEqual({ version: 3 });
    for (const bad of [{ version: 0 }, { version: 2.5 }, {}, { version: 3, snapshot: {} }]) {
      expect(menuPublishedPayloadSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe('outboxEventInputSchema', () => {
  const valid = {
    type: 'session.updated',
    aggregate: { type: 'session', id: ID },
    rooms: [realtimeRooms.session(ID)],
    payload: { sessionVersion: 3 },
  };

  it('accepts a well-formed event', () => {
    expect(outboxEventInputSchema.parse(valid)).toEqual(valid);
  });

  it.each([
    ['an undotted type', { ...valid, type: 'updated' }],
    ['a reserved Socket.IO event', { ...valid, type: 'connect' }],
    ['an unknown room', { ...valid, rooms: ['everyone'] }],
    ['no room', { ...valid, rooms: [] }],
    ['an aggregate without a UUID', { ...valid, aggregate: { type: 'session', id: '42' } }],
    ['a stray field', { ...valid, organizationId: ID }],
    [
      'a payload too big to be a notification',
      { ...valid, payload: { blob: 'x'.repeat(MAX_REALTIME_PAYLOAD_BYTES) } },
    ],
  ])('refuses %s', (_label, input) => {
    expect(outboxEventInputSchema.safeParse(input).success).toBe(false);
  });
});

describe('realtimeEventFromOutbox', () => {
  it('builds the envelope listeners receive', () => {
    const event = realtimeEventFromOutbox({
      id: '42',
      type: 'session.updated',
      aggregateType: 'session',
      aggregateId: ID,
      payload: { sessionVersion: 3 },
      rooms: [realtimeRooms.session(ID)],
      createdAt: new Date('2026-11-25T10:00:00.000Z'),
    });
    expect(event).toEqual({
      rooms: [`session:${ID}`],
      envelope: {
        eventId: '42',
        type: 'session.updated',
        aggregate: { type: 'session', id: ID },
        occurredAt: '2026-11-25T10:00:00.000Z',
        payload: { sessionVersion: 3 },
      },
    });
    expect(realtimeEnvelopeSchema.parse(event.envelope)).toEqual(event.envelope);
  });
});

describe('RedisEmitterPublisher', () => {
  const event = realtimeEventFromOutbox({
    id: '7',
    type: 'session.updated',
    aggregateType: 'session',
    aggregateId: ID,
    payload: { sessionVersion: 1 },
    rooms: [realtimeRooms.session(ID), realtimeRooms.restaurantStaff(ID)],
    createdAt: new Date('2026-11-25T10:00:00.000Z'),
  });

  class RecordingClient implements RedisPublishClient {
    readonly messages: { channel: string; message: unknown }[] = [];
    constructor(private readonly fail = false) {}

    publish(channel: string, message: Buffer | string): Promise<unknown> {
      if (this.fail) return Promise.reject(new Error('Connection is closed.'));
      this.messages.push({ channel, message: decode(message) });
      return Promise.resolve(1);
    }
  }

  it('emits each room on its own namespaces, in the Socket.IO adapter format', async () => {
    const redis = new RecordingClient();
    await new RedisEmitterPublisher(redis).publish(event);
    expect(redis.messages).toEqual([
      // One room in the namespace: the adapter's per-room channel.
      {
        channel: `socket.io#/diner#session:${ID}#`,
        message: [
          'emitter',
          { type: 2, data: ['session.updated', event.envelope], nsp: '/diner' },
          { rooms: [`session:${ID}`], flags: {}, except: [] },
        ],
      },
      // Several rooms: the namespace channel, with the rooms in the options.
      {
        channel: 'socket.io#/staff#',
        message: [
          'emitter',
          { type: 2, data: ['session.updated', event.envelope], nsp: '/staff' },
          { rooms: [`session:${ID}`, `restaurant:${ID}:staff`], flags: {}, except: [] },
        ],
      },
    ]);
  });

  it('rejects when Valkey refuses a message, instead of losing it', async () => {
    await expect(
      new RedisEmitterPublisher(new RecordingClient(true)).publish(event),
    ).rejects.toThrow('Connection is closed.');
  });

  it('refuses a room it does not know before sending anything', async () => {
    const redis = new RecordingClient();
    await expect(
      new RedisEmitterPublisher(redis).publish({ ...event, rooms: ['everyone'] }),
    ).rejects.toThrow('unknown room');
    expect(redis.messages).toEqual([]);
  });
});

describe('menu.availability_changed (P2-T09, ADR-042)', () => {
  const id = (n: number) => `0199f2a4-5b6c-7d8e-9f01-${String(n).padStart(12, '0')}`;

  it('splits a large change into events of at most 100 IDs, dishes first', () => {
    const itemIds = Array.from({ length: 150 }, (_, n) => id(n));
    const optionIds = Array.from({ length: 60 }, (_, n) => id(1_000 + n));
    const payloads = menuAvailabilityChangedPayloads({ itemIds, optionIds, available: false });
    expect(payloads.map((p) => [p.itemIds.length, p.optionIds.length])).toEqual([
      [100, 0],
      [50, 50],
      [0, 10],
    ]);
    expect(payloads.flatMap((p) => p.itemIds)).toEqual(itemIds);
    expect(payloads.flatMap((p) => p.optionIds)).toEqual(optionIds);
    expect(payloads.every((p) => !p.available)).toBe(true);
    for (const payload of payloads) {
      expect(JSON.stringify(payload).length).toBeLessThanOrEqual(MAX_REALTIME_PAYLOAD_BYTES);
    }
  });

  it('sends nothing for an empty change and refuses an empty or oversized payload', () => {
    expect(
      menuAvailabilityChangedPayloads({ itemIds: [], optionIds: [], available: true }),
    ).toEqual([]);
    const schema = REALTIME_EVENT_PAYLOADS['menu.availability_changed'];
    expect(schema.safeParse({ itemIds: [], optionIds: [], available: true }).success).toBe(false);
    const many = Array.from({ length: 101 }, (_, n) => id(n));
    expect(schema.safeParse({ itemIds: many, optionIds: [], available: true }).success).toBe(false);
    expect(schema.safeParse({ itemIds: [id(1)], optionIds: [], available: true }).success).toBe(
      true,
    );
  });
});

describe('session event payloads (ADR-059)', () => {
  const sessionId = '0190c2a1-0000-7000-8000-000000000001';
  const participant = {
    id: '0190c2a1-0000-7000-8000-000000000002',
    displayName: 'Maya',
    color: '#17BEBB',
    emoji: null,
    role: 'guest',
    status: 'removed',
    isReady: false,
    locale: 'en',
    joinedAt: '2026-12-18T12:00:00.000Z',
    addedByStaff: false,
  };
  const base = { sessionId, sessionVersion: 3, at: '2026-12-18T12:02:00.000Z' };

  it('says why a person left, from the known reasons only', () => {
    expect(
      participantLeftPayloadSchema.safeParse({ ...base, participant, reason: 'timed_out' }).success,
    ).toBe(true);
    expect(
      participantLeftPayloadSchema.safeParse({ ...base, participant, reason: 'bored' }).success,
    ).toBe(false);
  });

  it('carries the version after the change, never zero', () => {
    const updated = { ...base, status: 'open', isLocked: true, hostParticipantId: null };
    expect(sessionUpdatedPayloadSchema.safeParse(updated).success).toBe(true);
    expect(sessionUpdatedPayloadSchema.safeParse({ ...updated, sessionVersion: 0 }).success).toBe(
      false,
    );
  });

  it('carries a whole line on item.upserted and only its ID on item.removed (P4-T05.a)', () => {
    const name = { en: 'x'.repeat(120), ar: 'س'.repeat(120), fr: 'y'.repeat(120) };
    const id = (n: number) => `0190c2a1-0000-7000-8000-${String(n).padStart(12, '0')}`;
    // A heavy line: a long note and ten options, each named in three languages.
    const item = {
      id: id(10),
      participantId: participant.id,
      menuItemId: id(11),
      variantId: id(12),
      quantity: 20,
      optionIds: Array.from({ length: 10 }, (_, n) => id(100 + n)),
      removedIngredientIds: [id(200)],
      note: 'n'.repeat(140),
      unitPriceMinor: 1900,
      optionsPriceMinor: 300,
      lineTotalMinor: 44_000,
      name,
      variantName: name,
      optionsSnapshot: Array.from({ length: 10 }, (_, n) => ({
        optionId: id(100 + n),
        groupId: id(300),
        name,
        priceDeltaMinor: 30,
      })),
      removedIngredients: [{ ingredientId: id(200), name }],
      status: 'draft',
      roundId: null,
      shares: [],
      flags: [],
      priceChangedFromMinor: null,
      rejectionReason: null,
      voidedReason: null,
    };
    const upserted = { ...base, item };
    expect(itemUpsertedPayloadSchema.parse(upserted)).toEqual(upserted);
    expect(JSON.stringify(upserted).length).toBeLessThan(MAX_REALTIME_PAYLOAD_BYTES);
    expect(itemUpsertedPayloadSchema.safeParse({ ...upserted, extra: 1 }).success).toBe(false);
    expect(itemRemovedPayloadSchema.parse({ ...base, itemId: item.id })).toEqual({
      ...base,
      itemId: item.id,
    });
    expect(itemRemovedPayloadSchema.safeParse({ ...base, itemId: 'x' }).success).toBe(false);
  });
});
