import { type Locale } from '../i18n.js';
import { type LocalizedText } from '../localized-text.js';
import {
  machineLocales,
  TRANSLATED_FIELDS,
  type TranslatedField,
  type TranslationMeta,
} from './meta.js';

/**
 * What a machine wrote on one dish, category or group of options, as a person looks it over (P6-T04.b,
 * ADR-079). The console shows these words and sends them back with "Looks right"; the API compares them
 * with the menu as it is then, so that nobody vouches for words they did not see.
 */

interface Listed {
  name: LocalizedText;
  position: number;
}

/** A dish, category or group; each has only the fields it knows. */
export interface MarkedTexts {
  name: LocalizedText;
  description?: LocalizedText | null;
  variants?: readonly Listed[];
  ingredients?: readonly Listed[];
  options?: readonly Listed[];
  translationMeta: TranslationMeta;
}

/** Every text of a field: one, or a list's in its order. */
export function textsOf(of: MarkedTexts, field: TranslatedField): LocalizedText[] {
  if (field === 'name') return [of.name];
  if (field === 'description') return of.description ? [of.description] : [];
  return [...(of[field] ?? [])].sort((a, b) => a.position - b.position).map(({ name }) => name);
}

/** The words of a field in one language, a gap in a list as an empty text. */
export function wordsOf(of: MarkedTexts, field: TranslatedField, locale: Locale): string[] {
  return textsOf(of, field).map((text) => text[locale] ?? '');
}

/** The fields a machine wrote in this language, whole lists included. */
export function machineFields(of: MarkedTexts, locale: Locale): TranslatedField[] {
  return TRANSLATED_FIELDS.filter(
    (field) =>
      machineLocales(of.translationMeta, field).includes(locale) &&
      wordsOf(of, field, locale).some((words) => words !== ''),
  );
}

/** Those fields with their words, as "Looks right" sends them. */
export function machineWords(
  of: MarkedTexts,
  locale: Locale,
): Partial<Record<TranslatedField, string[]>> {
  return Object.fromEntries(
    machineFields(of, locale).map((field) => [field, wordsOf(of, field, locale)]),
  );
}

/** Whether the words are still the ones that were seen, field by field. */
export function sameWords(
  of: MarkedTexts,
  locale: Locale,
  seen: Partial<Record<TranslatedField, readonly string[]>>,
): boolean {
  return TRANSLATED_FIELDS.every((field) => {
    const words = seen[field];
    if (words === undefined) return true;
    const now = wordsOf(of, field, locale);
    return now.length === words.length && now.every((text, index) => text === words[index]);
  });
}
