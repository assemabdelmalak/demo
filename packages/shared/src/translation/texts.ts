import { type Locale, LOCALES } from '../i18n.js';
import { type LocalizedText } from '../localized-text.js';
import { ownWords, type TranslatedField, type TranslationMeta } from './meta.js';

/**
 * Texts that miss a language, and how a translation is put in its place (P6-T04.a, ADR-079). Pure: the
 * draft of an import and the menu itself use the same rules. Only what is empty is ever filled.
 */

/** What a text is, so that a size is not translated like a sentence. */
export const TRANSLATED_KINDS = [
  'category',
  'dish',
  'description',
  'size',
  'ingredient',
  'option_group',
  'option',
] as const;
export type TranslatedKind = (typeof TRANSLATED_KINDS)[number];

export interface TextToTranslate<Place = unknown> {
  /** Where it belongs; whoever collected it reads it again. */
  place: Place;
  kind: TranslatedKind;
  /** The whole text as it was read, to notice a change made since. */
  text: LocalizedText;
  /** What to translate from: the owner's or the printed words, never another translation. */
  source: LocalizedText;
  into: Locale[];
  /** The dish it belongs to, when that helps to understand it. */
  about: LocalizedText | null;
  max: number;
}

export interface TranslatedText<Place = unknown> {
  entry: TextToTranslate<Place>;
  /** One or more of the languages asked for. */
  found: LocalizedText;
}

const hasText = (text: LocalizedText, locale: Locale) => (text[locale] ?? '').trim() !== '';

export function missingLocales(text: LocalizedText, targets: readonly Locale[]): Locale[] {
  return LOCALES.filter((locale) => targets.includes(locale) && !hasText(text, locale));
}

/** The entry for one text, or none when nothing is missing or there is nothing to translate from. */
export function textToTranslate<Place>(
  place: Place,
  what: Pick<TextToTranslate, 'kind' | 'text' | 'max'> & { about?: LocalizedText | null },
  marks: { meta: TranslationMeta; field: TranslatedField },
  targets: readonly Locale[],
): TextToTranslate<Place>[] {
  const { kind, text, max, about = null } = what;
  const into = missingLocales(text, targets);
  const own = ownWords(text, marks.meta, marks.field);
  const source = LOCALES.some((locale) => hasText(own, locale)) ? own : text;
  if (into.length === 0 || !LOCALES.some((locale) => hasText(source, locale))) return [];
  return [{ place, kind, text, source, into, about, max }];
}

export function sameText(a: LocalizedText, b: LocalizedText): boolean {
  return LOCALES.every((locale) => a[locale] === b[locale]);
}

const comparable = (text: string, locale: Locale) => text.trim().toLocaleLowerCase(locale);

/**
 * A list of names with the translations found for some of them (`undefined` for the others), and the
 * languages that were filled. A name that another one of the list has already is left out: a menu
 * refuses two sizes with one name (ADR-038).
 */
export function fillTexts(
  texts: readonly LocalizedText[],
  found: readonly (LocalizedText | undefined)[],
): { texts: LocalizedText[]; filled: Locale[] } {
  const next = texts.map((text) => ({ ...text }));
  const filled = LOCALES.filter((locale) => {
    const used = new Set(
      texts.flatMap((text) =>
        hasText(text, locale) ? [comparable(text[locale] ?? '', locale)] : [],
      ),
    );
    const before = used.size;
    next.forEach((text, index) => {
      const translation = found[index]?.[locale];
      if (!translation || hasText(text, locale)) return;
      const key = comparable(translation, locale);
      if (used.has(key)) return;
      used.add(key);
      text[locale] = translation;
    });
    return used.size > before;
  });
  return { texts: next, filled };
}
