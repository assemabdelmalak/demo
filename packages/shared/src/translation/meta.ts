import { z } from 'zod';

import { type Locale, LOCALES } from '../i18n.js';
import { type LocalizedText } from '../localized-text.js';

/**
 * Who wrote a text in which language (`translation_meta`, ADR-079). A language with no mark is the
 * owner's own, or printed on their menu. `machine` means that AI wrote it and nobody changed it since.
 */

/**
 * What can carry a mark. `variants`, `ingredients` and `options` speak of a whole list: some name in it
 * is still the machine's in that language.
 */
export const TRANSLATED_FIELDS = [
  'name',
  'description',
  'variants',
  'ingredients',
  'options',
] as const;
export type TranslatedField = (typeof TRANSLATED_FIELDS)[number];

const marks = z.partialRecord(z.enum(LOCALES), z.enum(['owner', 'machine']));

export const translationMetaSchema = z
  .object({ name: marks, description: marks, variants: marks, ingredients: marks, options: marks })
  .partial();
export type TranslationMeta = z.infer<typeof translationMetaSchema>;

export function machineLocales(meta: TranslationMeta, field: TranslatedField): Locale[] {
  return LOCALES.filter((locale) => meta[field]?.[locale] === 'machine');
}

const marked = (locales: readonly Locale[]) =>
  Object.fromEntries(locales.map((locale) => [locale, 'machine' as const]));

/** The marks with these languages of `field` written by the machine. */
export function withMachine(
  meta: TranslationMeta,
  field: TranslatedField,
  locales: readonly Locale[],
): TranslationMeta {
  return locales.length === 0 ? meta : { ...meta, [field]: { ...meta[field], ...marked(locales) } };
}

/** The text without what the machine wrote: the words of the owner or of the paper menu. */
export function ownWords(
  text: LocalizedText,
  meta: TranslationMeta,
  field: TranslatedField,
): LocalizedText {
  const machine = machineLocales(meta, field);
  return machine.length === 0
    ? text
    : Object.fromEntries(
        Object.entries(text).filter(([locale]) => !machine.includes(locale as Locale)),
      );
}

/**
 * The marks of `field` after an owner saved it: every language they changed is theirs. One they left
 * as it was keeps its mark; in a list, as long as one of its names is still there unchanged.
 */
export function marksAfterEdit(
  meta: TranslationMeta,
  field: TranslatedField,
  before: readonly (LocalizedText | null)[],
  after: readonly (LocalizedText | null)[],
): Partial<Record<TranslatedField, Partial<Record<Locale, 'machine'>>>> {
  const left = machineLocales(meta, field).filter((locale) => {
    const known = new Set(before.flatMap((text) => text?.[locale] ?? []));
    return after.some((text) => known.has(text?.[locale] ?? ''));
  });
  return { [field]: marked(left) };
}

/** Without fields that have no mark, for showing it. */
export function cleanMeta(meta: TranslationMeta): TranslationMeta {
  return Object.fromEntries(
    Object.entries(meta).filter(([, languages]) => Object.keys(languages).length > 0),
  );
}
