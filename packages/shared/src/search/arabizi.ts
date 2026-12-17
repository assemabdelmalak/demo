import { arabicSkeleton, normalizeArabic } from './normalize.js';

/**
 * Common Lebanese words in Arabizi and their Arabic (B10's word map). Keys are normalised Latin;
 * values are normalised Arabic.
 */
const ARABIZI_WORDS: Record<string, string[]> = {
  jebne: ['جبنه'],
  jibne: ['جبنه'],
  jebneh: ['جبنه'],
  la7me: ['لحمه', 'لحم'],
  lahme: ['لحمه', 'لحم'],
  la7m: ['لحم'],
  djej: ['دجاج'],
  djaj: ['دجاج'],
  jej: ['دجاج'],
  '7arr': ['حار', 'حاره'],
  '7ar': ['حار', 'حاره'],
  harr: ['حار', 'حاره'],
  '5ebez': ['خبز'],
  khebez: ['خبز'],
  khobz: ['خبز'],
  toum: ['توم', 'ثوم'],
  samak: ['سمك'],
  riz: ['رز', 'ارز'],
  '2ahwe': ['قهوه'],
  ahwe: ['قهوه'],
  shai: ['شاي'],
  chai: ['شاي'],
  '7elo': ['حلو', 'حلويات'],
  helo: ['حلو', 'حلويات'],
  '3asir': ['عصير'],
  '3a9ir': ['عصير'],
  asir: ['عصير'],
  mayy: ['مي', 'ماء'],
  may: ['مي', 'ماء'],
  laban: ['لبن'],
  khodra: ['خضره'],
  '5odra': ['خضره'],
  ma2le: ['مقلي'],
  m2ali: ['مقالي'],
  meshwe: ['مشوي'],
  mashawi: ['مشاوي'],
};

/** Arabizi letters and digits in Arabic (B10: 2 → ء or ق, 3 → ع, 5 → خ, 7 → ح, 8 → غ, 9 → ق). */
const DIGRAPHS: [string, string][] = [
  ['kh', 'خ'],
  ['sh', 'ش'],
  ['ch', 'ش'],
  ['gh', 'غ'],
  ['th', 'ث'],
  ['dh', 'ذ'],
];
const LETTERS: Record<string, string> = {
  '3': 'ع',
  '5': 'خ',
  '7': 'ح',
  '8': 'غ',
  '9': 'ق',
  b: 'ب',
  p: 'ب',
  t: 'ت',
  j: 'ج',
  g: 'ج',
  d: 'د',
  r: 'ر',
  z: 'ز',
  s: 'س',
  f: 'ف',
  v: 'ف',
  q: 'ق',
  k: 'ك',
  c: 'ك',
  l: 'ل',
  m: 'م',
  n: 'ن',
  h: 'ه',
  w: 'و',
  y: 'ي',
  x: 'كس',
  // Short vowels are not written; a skeleton drops the long ones anyway.
  a: '',
  e: '',
  i: '',
  o: '',
  u: '',
};

const ARABIZI_DIGIT = /[235789]/;

/** Whether a normalised Latin word looks like Arabizi: letters and one of its digits. */
export function isArabizi(norm: string): boolean {
  return /[a-z]/.test(norm) && ARABIZI_DIGIT.test(norm);
}

/** Letter-by-letter consonant spellings of an Arabizi word; '2' gives both ء and ق. */
function transliterations(norm: string): string[] {
  let results = [''];
  let index = 0;
  while (index < norm.length) {
    const pair = norm.slice(index, index + 2);
    const digraph = DIGRAPHS.find(([latin]) => latin === pair);
    if (digraph) {
      results = results.map((result) => result + digraph[1]);
      index += 2;
      continue;
    }
    const char = norm[index] ?? '';
    if (char === '2') {
      // Two readings, capped so a word with many 2s stays small.
      results = results.length < 8 ? results.flatMap((r) => [r + 'ء', r + 'ق']) : results;
    } else {
      const letter = LETTERS[char];
      if (letter === undefined) return [];
      results = results.map((result) => result + letter);
    }
    index += 1;
  }
  return results;
}

/**
 * What an Arabizi word may be in Arabic (B10): the word map's entries (normalised Arabic) and,
 * for a word with Arabizi digits, its consonant skeletons to compare with `arabicSkeleton`.
 */
export function arabiziToArabicHints(norm: string): { words: string[]; skeletons: string[] } {
  const words = (ARABIZI_WORDS[norm] ?? []).map(normalizeArabic);
  const skeletons = isArabizi(norm)
    ? [...new Set(transliterations(norm).map(arabicSkeleton))].filter((s) => s.length >= 2)
    : [];
  return { words, skeletons };
}
