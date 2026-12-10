import { describe, expect, it } from 'vitest';

import { uuidv7 } from '../ids.js';
import {
  ALLERGEN_NOTE_MAX,
  allergenMatrixQuerySchema,
  bulkSetAllergenSchema,
  confirmDishAllergensSchema,
  setDishAllergensSchema,
  suggestAllergensSchema,
} from './allergens.js';
import { MAX_ORDERED_IDS } from './menu.js';

const hash = 'f'.repeat(64);

describe('setting a dish’s allergens (P2-T07)', () => {
  it('takes some statuses and notes, and nothing for the allergens left out', () => {
    expect(
      setDishAllergensSchema.parse({
        statuses: { sesame: 'contains', milk: 'unknown' },
        notes: { sesame: { en: ' Tahini is sesame paste ' }, gluten: null },
      }),
    ).toEqual({
      statuses: { sesame: 'contains', milk: 'unknown' },
      notes: { sesame: { en: 'Tahini is sesame paste' }, gluten: null },
    });
    expect(setDishAllergensSchema.safeParse({ statuses: { lupin: 'free' } }).success).toBe(true);
    expect(setDishAllergensSchema.safeParse({ notes: { lupin: null } }).success).toBe(true);
  });

  it.each([
    ['nothing', {}],
    ['empty lists', { statuses: {}, notes: {} }],
    ['an unknown allergen', { statuses: { walnuts: 'contains' } }],
    ['an unknown status', { statuses: { milk: 'maybe' } }],
    ['a status of null', { statuses: { milk: null } }],
    ['a note without text', { notes: { milk: { en: '  ' } } }],
    ['a note in an unknown language', { notes: { milk: { eng: 'Butter' } } }],
    ['a note too long', { notes: { milk: { en: 'x'.repeat(ALLERGEN_NOTE_MAX + 1) } } }],
    ['a confirmation slipped in', { statuses: { milk: 'free' }, confirmedAt: new Date() }],
  ])('refuses %s', (_what, body) => {
    expect(setDishAllergensSchema.safeParse(body).success).toBe(false);
  });
});

describe('confirming a dish’s allergens', () => {
  it('needs the acknowledgement and the fingerprint the screen showed', () => {
    expect(confirmDishAllergensSchema.parse({ acknowledgement: true, basisHash: hash })).toEqual({
      acknowledgement: true,
      basisHash: hash,
    });
    for (const body of [
      { basisHash: hash },
      { acknowledgement: false, basisHash: hash },
      { acknowledgement: 'true', basisHash: hash },
      { acknowledgement: true },
      { acknowledgement: true, basisHash: 'F'.repeat(64) },
      { acknowledgement: true, basisHash: hash.slice(1) },
      { acknowledgement: true, basisHash: hash, statuses: {} },
    ]) {
      expect(confirmDishAllergensSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });
});

describe('the matrix and its column actions', () => {
  it('filters by needs confirmation, confirmed or has unknown, or not at all', () => {
    expect(allergenMatrixQuerySchema.parse({})).toEqual({});
    for (const filter of ['needs_confirmation', 'confirmed', 'has_unknown']) {
      expect(allergenMatrixQuerySchema.parse({ filter })).toEqual({ filter });
    }
    expect(allergenMatrixQuerySchema.safeParse({ filter: 'all' }).success).toBe(false);
  });

  it('sets one allergen on 1 to 500 different dishes', () => {
    const ids = [uuidv7(), uuidv7()];
    expect(
      bulkSetAllergenSchema.parse({ itemIds: ids, allergen: 'sesame', status: 'may_contain' }),
    ).toEqual({ itemIds: ids, allergen: 'sesame', status: 'may_contain' });
    const one = uuidv7();
    for (const body of [
      { itemIds: [], allergen: 'sesame', status: 'free' },
      { itemIds: [one, one], allergen: 'sesame', status: 'free' },
      {
        itemIds: Array.from({ length: MAX_ORDERED_IDS + 1 }, uuidv7),
        allergen: 'sesame',
        status: 'free',
      },
      { itemIds: [one], allergen: 'nuts', status: 'free' },
      { itemIds: [one], allergen: 'sesame' },
      { itemIds: [one], allergen: 'sesame', status: 'free', confirm: true },
    ]) {
      expect(bulkSetAllergenSchema.safeParse(body).success).toBe(false);
    }
  });

  it('asks for suggestions for 1 to 500 different dishes', () => {
    const one = uuidv7();
    expect(suggestAllergensSchema.parse({ itemIds: [one] })).toEqual({ itemIds: [one] });
    expect(suggestAllergensSchema.safeParse({ itemIds: [] }).success).toBe(false);
    expect(suggestAllergensSchema.safeParse({ itemIds: [one, one] }).success).toBe(false);
  });
});
