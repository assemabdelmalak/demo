/**
 * The search normaliser (AI_ARCHITECTURE §B10, ADR-054), shared by the diner's search, the AI
 * tools and the import merge. Pure functions with no dependencies, so they run on the phone.
 *
 * Every rule works one character at a time, so a match found in the normalised text can be mapped
 * back to the characters the diner sees (for the highlight).
 */

const ARABIC_LETTER = /[ء-يٱ-ۓ]/u;
/** Tashkeel (U+064B–U+0652), the superscript alef and the other Quranic marks. */
const ARABIC_MARK = /[ً-ٰٟۖ-ۭ]/u;
const TATWEEL = 'ـ';
const COMBINING_MARK = /\p{M}/u;

const ARABIC_FOLD: Record<string, string> = {
  أ: 'ا',
  إ: 'ا',
  آ: 'ا',
  ٱ: 'ا',
  ى: 'ي',
  ة: 'ه',
  ؤ: 'و',
  ئ: 'ي',
  // Persian and Urdu forms that turn up in typed Arabic.
  ک: 'ك',
  ی: 'ي',
  ۀ: 'ه',
};

/** One Arabic character as search compares it ('' for a mark or tatweel); others pass through. */
function foldArabicChar(char: string): string {
  if (char === TATWEEL || ARABIC_MARK.test(char)) return '';
  const folded = ARABIC_FOLD[char];
  if (folded !== undefined) return folded;
  const code = char.codePointAt(0) ?? 0;
  // Arabic-Indic and Persian digits read as Western digits.
  if (code >= 0x0660 && code <= 0x0669) return String(code - 0x0660);
  if (code >= 0x06f0 && code <= 0x06f9) return String(code - 0x06f0);
  return char;
}

/** One Latin (or other) character: accents off (NFKD), lower case. */
function foldLatinChar(char: string): string {
  return char
    .normalize('NFKD')
    .split('')
    .filter((part) => !COMBINING_MARK.test(part))
    .join('')
    .toLowerCase();
}

/** Apostrophes inside a word ("man'oushe") are dropped rather than splitting it. */
const APOSTROPHE = /['’‘`ʼ]/u;

/** One character (code point) as search compares it. */
export function normalizeChar(char: string): string {
  if (APOSTROPHE.test(char)) return '';
  if (ARABIC_LETTER.test(char) || char === TATWEEL || ARABIC_MARK.test(char)) {
    return foldArabicChar(char);
  }
  const arabicDigit = foldArabicChar(char);
  if (arabicDigit !== char) return arabicDigit;
  return foldLatinChar(char);
}

/**
 * Arabic as search compares it (B10): tashkeel and tatweel removed; أ إ آ → ا; ى → ي; ة → ه;
 * ؤ → و; ئ → ي; Arabic-Indic digits → 0–9. Other characters are left as they are.
 */
export function normalizeArabic(text: string): string {
  return Array.from(text, foldArabicChar).join('');
}

/** Latin as search compares it (B10): NFKD, accents removed, lower case. */
export function normalizeLatin(text: string): string {
  return Array.from(text, foldLatinChar).join('');
}

/** Both at once, for text that may mix the scripts. */
export function normalizeSearchText(text: string): string {
  return Array.from(text, normalizeChar).join('');
}

/** A name reduced to what two printings of it share: no case, marks, spaces or punctuation. */
export function nameLetters(name: string): string {
  return normalizeSearchText(name).replace(/[^\p{L}\p{N}]/gu, '');
}

/** A word of a text, with where it sits in the original string (UTF-16 offsets). */
export interface SearchToken {
  /** Offset of the word's first character in the original text. */
  start: number;
  /** Offset just after its last character. */
  end: number;
  /** The word, normalised. */
  norm: string;
  /** For each original character: its offset and how many normalised characters it gave. */
  pieces: readonly { offset: number; length: number }[];
}

const WORD_CHAR = /[\p{L}\p{N}]/u;

/**
 * Splits a text into words: runs of letters and digits, with their marks (tashkeel, accents) and
 * any apostrophe between two letters. A word that normalises to nothing (only marks) is dropped.
 */
export function tokenize(text: string): SearchToken[] {
  const tokens: SearchToken[] = [];
  let current: { start: number; end: number; pieces: { offset: number; length: number }[] } | null =
    null;
  let norm = '';
  const flush = () => {
    if (current && norm) tokens.push({ ...current, norm });
    current = null;
    norm = '';
  };
  let offset = 0;
  const chars = Array.from(text);
  chars.forEach((char, index) => {
    const isWord = WORD_CHAR.test(char);
    const isMark = COMBINING_MARK.test(char) || ARABIC_MARK.test(char);
    const next = chars[index + 1];
    const isInnerApostrophe =
      APOSTROPHE.test(char) && current !== null && next !== undefined && WORD_CHAR.test(next);
    if (isWord || ((isMark || isInnerApostrophe) && current)) {
      const piece = normalizeChar(char);
      current ??= { start: offset, end: offset, pieces: [] };
      current.pieces.push({ offset, length: piece.length });
      current.end = offset + char.length;
      norm += piece;
    } else {
      flush();
    }
    offset += char.length;
  });
  flush();
  return tokens;
}

/**
 * Where, in the original text, the first `length` normalised characters of a token end; marks
 * that follow them (a shadda, an accent) are included so a highlight never cuts a letter in two.
 */
export function originalEnd(token: SearchToken, length: number): number {
  let count = 0;
  for (const [index, piece] of token.pieces.entries()) {
    count += piece.length;
    if (count >= length) {
      // Include following pieces that gave nothing (marks).
      let end = index + 1;
      while (end < token.pieces.length && token.pieces[end]?.length === 0) end += 1;
      const after = token.pieces[end];
      return after ? after.offset : token.end;
    }
  }
  return token.end;
}

export function isArabicWord(norm: string): boolean {
  return ARABIC_LETTER.test(norm);
}

/** Arabizi's digits as a Latin spelling would write them (7ummus → hummus). */
const LATIN_DIGITS: Record<string, string> = {
  '2': '',
  '3': '',
  '5': 'kh',
  '7': 'h',
  '8': 'gh',
  '9': 'k',
};

/**
 * A Latin word's spelling key: the ways Lebanese dish names are written in Latin letters fold to
 * one form (fattoush, fatoush, fattouch → fatush; kibbeh, kebbe → kibi; hommos, houmous → humus).
 * Arabizi digits become letters when the word has letters too.
 */
export function latinKey(norm: string): string {
  let word = norm;
  if (/[a-z]/.test(word)) word = word.replace(/[235789]/g, (digit) => LATIN_DIGITS[digit] ?? '');
  word = word
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/q/g, 'k')
    .replace(/ch/g, 'sh')
    .replace(/ou/g, 'u')
    .replace(/oo/g, 'u')
    .replace(/ee/g, 'i')
    .replace(/e/g, 'i')
    .replace(/o/g, 'u')
    .replace(/y/g, 'i');
  if (word.length > 3) word = word.replace(/([aiu])h$/, '$1');
  return word.replace(/(.)\1+/g, '$1');
}

/** The article and the particles fused to it: بالثوم is ثوم "with garlic". */
const ARABIC_ARTICLES = ['وال', 'بال', 'كال', 'فال', 'لل', 'ال'];

/**
 * An Arabic word's key: the article ال (with و ب ك ف or ل before it) dropped from a word long
 * enough to have one, so التبولة and تبولة, بالثوم and ثوم compare equal.
 */
export function arabicKey(norm: string): string {
  const article = ARABIC_ARTICLES.find(
    (prefix) => norm.startsWith(prefix) && norm.length - prefix.length >= 2,
  );
  return article && norm.length > 3 ? norm.slice(article.length) : norm;
}

/**
 * An Arabic word's consonants: long vowels (ا و ي), hamza and a final ه removed, doubled letters
 * once. Used to compare an Arabizi word with Arabic text (la7me ↔ لحمة).
 */
export function arabicSkeleton(norm: string): string {
  return arabicKey(norm)
    .replace(/[اويء]/g, '')
    .replace(/ه$/, '')
    .replace(/(.)\1+/g, '$1');
}

/** "330ml", "7up": a size or a brand, where the digits are digits and not Arabizi. */
const COUNTED = /^\d+[a-z]{0,3}$/;

/**
 * A whole name by how it sounds, so that "Fattoush" and "Fatouch", or تبولة and التبولة, are one.
 * For pointing two dishes out to a person; never for deciding alone that they are the same.
 */
export function nameSpelling(name: string): string {
  return tokenize(name)
    .map(({ norm }) => {
      if (isArabicWord(norm)) return arabicKey(norm);
      return COUNTED.test(norm) ? norm : latinKey(norm);
    })
    .join('');
}
