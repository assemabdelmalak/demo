import { normalizeSearchText } from '@radd/shared/search';

import { ALLERGEN_WORDS, ALLERGY_WORDS } from './lexicon.js';

/**
 * Finds "nut-free", "without gluten", "safe for coeliacs" and the like (ALLERGEN_SAFETY §2, ADR-077).
 * Such words on a menu are the owner's own promise. Read by a machine they must not slip into a
 * description, where a diner would take them for a confirmed fact. When in doubt it finds one: the
 * cost is that a person looks at a line.
 */

const alternatives = (words: readonly string[]) =>
  [...new Set(words)].sort((a, b) => b.length - a.length).join('|');

// Arabic glues و ف ب ل ك and the article to the word; Latin words take a plural.
export const oneOf = (words: readonly string[]) =>
  String.raw`(?<!\p{L})(?:[وف]?[بلك]?(?:ال|ل)?)(?:${alternatives(words)})(?:s|es|x)?(?!\p{L})`;
const ALLERGY = oneOf(ALLERGY_WORDS);
const TERM = oneOf([...Object.values(ALLERGEN_WORDS).flat(), ...ALLERGY_WORDS]);

const word = (words: string) => String.raw`(?<!\p{L})و?(?:${words})(?!\p{L})`;

/** "without …": an allergen named anywhere after it, up to the end of the phrase. */
const WITHOUT = word(
  [
    String.raw`free (?:of|from)|without|no|non|zero|0 ?%|never any`,
    String.raw`(?:does not|doesnt|do not|dont|not) (?:contain|include|have|use)`,
    String.raw`بدون|من دون|دون|بلا|خال(?:ي|يه)?(?: من)?|(?:لا|ما) [يت]?حتوي|ما في(?:ه|ها)?|صفر`,
    String.raw`sans|aucune?|zero|ne contien(?:t|nent) (?:pas|aucune?)`,
  ].join('|'),
);
const AFTER = String.raw`[\s-]*(?:free|friendly|less|safe)(?!\p{L})`;
/** "safe for …": an allergen after it, or an allergy on either side. */
const SAFE = word(
  'safe|suitable|ok for|okay for|fine for|good for|امن|امنه|مناسب|مناسبه|ملائم|ملائمه|convient|adapte|sur pour',
);

const CLAIMS = [
  new RegExp(`${WITHOUT}.*${TERM}`, 'u'),
  new RegExp(`${TERM}${AFTER}`, 'u'),
  new RegExp(`${SAFE}.*${TERM}|${ALLERGY}.*${SAFE}`, 'u'),
];
/** The letters menus print beside a dish: gluten-free, dairy-free, nut-free. */
const LETTERS = /(?<![\p{L}\d])(?:GF|DF|NF|G\.F\.|D\.F\.|N\.F\.)(?![\p{L}\d])/u;

const ONLY_TERMS = new RegExp(
  String.raw`^(?:${TERM}|(?<!\p{L})(?:and|or|et|ou|nor|و|او|ولا)(?!\p{L})|[\s&+-])+$`,
  'u',
);

export function holdsAllergenClaim(text: string): boolean {
  if (LETTERS.test(text)) return true;
  const phrases = text.split(/[.;:!?؟؛,،\n•|()[\]]+/u);
  // The whole text too: "Free from: gluten" is cut at its colon.
  return (
    phrases.some((phrase) => {
      const plain = normalizeSearchText(phrase);
      return CLAIMS.some((claim) => claim.test(plain));
    }) || new RegExp(`${WITHOUT}\\s*:.*${TERM}`, 'u').test(normalizeSearchText(text))
  );
}

/** One look at each character: a pattern that ends in `$` starts again at every mark (CodeQL, PR 18). */
function withoutMarksAtTheEnd(text: string): string {
  let end = text.length;
  while (end > 0 && /[\s;,،؛•|-]/u.test(text.charAt(end - 1))) end -= 1;
  return text.slice(0, end);
}

/**
 * The text without its allergen claims, and the claims. "Without nuts, dairy or eggs" goes as one,
 * so that what is left never reads as if the dish had dairy and eggs.
 */
export function splitAllergenClaims(text: string): { text: string; claims: string[] } {
  if (!holdsAllergenClaim(text)) return { text, claims: [] };
  // Each phrase, its words alone, and the marks that end it.
  const phrases = [...text.matchAll(/([^.;!?؟؛,،\n•|()[\]]*)(?:[.;!?؟؛,،\n•|()[\]]+|$)/gu)];
  const kept: string[] = [];
  const claims: string[][] = [];
  // The claim that the phrase before belongs to.
  let claim: string[] | undefined;
  for (const [phrase, own = ''] of phrases) {
    const words = own.trim();
    if (words === '') continue;
    if (claim && ONLY_TERMS.test(normalizeSearchText(words))) claim.push(words);
    else if (holdsAllergenClaim(words)) {
      claim = [words];
      claims.push(claim);
    } else {
      claim = undefined;
      kept.push(phrase);
    }
  }
  const rest = withoutMarksAtTheEnd(
    kept
      .join('')
      // "Pancakes (GF)" leaves its bracket behind.
      .replace(/[()[\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s.;,،؛•|-]+/u, ''),
  );
  // "Free from: colours, gluten" is a claim in none of its phrases: then nothing is kept.
  if (holdsAllergenClaim(rest)) return { text: '', claims: [text.trim()] };
  return { text: rest, claims: claims.map((words) => words.join(', ')) };
}
