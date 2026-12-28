import { describe, expect, it } from 'vitest';

import { ALLERGEN_CODES } from '@radd/shared';
import { normalizeSearchText } from '@radd/shared/search';

import { holdsAllergenClaim, splitAllergenClaims } from './allergen-claims.js';
import { ALLERGEN_WORDS, ALLERGY_WORDS } from './lexicon.js';

describe('the allergen lexicon (AI_ARCHITECTURE §B6.1)', () => {
  it('has words for all 14, written the way the search normaliser writes them', () => {
    expect(Object.keys(ALLERGEN_WORDS).sort()).toEqual([...ALLERGEN_CODES].sort());
    for (const words of [...Object.values(ALLERGEN_WORDS), ALLERGY_WORDS]) {
      for (const word of words) expect(normalizeSearchText(word)).toBe(word);
    }
  });

  it.each(ALLERGEN_CODES)('finds a claim about each word of %s', (code) => {
    for (const word of ALLERGEN_WORDS[code]) {
      expect(holdsAllergenClaim(`without ${word}`), word).toBe(true);
      expect(holdsAllergenClaim(`contains ${word}`), word).toBe(false);
    }
  });
});

describe('holdsAllergenClaim', () => {
  it.each([
    'Gluten-free',
    'gluten free bread',
    'Nut Free!',
    'Free from: gluten',
    'free of dairy',
    'Made without peanuts',
    'No added milk',
    'Contains no nuts',
    'Does not contain sesame',
    "Doesn't contain egg",
    'Suitable for coeliacs',
    'Safe for people with a nut allergy',
    'Celiac friendly',
    'Nut allergy safe',
    'Gluten safe',
    'Allergen-free kitchen',
    'Pancakes (GF)',
    'GF, DF',
    'خالٍ من الغلوتين',
    'خالي من المكسّرات',
    'بدون بيض',
    'بلا حليب',
    'من دون جبنة',
    'لا يحتوي على السمسم',
    'ما فيه فستق',
    'آمن لمرضى الحساسية',
    'مناسب لمرضى السيلياك',
    'Sans gluten',
    'sans œufs',
    'Ne contient pas de lait',
    'Convient aux cœliaques',
  ])('finds one in %s', (text) => {
    expect(holdsAllergenClaim(text)).toBe(true);
  });

  it.each([
    'Contains nuts',
    'May contain traces of sesame',
    'يحتوي على مكسرات',
    'Without onions',
    'بدون بصل',
    'Sans oignons',
    'Halloumi cheese grilled without oil',
    'Sugar free lemonade',
    'Free delivery, with bread',
    'Fresh coconut, no ice',
    'Free-range chicken with garlic',
    'Nutella crepe, not too sweet',
    'Vegan',
    'Cheese board, good for two',
    'Bread basket suitable to share',
    'أبيض وأسود',
    'Served with bread. No service charge',
  ])('finds none in %s', (text) => {
    expect(holdsAllergenClaim(text)).toBe(false);
  });
});

describe('splitAllergenClaims', () => {
  it.each([
    ['Grilled chicken with rice, gluten-free', 'Grilled chicken with rice', ['gluten-free']],
    [
      'Our own falafel. Safe for coeliacs. Served with tahini.',
      'Our own falafel. Served with tahini.',
      ['Safe for coeliacs'],
    ],
    [
      'Cake without nuts, dairy or eggs, with berries',
      'with berries',
      ['Cake without nuts, dairy or eggs'],
    ],
    ['Pancakes (GF) with honey', 'Pancakes with honey', ['GF']],
    ['فلافل بيتية، خالية من الغلوتين', 'فلافل بيتية', ['خالية من الغلوتين']],
    ['Sauce (no nuts, eggs)', 'Sauce', ['no nuts, eggs']],
    ['Free from: colours, gluten', '', ['Free from: colours, gluten']],
    [
      'Tasty; no nuts; free from: colours, gluten',
      '',
      ['Tasty; no nuts; free from: colours, gluten'],
    ],
    ['Free from: gluten', '', ['Free from: gluten']],
    ['Tabbouleh, parsley and lemon', 'Tabbouleh, parsley and lemon', []],
  ])('%s', (text, rest, claims) => {
    expect(splitAllergenClaims(text)).toEqual({ text: rest, claims });
  });

  it('never leaves a claim behind', () => {
    for (const text of [
      'Free from: gluten, dairy',
      'No: nuts',
      'Good food; no nuts; no eggs; sans lait',
      'بدون: مكسرات، بيض',
      'Hummus - gluten free - tahini',
    ]) {
      const { text: rest, claims } = splitAllergenClaims(text);
      expect(holdsAllergenClaim(rest), rest).toBe(false);
      expect(claims.length).toBeGreaterThan(0);
    }
  });
});
