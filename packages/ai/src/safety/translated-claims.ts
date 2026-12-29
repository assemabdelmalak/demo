import { ALLERGEN_CODES, type AllergenCode } from '@radd/shared';
import { normalizeSearchText } from '@radd/shared/search';

import { holdsAllergenClaim, oneOf } from './allergen-claims.js';
import { ALLERGEN_WORDS, ALLERGY_WORDS } from './lexicon.js';

/**
 * What a translation may not say about allergens and diets (ALLERGEN_SAFETY §2, ADR-079). AI never
 * writes a promise that a dish is free of something, adds no diet label, and drops no warning. When in
 * doubt a translation is refused: the diner then reads the owner's own words.
 */

/** Labels a diner may rely on, as `normalizeSearchText` writes them. */
export const DIET_WORDS = {
  vegan: [
    ...['vegan', 'plant based', 'فيغان', 'فيجان', 'فيغن', 'نباتي صرف', 'نباتي بالكامل'],
    ...['vegetalien', 'vegetalienne', 'vegane'],
  ],
  vegetarian: [
    ...[
      'vegetarian',
      'veggie',
      'meatless',
      'نباتي',
      'نباتيه',
      'vegetarien',
      'vegetarienne',
      'vege',
    ],
  ],
  halal: ['halal', 'حلال', 'hallal'],
  kosher: ['kosher', 'كوشر', 'casher', 'cacher'],
  organic: ['organic', 'عضوي', 'عضويه', 'bio', 'biologique'],
  sugar_free: [
    ...['sugar free', 'sugarless', 'no sugar', 'no added sugar', 'without sugar', 'diabetic'],
    ...['بدون سكر', 'بلا سكر', 'خالي من السكر', 'خال من السكر', 'sans sucre', 'diabetique'],
  ],
  alcohol_free: [
    ...['alcohol free', 'non alcoholic', 'no alcohol', 'without alcohol'],
    ...['بدون كحول', 'بلا كحول', 'خالي من الكحول', 'خال من الكحول', 'sans alcool'],
  ],
} as const satisfies Record<string, readonly string[]>;
export type DietLabel = keyof typeof DIET_WORDS;

const matcher = (words: readonly string[]) => new RegExp(oneOf(words), 'u');
const DIETS = (Object.keys(DIET_WORDS) as DietLabel[]).map(
  (label) => [label, matcher(DIET_WORDS[label])] as const,
);
const ALLERGENS = [
  ...ALLERGEN_CODES.map((code) => [code, matcher(ALLERGEN_WORDS[code])] as const),
  ['allergy', matcher(ALLERGY_WORDS)] as const,
];
/** "contains nuts", "may contain traces of sesame". */
const WARNING = matcher([
  ...['contain', 'contains', 'containing', 'trace', 'allergen'],
  ...['يحتوي', 'تحتوي', 'محتوي', 'اثار', 'contient', 'contiennent', 'contenir', 'contenant'],
]);

/** Hyphens join a label ("plant-based"), so they count as spaces. */
const plain = (text: string) => normalizeSearchText(text).replace(/[-‐-–]/gu, ' ');

const namedIn = <T>(text: string, list: readonly (readonly [T, RegExp])[]): Set<T> => {
  const words = plain(text);
  return new Set(list.flatMap(([name, pattern]) => (pattern.test(words) ? [name] : [])));
};

export const dietLabels = (text: string): Set<DietLabel> => namedIn(text, DIETS);
export const namedAllergens = (text: string): Set<AllergenCode | 'allergy'> =>
  namedIn(text, ALLERGENS);

/** A printed or typed warning that names an allergen. */
export const holdsAllergenWarning = (text: string): boolean =>
  WARNING.test(plain(text)) && namedAllergens(text).size > 0;

export type ClaimProblem = 'allergen_claim' | 'diet_label' | 'warning_lost';

/** What a translation says about allergens or a diet that it must not, or null. */
export function claimProblem(source: readonly string[], translation: string): ClaimProblem | null {
  if (holdsAllergenClaim(translation)) return 'allergen_claim';
  const said = new Set(source.flatMap((text) => [...dietLabels(text)]));
  // Every vegan dish is vegetarian; the other way round it would be a promise nobody made.
  if (said.has('vegan')) said.add('vegetarian');
  if ([...dietLabels(translation)].some((label) => !said.has(label))) return 'diet_label';
  const warned = source.filter(holdsAllergenWarning).flatMap((text) => [...namedAllergens(text)]);
  if (warned.length > 0) {
    const named = namedAllergens(translation);
    if (!holdsAllergenWarning(translation) || warned.some((allergen) => !named.has(allergen))) {
      return 'warning_lost';
    }
  }
  return null;
}
