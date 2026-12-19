import { describe, expect, it } from 'vitest';

import { uuidv7 } from '../ids.js';
import {
  ENDED_SESSION_STATUSES,
  hasOrderedLines,
  type HostCandidate,
  hostCanRemove,
  isEndedSession,
  isOrderedLine,
  type LifecycleLine,
  nextHost,
  SESSION_IDLE_MINUTES,
  sessionFeedbackBodySchema,
  staffCanRemove,
} from './lifecycle.js';

const person = (
  displayName: string,
  joinedAt: string,
  extra: Partial<HostCandidate> = {},
): HostCandidate => ({
  id: uuidv7(),
  displayName,
  joinedAt,
  status: 'active',
  addedByStaff: false,
  ...extra,
});

describe('the session’s life (P4-T12, ADR-065)', () => {
  it('lets a table go after 90 idle minutes; closed and abandoned sessions have ended', () => {
    expect(SESSION_IDLE_MINUTES).toBe(90);
    expect(ENDED_SESSION_STATUSES).toEqual(['closed', 'abandoned']);
    expect(isEndedSession('closed')).toBe(true);
    expect(isEndedSession('abandoned')).toBe(true);
    expect(isEndedSession('open')).toBe(false);
    expect(isEndedSession('bill_requested')).toBe(false);
  });

  it('counts sent lines still on the order, never drafts or lines taken off', () => {
    for (const status of [
      'pending_approval',
      'accepted',
      'preparing',
      'ready',
      'served',
    ] as const) {
      expect(isOrderedLine(status)).toBe(true);
    }
    for (const status of ['draft', 'rejected', 'voided', 'removed'] as const) {
      expect(isOrderedLine(status)).toBe(false);
    }
  });

  it('keeps on the bill whoever owns or shares a sent line (E3)', () => {
    const owner = uuidv7();
    const sharer = uuidv7();
    const other = uuidv7();
    const lines: LifecycleLine[] = [
      {
        participantId: owner,
        status: 'accepted',
        shares: [{ participantId: owner }, { participantId: sharer }],
      },
      { participantId: other, status: 'draft', shares: [] },
      { participantId: other, status: 'voided', shares: [] },
    ];
    expect(hasOrderedLines(owner, lines)).toBe(true);
    expect(hasOrderedLines(sharer, lines)).toBe(true);
    expect(hasOrderedLines(other, lines)).toBe(false);
  });

  it('hands the host’s role to the earliest-joined person with a phone (E2)', () => {
    const rami = person('Rami', '2026-12-19T10:00:00.000Z');
    const teta = person('Teta', '2026-12-19T10:01:00.000Z', { addedByStaff: true });
    const guest = person('Guest', '2026-12-19T10:02:00.000Z');
    const daif = person('ضيف', '2026-12-19T10:02:30.000Z');
    const nour = person('Nour', '2026-12-19T10:04:00.000Z');
    const lina = person('Lina', '2026-12-19T10:03:00.000Z');
    const gone = person('Maya', '2026-12-19T09:00:00.000Z', { status: 'left' });
    const waiting = person('Ziad', '2026-12-19T09:30:00.000Z', { status: 'pending_approval' });
    const people = [rami, teta, guest, daif, nour, lina, gone, waiting];
    // Not a guest without a phone, not a phone that only called staff, not someone gone.
    expect(nextHost(people, rami.id)).toBe(lina.id);
    expect(nextHost(people, lina.id)).toBe(rami.id);
    expect(nextHost([rami, teta, guest], rami.id)).toBeNull();
    // The same moment: the lower ID first, so every server picks the same person.
    const a = person('A', '2026-12-19T11:00:00.000Z');
    const b = person('B', '2026-12-19T11:00:00.000Z');
    const [first] = [a, b].sort((x, y) => (x.id < y.id ? -1 : 1));
    expect(nextHost([b, a], rami.id)).toBe(first?.id);
    expect(nextHost([person('C', '2026-12-19T11:00:00.000Z')], rami.id)).not.toBeNull();
    expect(nextHost([{ ...a, joinedAt: new Date(a.joinedAt) }], rami.id)).toBe(a.id);
  });

  it('lets the host remove someone else at the table with nothing sent; staff once moved', () => {
    const host = person('Rami', '2026-12-19T10:00:00.000Z');
    const lina = person('Lina', '2026-12-19T10:01:00.000Z');
    const waiting = person('Nour', '2026-12-19T10:02:00.000Z', { status: 'pending_approval' });
    const sent: LifecycleLine[] = [{ participantId: lina.id, status: 'served', shares: [] }];
    const draft: LifecycleLine[] = [{ participantId: lina.id, status: 'draft', shares: [] }];
    expect(hostCanRemove(lina, host.id, draft)).toBe(true);
    expect(hostCanRemove(lina, host.id, sent)).toBe(false);
    expect(hostCanRemove(host, host.id, [])).toBe(false);
    expect(hostCanRemove(waiting, host.id, [])).toBe(false);
    expect(staffCanRemove(lina, sent)).toBe(false);
    expect(staffCanRemove(lina, draft)).toBe(true);
    expect(staffCanRemove(waiting, [])).toBe(true);
    expect(staffCanRemove({ ...lina, status: 'left' }, [])).toBe(false);
  });

  it('takes a rating of 1 to 5, a whole number, and nothing else', () => {
    expect(sessionFeedbackBodySchema.parse({ rating: 4 })).toEqual({ rating: 4 });
    for (const bad of [
      { rating: 0 },
      { rating: 6 },
      { rating: 2.5 },
      { rating: 4, comment: 'x' },
    ]) {
      expect(sessionFeedbackBodySchema.safeParse(bad).success).toBe(false);
    }
  });
});
