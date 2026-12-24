import { describe, expect, it } from 'vitest';

import {
  decidedRoundStatus,
  decideRoundBodySchema,
  decisionsMatchLines,
  type FloorSession,
  floorTileState,
  isLongOpen,
  lineTotalAt,
  roundRejectionReason,
} from './floor.js';

const A = '0199f2a4-5b6c-7d8e-9f01-23456789aaaa';
const B = '0199f2a4-5b6c-7d8e-9f01-23456789bbbb';
const C = '0199f2a4-5b6c-7d8e-9f01-23456789cccc';

function session(changes: Partial<FloorSession> = {}): FloorSession {
  return {
    id: A,
    status: 'open',
    version: 3,
    orderingMode: 'diner_with_approval',
    groupOrdering: true,
    isLocked: false,
    openedAt: '2026-12-19T10:00:00.000Z',
    billRequestedAt: null,
    participantCount: 2,
    waitingCount: 0,
    pendingRoundCount: 0,
    oldestPendingAt: null,
    openCallCount: 0,
    ...changes,
  };
}

describe('staff decisions on a round (P4-T09.a, ADR-063)', () => {
  it('gives the round its status from its lines', () => {
    expect(decidedRoundStatus([{ accept: true }, { accept: true }])).toBe('accepted');
    expect(decidedRoundStatus([{ accept: true }, { accept: false }])).toBe('partially_accepted');
    expect(decidedRoundStatus([{ accept: false }])).toBe('rejected');
  });

  it('keeps a reason on the round only when every line was turned down for the same one', () => {
    expect(
      roundRejectionReason([
        { accept: false, reason: 'Kitchen closing' },
        { accept: false, reason: ' Kitchen closing ' },
      ]),
    ).toBe('Kitchen closing');
    expect(
      roundRejectionReason([
        { accept: false, reason: 'Sold out' },
        { accept: false, reason: 'Kitchen closing' },
      ]),
    ).toBeNull();
    expect(
      roundRejectionReason([
        { accept: true, reason: null },
        { accept: false, reason: 'Sold out' },
      ]),
    ).toBeNull();
  });

  it('asks for exactly the pending lines, in any order', () => {
    expect(decisionsMatchLines([{ itemId: B }, { itemId: A }], [A, B])).toBe(true);
    expect(decisionsMatchLines([{ itemId: A }], [A, B])).toBe(false);
    expect(decisionsMatchLines([{ itemId: A }, { itemId: C }], [A, B])).toBe(false);
  });

  it('needs a reason for each refused line, each line once, and trims the words', () => {
    const ok = decideRoundBodySchema.safeParse({
      decisions: [
        { itemId: A, accept: true },
        { itemId: B, accept: false, reason: '  Sold out  ' },
      ],
      kitchenNote: ' quick ',
    });
    expect(ok.success && ok.data.decisions[1]?.reason).toBe('Sold out');
    expect(ok.success && ok.data.kitchenNote).toBe('quick');
    const noReason = decideRoundBodySchema.safeParse({
      decisions: [{ itemId: A, accept: false }],
    });
    expect(noReason.success).toBe(false);
    const blank = decideRoundBodySchema.safeParse({
      decisions: [{ itemId: A, accept: false, reason: '   ' }],
    });
    expect(blank.success).toBe(false);
    const twice = decideRoundBodySchema.safeParse({
      decisions: [
        { itemId: A, accept: true },
        { itemId: A, accept: true },
      ],
    });
    expect(twice.success).toBe(false);
    expect(
      decideRoundBodySchema.safeParse({
        decisions: [{ itemId: A, accept: false, reason: 'x'.repeat(141) }],
      }).success,
    ).toBe(false);
  });

  it('prices a pending line at a new quantity from its portion as sent', () => {
    expect(lineTotalAt({ unitPriceMinor: 600, optionsPriceMinor: 150 }, 3)).toBe(2250);
    expect(lineTotalAt({ unitPriceMinor: 0, optionsPriceMinor: 0 }, 4)).toBe(0);
  });
});

describe('the floor’s tiles (ADR-064)', () => {
  it('says the most urgent thing first', () => {
    expect(floorTileState({ session: null })).toBe('free');
    expect(floorTileState({ session: session() })).toBe('seated');
    expect(floorTileState({ session: session({ status: 'bill_requested' }) })).toBe('bill');
    // One person's ask at a table where each phone orders on its own, still open (ADR-070).
    const billRequestedAt = '2026-12-24T18:00:00.000Z';
    expect(floorTileState({ session: session({ billRequestedAt }) })).toBe('bill');
    expect(
      floorTileState({ session: session({ status: 'bill_requested', pendingRoundCount: 1 }) }),
    ).toBe('pending');
    expect(floorTileState({ session: session({ pendingRoundCount: 2, openCallCount: 1 }) })).toBe(
      'call',
    );
  });

  it('flags a table open for four hours or more', () => {
    const opened = session({ openedAt: '2026-12-19T10:00:00.000Z' });
    expect(isLongOpen(opened, new Date('2026-12-19T13:59:59.000Z'))).toBe(false);
    expect(isLongOpen(opened, new Date('2026-12-19T14:00:00.000Z'))).toBe(true);
  });
});
