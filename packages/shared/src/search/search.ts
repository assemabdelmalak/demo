import { arabiziToArabicHints } from './arabizi.js';
import {
  arabicKey,
  arabicSkeleton,
  isArabicWord,
  latinKey,
  originalEnd,
  type SearchToken,
  tokenize,
} from './normalize.js';
import { DISH_SYNONYMS } from './synonyms.js';

/**
 * Menu search (ADR-054, B10): run on the phone over the published menu, a few hundred dishes at
 * most, so there is no request per keystroke. Each query word must match a word of the dish's
 * name, category or description, in any of the menu's languages; the dish's score adds up how
 * well, with names counting most. The result also says which characters matched, field by field,
 * so the page can highlight them in either script.
 */

export type SearchFieldKind = 'name' | 'category' | 'description';

/** One text of a dish: its name, description or category's name in one language. */
export interface SearchField {
  /** The caller's name for the field (`name:en`), used for its highlight ranges. */
  key: string;
  kind: SearchFieldKind;
  text: string;
}

export interface SearchEntry {
  id: string;
  fields: readonly SearchField[];
}

/** A dish found: its score and, per field key, the character ranges `[start, end)` that matched. */
export interface SearchMatch {
  id: string;
  score: number;
  ranges: Record<string, [number, number][]>;
}

const FIELD_WEIGHT: Record<SearchFieldKind, number> = { name: 1, category: 0.6, description: 0.5 };
/** A query word below this match score does not count as found. */
const MIN_WORD_SCORE = 0.3;
const MIN_TRIGRAM_SIMILARITY = 0.45;

interface WordForm {
  norm: string;
  key: string;
  arabic: boolean;
  /** Arabic only: the consonants, to compare with Arabizi. */
  skeleton: string;
}

interface IndexedWord extends WordForm {
  token: SearchToken;
  trigrams: ReadonlySet<string>;
}

interface IndexedField {
  key: string;
  kind: SearchFieldKind;
  words: IndexedWord[];
}

interface IndexedEntry {
  id: string;
  order: number;
  fields: IndexedField[];
}

export interface SearchIndex {
  entries: readonly IndexedEntry[];
}

interface QueryWord extends WordForm {
  trigrams: ReadonlySet<string>;
  hints: { words: ReadonlySet<string>; skeletons: ReadonlySet<string> };
  synonyms: readonly WordForm[];
}

function wordForm(norm: string): WordForm {
  const arabic = isArabicWord(norm);
  return {
    norm,
    key: arabic ? arabicKey(norm) : latinKey(norm),
    arabic,
    skeleton: arabic ? arabicSkeleton(norm) : '',
  };
}

/** pg_trgm's trigrams: the word padded with two spaces before and one after. */
export function trigrams(word: string): Set<string> {
  const padded = `  ${word} `;
  const result = new Set<string>();
  for (let index = 0; index + 3 <= padded.length; index += 1)
    result.add(padded.slice(index, index + 3));
  return result;
}

/** Shared trigrams over all trigrams (pg_trgm's `similarity`), 0 to 1. */
export function trigramSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const gram of a) if (b.has(gram)) shared += 1;
  return shared / (a.size + b.size - shared);
}

/** Every synonym group as word forms, keyed by each member's normalised word and key. */
const SYNONYM_LOOKUP: ReadonlyMap<string, readonly WordForm[]> = (() => {
  const lookup = new Map<string, WordForm[]>();
  for (const group of DISH_SYNONYMS) {
    const forms = group.flatMap((term) => {
      const [word] = tokenize(term);
      return word ? [wordForm(word.norm)] : [];
    });
    for (const form of forms) {
      for (const lookupKey of [`n:${form.norm}`, `k:${form.key}`]) {
        lookup.set(lookupKey, [...(lookup.get(lookupKey) ?? []), ...forms]);
      }
    }
  }
  return lookup;
})();

function synonymsOf(form: WordForm): WordForm[] {
  const found = [
    ...(SYNONYM_LOOKUP.get(`n:${form.norm}`) ?? []),
    ...(SYNONYM_LOOKUP.get(`k:${form.key}`) ?? []),
  ];
  const seen = new Set<string>([form.norm]);
  return found.filter((other) => !seen.has(other.norm) && seen.add(other.norm));
}

/** Words that say nothing on their own; dropped from a query that has other words. */
const STOP_WORDS = new Set([
  'and',
  'with',
  'the',
  'of',
  'a',
  'w',
  'bi',
  'b',
  'et',
  'avec',
  'de',
  'du',
  'la',
  'le',
  'و',
  'مع',
  'ب',
  'في',
]);

function queryWords(query: string): QueryWord[] {
  const words = tokenize(query).map((token) => token.norm);
  const kept = words.filter((word) => !STOP_WORDS.has(word));
  return (kept.length > 0 ? kept : words).map((norm) => {
    const form = wordForm(norm);
    const hints = form.arabic ? { words: [], skeletons: [] } : arabiziToArabicHints(norm);
    return {
      ...form,
      trigrams: trigrams(form.key),
      hints: { words: new Set(hints.words), skeletons: new Set(hints.skeletons) },
      synonyms: synonymsOf(form),
    };
  });
}

/** Prepares the menu's texts once; search them with `searchMenu`. */
export function buildSearchIndex(entries: readonly SearchEntry[]): SearchIndex {
  return {
    entries: entries.map((entry, order) => ({
      id: entry.id,
      order,
      fields: entry.fields.map((field) => ({
        key: field.key,
        kind: field.kind,
        words: tokenize(field.text).map((token) => {
          const form = wordForm(token.norm);
          return { ...form, token, trigrams: trigrams(form.key) };
        }),
      })),
    })),
  };
}

interface WordMatch {
  score: number;
  /** Where the highlight ends in the original text (the word's end, or a typed prefix's). */
  end: number;
}

function sameForm(form: WordForm, word: IndexedWord): number {
  if (form.arabic !== word.arabic) return 0;
  if (form.norm === word.norm) return 1;
  if (form.key === word.key) return 0.95;
  return 0;
}

/** How well one query word matches one word of a text, or null for no match. */
function matchWord(query: QueryWord, word: IndexedWord): WordMatch | null {
  const whole = word.token.end;
  const exact = sameForm(query, word);
  if (exact > 0) return { score: exact, end: whole };

  if (query.arabic === word.arabic) {
    // A word being typed: the start of the word, or of the word after its article (الـ).
    if (word.norm.startsWith(query.norm)) {
      return { score: 0.8, end: originalEnd(word.token, query.norm.length) };
    }
    if (word.key.startsWith(query.key) && query.key.length >= (query.arabic ? 2 : 3)) {
      const end = query.arabic
        ? originalEnd(word.token, word.norm.length - word.key.length + query.key.length)
        : whole;
      return { score: 0.7, end };
    }
  } else if (!query.arabic) {
    // Arabizi against Arabic text: the word map, then the consonants.
    if (query.hints.words.has(word.norm) || query.hints.words.has(word.key)) {
      return { score: 0.85, end: whole };
    }
    if (word.skeleton.length >= 2 && query.hints.skeletons.has(word.skeleton)) {
      return { score: 0.8, end: whole };
    }
  }

  for (const synonym of query.synonyms) {
    if (sameForm(synonym, word) > 0) return { score: 0.85, end: whole };
    if (
      synonym.arabic === word.arabic &&
      synonym.norm.length >= 4 &&
      word.norm.startsWith(synonym.norm)
    ) {
      return { score: 0.8, end: whole };
    }
  }

  // A misspelling: close enough by trigrams.
  if (query.arabic === word.arabic && query.key.length >= 3 && word.key.length >= 3) {
    const similarity = trigramSimilarity(query.trigrams, word.trigrams);
    if (similarity >= MIN_TRIGRAM_SIMILARITY) return { score: 0.75 * similarity, end: whole };
  }
  return null;
}

function mergeRanges(ranges: [number, number][]): [number, number][] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: [number, number][] = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }
  return merged;
}

/**
 * The dishes that match every word of the query, best first (menu order between equals). An
 * empty query (or one of marks and spaces only) finds nothing: the caller shows the menu.
 */
export function searchMenu(index: SearchIndex, query: string): SearchMatch[] {
  const words = queryWords(query);
  if (words.length === 0) return [];
  const found: (SearchMatch & { order: number })[] = [];

  for (const entry of index.entries) {
    const ranges: Record<string, [number, number][]> = {};
    let score = 0;
    let allInNames = true;
    let startsAName = false;
    let missing = false;

    for (const [position, query] of words.entries()) {
      let best = 0;
      let bestInName = false;
      for (const field of entry.fields) {
        for (const [wordIndex, word] of field.words.entries()) {
          const match = matchWord(query, word);
          if (!match || match.score < MIN_WORD_SCORE) continue;
          (ranges[field.key] ??= []).push([word.token.start, match.end]);
          const weighted = match.score * FIELD_WEIGHT[field.kind];
          if (weighted > best || (weighted === best && field.kind === 'name')) {
            best = weighted;
            bestInName = field.kind === 'name';
          }
          if (position === 0 && wordIndex === 0 && field.kind === 'name') startsAName = true;
        }
      }
      if (best === 0) {
        missing = true;
        break;
      }
      score += best;
      allInNames &&= bestInName;
    }
    if (missing) continue;
    if (allInNames) score += 0.5;
    if (startsAName) score += 0.25;
    for (const key of Object.keys(ranges)) ranges[key] = mergeRanges(ranges[key] ?? []);
    found.push({ id: entry.id, score, ranges, order: entry.order });
  }

  return found
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map(({ id, score, ranges }) => ({ id, score, ranges }));
}

/**
 * A text cut into plain and highlighted parts by `searchMenu`'s ranges, for rendering with
 * `<mark>`; a text with no ranges is one plain part.
 */
export function highlightParts(
  text: string,
  ranges: readonly [number, number][] | undefined,
): { text: string; match: boolean }[] {
  if (!ranges || ranges.length === 0) return [{ text, match: false }];
  const parts: { text: string; match: boolean }[] = [];
  let cursor = 0;
  for (const [start, end] of mergeRanges([...ranges])) {
    const from = Math.max(start, cursor);
    const to = Math.min(end, text.length);
    if (from >= to) continue;
    if (from > cursor) parts.push({ text: text.slice(cursor, from), match: false });
    parts.push({ text: text.slice(from, to), match: true });
    cursor = to;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), match: false });
  return parts;
}
