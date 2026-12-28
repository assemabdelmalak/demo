import { describe, expect, it } from 'vitest';

import { normalizeSearchText } from '@radd/shared/search';

import {
  claimProblem,
  DIET_WORDS,
  type DietLabel,
  dietLabels,
  holdsAllergenWarning,
  namedAllergens,
} from './translated-claims.js';

describe('the diet lexicon', () => {
  it('is written the way the search normaliser writes it, and finds each of its words', () => {
    for (const [label, words] of Object.entries(DIET_WORDS)) {
      for (const word of words) {
        expect(normalizeSearchText(word)).toBe(word);
        expect(dietLabels(`Burger, ${word}!`).has(label as DietLabel), word).toBe(true);
      }
    }
  });

  it.each(['Vegetable soup', 'شوربة خضار', 'Légumes grillés', 'Sugar syrup', 'Vegas roll'])(
    'finds none in %s',
    (text) => {
      expect(dietLabels(text)).toEqual(new Set());
    },
  );

  it('reads a hyphen as a space', () => {
    expect(dietLabels('Plant-based kafta')).toEqual(new Set(['vegan']));
    expect(dietLabels('Sugar‑free')).toEqual(new Set(['sugar_free']));
  });
});

describe('allergens a text names, and warnings', () => {
  it('names them in three languages', () => {
    expect(namedAllergens('With tahini and walnuts')).toEqual(new Set(['sesame', 'tree_nuts']));
    expect(namedAllergens('بالطحينة')).toEqual(new Set(['sesame']));
    expect(namedAllergens('Grilled tomato')).toEqual(new Set());
  });

  it.each([
    ['Contains nuts', true],
    ['May contain traces of sesame', true],
    ['قد يحتوي على مكسّرات', true],
    ['Contient du lait', true],
    ['With nuts', false],
    ['Contains three pieces', false],
  ])('%s: a warning is %s', (text, warning) => {
    expect(holdsAllergenWarning(text)).toBe(warning);
  });
});

describe('claimProblem (ADR-079)', () => {
  it.each([
    // Never a promise about an allergen, whatever the original says.
    ['Brownie', 'براوني خالٍ من المكسرات', 'allergen_claim'],
    ['براوني', 'Nut-free brownie', 'allergen_claim'],
    ['Nut-free brownie', 'براوني خالٍ من المكسرات', 'allergen_claim'],
    ['Pain maison', 'Homemade bread, gluten free', 'allergen_claim'],
    ['Pancakes', 'Pancakes (GF)', 'allergen_claim'],
    ['لبنة', 'Labneh, safe for people with allergies', 'allergen_claim'],
    // No label that the original does not have.
    ['Lentil soup', 'شوربة عدس نباتية', 'diet_label'],
    ['برغر نباتي', 'Vegan burger', 'diet_label'],
    ['Chicken wrap', 'لفافة دجاج حلال', 'diet_label'],
    ['Limonade', 'Sugar-free lemonade', 'diet_label'],
    // No warning lost, or half of it.
    ['Contains nuts and sesame', 'طبق لذيذ', 'warning_lost'],
    ['Contains nuts and sesame', 'يحتوي على مكسرات', 'warning_lost'],
    ['Contains nuts', 'مع مكسرات', 'warning_lost'],
    ['يحتوي على السمسم', 'With sesame', 'warning_lost'],
  ])('%s → %s: %s', (source, translation, problem) => {
    expect(claimProblem([source], translation)).toBe(problem);
  });

  it.each([
    ['Vegan burger', 'برغر نباتي'],
    ['Vegan burger', 'Burger végétalien'],
    ['برغر نباتي', 'Vegetarian burger'],
    ['دجاج حلال', 'Halal chicken'],
    ['Contains nuts and sesame', 'يحتوي على مكسرات وسمسم'],
    ['قد يحتوي على السمسم', 'May contain traces of sesame'],
    ['Halloumi, tomato and mint', 'حلوم وبندورة ونعنع'],
    ['Fried cauliflower with tahini', 'قرنبيط مقلي بالطحينة'],
    ['Without onions', 'بدون بصل'],
  ])('%s → %s is fine', (source, translation) => {
    expect(claimProblem([source], translation)).toBeNull();
  });

  it('takes what either language of the original says', () => {
    expect(claimProblem(['Falafel', 'فلافل نباتي'], 'Falafel végétarien')).toBeNull();
  });
});
