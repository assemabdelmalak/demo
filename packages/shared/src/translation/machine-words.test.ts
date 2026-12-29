import { describe, expect, it } from 'vitest';

import {
  machineFields,
  machineWords,
  type MarkedTexts,
  sameWords,
  textsOf,
} from './machine-words.js';

const DISH: MarkedTexts = {
  name: { en: 'Fries', ar: 'بطاطا' },
  description: { en: 'With garlic', ar: 'مع ثوم' },
  // As a database may hand them out: the order is `position`.
  variants: [
    { name: { en: 'Large', ar: 'كبير' }, position: 1 },
    { name: { en: 'Small' }, position: 0 },
  ],
  ingredients: [],
  translationMeta: {
    name: { ar: 'machine', en: 'owner' },
    variants: { ar: 'machine' },
    ingredients: { ar: 'machine' },
  },
};

describe('what a machine wrote, to look over (P6-T04.b)', () => {
  it('names the marked fields that have words, lists whole and in their order', () => {
    expect(machineFields(DISH, 'ar')).toEqual(['name', 'variants']);
    expect(machineWords(DISH, 'ar')).toEqual({ name: ['بطاطا'], variants: ['', 'كبير'] });
    expect(machineFields(DISH, 'en')).toEqual([]);
    expect(machineFields(DISH, 'fr')).toEqual([]);
    expect(textsOf(DISH, 'options')).toEqual([]);
    expect(textsOf({ ...DISH, description: null }, 'description')).toEqual([]);
  });

  it('takes only the words that were seen, and a list only whole', () => {
    const seen = machineWords(DISH, 'ar');
    expect(sameWords(DISH, 'ar', seen)).toBe(true);
    // A field nobody asked about may say anything.
    expect(sameWords({ ...DISH, description: null }, 'ar', seen)).toBe(true);
    expect(sameWords(DISH, 'en', seen)).toBe(false);
    expect(sameWords({ ...DISH, name: { en: 'Fries' } }, 'ar', seen)).toBe(false);
    expect(sameWords(DISH, 'ar', { variants: ['كبير', ''] })).toBe(false);
    expect(sameWords(DISH, 'ar', { variants: [''] })).toBe(false);
    expect(sameWords({ ...DISH, variants: [] }, 'ar', seen)).toBe(false);
  });
});
