import { type Locale, type LocalizedText, westernDigits } from '@radd/shared';

import { cleanText, holdsContact } from '../import/clean-text.js';
import { type ClaimProblem, claimProblem } from '../safety/translated-claims.js';

/** Why a translation is not used; the text then stays empty in that language (ADR-079). */
export type TranslationRefusal =
  | ClaimProblem
  | 'empty'
  /** Not written in the language's letters. */
  | 'wrong_script'
  /** Never cut: half a sentence can say the opposite. */
  | 'too_long'
  /** It has a number that the original does not. */
  | 'number_added'
  | 'contact';

const ARABIC = /\p{Script=Arabic}/u;
const LETTER = /\p{L}/u;

const numbersIn = (text: string) => westernDigits(text).match(/\d+/g) ?? [];

function rightScript(text: string, locale: Locale): boolean {
  if (!LETTER.test(text)) return false;
  return locale === 'ar' ? ARABIC.test(text) : !ARABIC.test(text);
}

/** The translation as it may be kept, or why not. The model's word alone is never enough. */
export function checkTranslation(
  source: LocalizedText,
  locale: Locale,
  given: string,
  max: number,
): { ok: true; text: string } | { ok: false; reason: TranslationRefusal } {
  const originals = Object.values(source);
  const text = cleanText(given);
  const refuse = (reason: TranslationRefusal) => ({ ok: false as const, reason });
  if (text === '') return refuse('empty');
  if (text.length > max) return refuse('too_long');
  if (!rightScript(text, locale)) return refuse('wrong_script');
  const known = new Set(originals.flatMap(numbersIn));
  if (numbersIn(text).some((number) => !known.has(number))) return refuse('number_added');
  if (holdsContact(text) && !originals.some(holdsContact)) return refuse('contact');
  const problem = claimProblem(originals, text);
  return problem ? refuse(problem) : { ok: true, text };
}
