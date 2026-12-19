import { describe, expect, it } from 'vitest';

import { uuidv7 } from '../ids.js';
import {
  priceChange,
  priceChangedFrom,
  priceDiffers,
  roundOwners,
  sendRoundBodySchema,
  sentStatus,
} from './rounds.js';

describe('sentStatus', () => {
  it('waits for staff, goes straight to the kitchen, or lets diners send nothing', () => {
    expect(sentStatus('diner_with_approval')).toBe('pending_approval');
    expect(sentStatus('diner_direct')).toBe('accepted');
    expect(sentStatus('staff_entry')).toBeNull();
    expect(sentStatus('browse_only')).toBeNull();
  });
});

describe('roundOwners', () => {
  const rami = { id: uuidv7(), status: 'active', isReady: false };
  const lina = { id: uuidv7(), status: 'active', isReady: true };
  const nour = { id: uuidv7(), status: 'active', isReady: true };
  const gone = { id: uuidv7(), status: 'left', isReady: true };
  const waiting = { id: uuidv7(), status: 'pending_approval', isReady: true };
  const people = [rami, lina, nour, gone, waiting];

  it('sends only the sender’s own drafts for `mine`, ready or not', () => {
    expect(roundOwners('mine', rami.id, people)).toEqual([rami.id]);
  });

  it('sends everyone ready who is at the table for `all_ready`, never someone not ready', () => {
    expect(roundOwners('all_ready', rami.id, people)).toEqual([lina.id, nour.id]);
    expect(roundOwners('all_ready', lina.id, people)).toEqual([lina.id, nour.id]);
    expect(roundOwners('all_ready', rami.id, [rami])).toEqual([]);
  });
});

describe('prices at a send (E6)', () => {
  const held = { unitPriceMinor: 600, optionsPriceMinor: 50, lineTotalMinor: 1300 };

  it('sees a change in any of the three prices', () => {
    expect(priceDiffers(held, { ...held })).toBe(false);
    expect(priceDiffers(held, { ...held, unitPriceMinor: 650, lineTotalMinor: 1400 })).toBe(true);
    expect(priceDiffers(held, { ...held, optionsPriceMinor: 0 })).toBe(true);
  });

  it('keeps the first “from” when a line is re-priced twice before it is sent', () => {
    expect(priceChangedFrom({ lineTotalMinor: 1300, priceChangedFromMinor: null })).toBe(1300);
    expect(priceChangedFrom({ lineTotalMinor: 1400, priceChangedFromMinor: 1300 })).toBe(1300);
  });

  it('names a change by its line, its owner and the dish', () => {
    const line = {
      id: uuidv7(),
      participantId: uuidv7(),
      name: { en: 'Fattoush', ar: 'فتوش' },
      lineTotalMinor: 1400,
      priceChangedFromMinor: 1300,
    };
    expect(priceChange(line, 1400)).toEqual({
      itemId: line.id,
      participantId: line.participantId,
      name: { en: 'Fattoush', ar: 'فتوش' },
      fromMinor: 1300,
      toMinor: 1400,
    });
  });
});

describe('sendRoundBodySchema', () => {
  it('takes a mode and, optionally, a confirmation of new prices', () => {
    expect(sendRoundBodySchema.parse({ mode: 'mine' })).toEqual({
      mode: 'mine',
      confirmPriceChanges: false,
    });
    expect(sendRoundBodySchema.parse({ mode: 'all_ready', confirmPriceChanges: true })).toEqual({
      mode: 'all_ready',
      confirmPriceChanges: true,
    });
    expect(sendRoundBodySchema.safeParse({ mode: 'everyone' }).success).toBe(false);
    expect(sendRoundBodySchema.safeParse({ mode: 'mine', itemIds: [] }).success).toBe(false);
  });
});
