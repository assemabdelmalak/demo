import { describe, expect, it } from 'vitest';

import { uuidv7 } from './ids.js';
import {
  DEFAULT_JOB_OPTIONS,
  logoPngKey,
  parseQueuePayload,
  QUEUE_NAMES,
  QUEUES,
} from './queues.js';

describe('queue registry', () => {
  it('lists every queue from ARCHITECTURE §5 plus noop', () => {
    expect(QUEUE_NAMES.sort()).toEqual(
      [
        'ai.allergen_suggest',
        'ai.translate',
        'chat.classify',
        'db.maintenance',
        'events.flush',
        'image.logo_png',
        'image.process',
        'import.extract',
        'import.finalize',
        'insights.daily',
        'insights.weekly',
        'menu.publish',
        'noop',
        'notify.email',
        'notify.whatsapp',
        'outbox.dispatch',
        'sessions.housekeeping',
        'sessions.join_timeout',
        'subscriptions.reminders',
      ].sort(),
    );
  });

  it('uses names BullMQ accepts and positive concurrency', () => {
    for (const name of QUEUE_NAMES) {
      expect(name).not.toContain(':');
      expect(QUEUES[name].concurrency).toBeGreaterThan(0);
    }
  });

  it('retries three times with exponential backoff by default', () => {
    expect(DEFAULT_JOB_OPTIONS.attempts).toBe(3);
    expect(DEFAULT_JOB_OPTIONS.backoff.type).toBe('exponential');
  });
});

describe('parseQueuePayload', () => {
  it('takes a logo to copy as PNG and keeps the copy next to its variants', () => {
    const job = { assetId: uuidv7(), organizationId: uuidv7() };
    expect(parseQueuePayload('image.logo_png', job)).toEqual(job);
    expect(() => parseQueuePayload('image.logo_png', { ...job, key: 'x' })).toThrow();
    expect(logoPngKey(job.organizationId, job.assetId)).toBe(
      `${job.organizationId}/${job.assetId}/logo.png`,
    );
  });

  it('applies noop defaults and rejects bad payloads', () => {
    expect(parseQueuePayload('noop', { message: 'hi' })).toEqual({
      message: 'hi',
      fail: false,
      delayMs: 0,
    });
    expect(() => parseQueuePayload('noop', { message: '' })).toThrow();
  });

  it('takes a join request to time out and nothing else (ADR-059)', () => {
    const job = {
      organizationId: uuidv7(),
      sessionId: uuidv7(),
      participantId: uuidv7(),
      requestedAt: '2026-12-18T14:00:00.123+00:00',
    };
    expect(parseQueuePayload('sessions.join_timeout', job)).toEqual(job);
    expect(() =>
      parseQueuePayload('sessions.join_timeout', { ...job, displayName: 'Rami' }),
    ).toThrow();
    expect(() =>
      parseQueuePayload('sessions.join_timeout', { ...job, requestedAt: 'x' }),
    ).toThrow();
  });

  it('takes an empty outbox tick and nothing else', () => {
    expect(parseQueuePayload('outbox.dispatch', {})).toEqual({});
    expect(() => parseQueuePayload('outbox.dispatch', { ids: [1] })).toThrow();
  });

  it('takes an empty analytics flush tick and nothing else (ADR-056)', () => {
    expect(parseQueuePayload('events.flush', {})).toEqual({});
    expect(() => parseQueuePayload('events.flush', { events: [] })).toThrow();
  });

  it('accepts an invitation email and refuses anything that could carry a code', () => {
    const job = {
      template: 'invitation',
      to: 'rana@example.com',
      locale: 'ar',
      params: {
        organizationName: 'Beit Tayta',
        inviterName: 'Maya',
        role: 'staff',
        url: 'http://localhost:3001/accept-invitation/0199f2a4-5b6c-7d8e-9f01-23456789abcd',
        days: 7,
      },
    };
    expect(parseQueuePayload('notify.email', job)).toEqual(job);
    const bad = [
      { ...job, code: '123456' },
      { ...job, params: { ...job.params, code: '123456' } },
      { ...job, template: 'sign-in-code' },
      { ...job, locale: 'fr' },
      { ...job, params: { ...job.params, role: 'owner' } },
      { ...job, params: { ...job.params, url: 'javascript:alert(1)' } },
      { ...job, to: 'nobody' },
    ];
    for (const payload of bad) {
      expect(() => parseQueuePayload('notify.email', payload)).toThrow();
    }
  });

  it('refuses jobs for queues whose payload is not defined yet', () => {
    expect(() => parseQueuePayload('menu.publish', { restaurantId: 'x' })).toThrow();
  });
});
