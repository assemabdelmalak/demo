import { describe, expect, it } from 'vitest';

import { arabiziToArabicHints, isArabizi } from './arabizi.js';
import {
  arabicKey,
  arabicSkeleton,
  latinKey,
  nameLetters,
  nameSpelling,
  normalizeArabic,
  normalizeChar,
  normalizeLatin,
  normalizeSearchText,
  originalEnd,
  tokenize,
} from './normalize.js';

// The normaliser's cases (P3-T05.a asks for at least 60): tashkeel, alef forms, the other
// Arabic folds, accents, Latin spelling keys, Arabizi digits and words, and the word splitter
// that keeps track of where each word sits for the highlight.

describe('normalizeArabic (B10)', () => {
  it.each([
    // Tashkeel and shadda.
    ['فتّوش', 'فتوش'],
    ['حمّص', 'حمص'],
    ['كَبَّة', 'كبه'],
    ['مُتَبَّل', 'متبل'],
    ['تبّولة', 'تبوله'],
    ['كِبَّةٌ', 'كبه'],
    ['مُحَمَّرَة', 'محمره'],
    // Tatweel.
    ['فـــتوش', 'فتوش'],
    ['حلـويات', 'حلويات'],
    // Alef forms.
    ['أرز', 'ارز'],
    ['إضافي', 'اضافي'],
    ['آيس كريم', 'ايس كريم'],
    ['ٱلخبز', 'الخبز'],
    // Alef maqsura, taa marbuta, hamza seats.
    ['حلوى', 'حلوي'],
    ['منقوشة', 'منقوشه'],
    ['مؤونة', 'موونه'],
    ['شوربة القرع', 'شوربه القرع'],
    ['جبنة', 'جبنه'],
    ['مائدة', 'مايده'],
    // Arabic-Indic and Persian digits.
    ['٤ قطع', '4 قطع'],
    ['۶', '6'],
    // Latin is left alone.
    ['Fattoush', 'Fattoush'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeArabic(input)).toBe(expected);
  });
});

describe('normalizeLatin (B10)', () => {
  it.each([
    ['Fattoush', 'fattoush'],
    ['Taboulé', 'taboule'],
    ['Crème brûlée', 'creme brulee'],
    ['Épicé', 'epice'],
    ['NAÏVE', 'naive'],
    ['Pâté', 'pate'],
    ['ﬁlet', 'filet'],
    ['Ça', 'ca'],
    ['Mañana', 'manana'],
    ['Kibbeh (4)', 'kibbeh (4)'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeLatin(input)).toBe(expected);
  });
});

describe('normalizeSearchText and normalizeChar', () => {
  it('folds both scripts in one text', () => {
    expect(normalizeSearchText('Fattoush فتّوش Taboulé')).toBe('fattoush فتوش taboule');
  });
  it('drops apostrophes and marks', () => {
    expect(normalizeChar("'")).toBe('');
    expect(normalizeChar('ّ')).toBe('');
    expect(normalizeChar('ـ')).toBe('');
    expect(normalizeChar('É')).toBe('e');
  });
});

describe('latinKey: one spelling for the many ways a dish is written', () => {
  it.each([
    ['fattoush', 'fatoush'],
    ['fattoush', 'fattouch'],
    ['fattoush', 'fattush'],
    ['kibbeh', 'kebbe'],
    ['kibbeh', 'kibbe'],
    ['hummus', 'houmous'],
    ['hummus', 'hommos'],
    ['hummus', '7ummus'],
    ['tabbouleh', 'tabouli'],
    ['tabbouleh', 'tabboule'],
    ['shawarma', 'chawarma'],
    ['zaatar', 'za3tar'],
    ['knefeh', 'kneffeh'],
    ['labneh', 'labne'],
    ['kafta', 'kaftah'],
    ['moutabal', 'mutabal'],
    ['kofta', 'kufta'],
  ])('%s and %s share a key', (a, b) => {
    expect(latinKey(a)).toBe(latinKey(b));
  });

  it.each([
    ['falafel', 'fattoush'],
    ['salad', 'salata'],
    ['tea', 'tahini'],
  ])('%s and %s do not', (a, b) => {
    expect(latinKey(a)).not.toBe(latinKey(b));
  });

  it('turns Arabizi digits into letters only inside a word', () => {
    expect(latinKey('la7me')).toBe(latinKey('lahme'));
    expect(latinKey('5ebez')).toBe(latinKey('khebez'));
    expect(latinKey('2024')).toBe('2024');
  });
});

describe('arabicKey and arabicSkeleton', () => {
  it.each([
    ['التبوله', 'تبوله'],
    ['بالثوم', 'ثوم'],
    ['بالقشطه', 'قشطه'],
    ['والخبز', 'خبز'],
    ['للبيع', 'بيع'],
    ['الو', 'الو'],
    ['حمص', 'حمص'],
  ])('arabicKey(%s) → %s', (input, expected) => {
    expect(arabicKey(input)).toBe(expected);
  });

  it.each([
    ['لحمه', 'لحم'],
    ['منقوشه', 'منقش'],
    ['عرايس', 'عرس'],
    ['زعتر', 'زعتر'],
    ['الفتوش', 'فتش'],
  ])('arabicSkeleton(%s) → %s', (input, expected) => {
    expect(arabicSkeleton(input)).toBe(expected);
  });
});

describe('arabiziToArabicHints (B10)', () => {
  it('knows the common words', () => {
    expect(arabiziToArabicHints('jebne').words).toContain('جبنه');
    expect(arabiziToArabicHints('la7me').words).toContain('لحمه');
    expect(arabiziToArabicHints('djej').words).toContain('دجاج');
    expect(arabiziToArabicHints('7arr').words).toContain('حار');
  });

  it.each([
    ['la7me', 'لحمه'],
    ['za3tar', 'زعتر'],
    ['3arayes', 'عرايس'],
    ['man2oushe', 'منقوشه'],
    ['5ebez', 'خبز'],
    ['ka3ke', 'كعكه'],
    ['ma7shi', 'محشي'],
    ['8ada', 'غدا'],
  ])('%s spells the consonants of %s', (latin, arabic) => {
    expect(arabiziToArabicHints(latin).skeletons).toContain(arabicSkeleton(arabic));
  });

  it('gives no letter spelling for a word with no Arabizi digit', () => {
    expect(isArabizi('fattoush')).toBe(false);
    expect(isArabizi('2024')).toBe(false);
    expect(arabiziToArabicHints('fattoush').skeletons).toEqual([]);
    expect(arabiziToArabicHints('fattoush').words).toEqual([]);
  });
});

describe('tokenize and originalEnd: words with their place in the text', () => {
  it('splits on spaces and punctuation, keeping offsets', () => {
    const words = tokenize('Fried kibbeh (4), crisp.');
    expect(words.map((word) => word.norm)).toEqual(['fried', 'kibbeh', '4', 'crisp']);
    expect(words.map((word) => [word.start, word.end])).toEqual([
      [0, 5],
      [6, 12],
      [14, 15],
      [18, 23],
    ]);
  });

  it('keeps tashkeel inside the Arabic word it belongs to', () => {
    const [word] = tokenize('فتّوش');
    expect(word?.norm).toBe('فتوش');
    expect([word?.start, word?.end]).toEqual([0, 5]);
  });

  it("keeps an apostrophe between letters (man'oushe) and drops a quote around a word", () => {
    expect(tokenize("man'oushe").map((word) => word.norm)).toEqual(['manoushe']);
    expect(tokenize("'tea'").map((word) => word.norm)).toEqual(['tea']);
  });

  it('maps a typed prefix back to the original characters, shadda included', () => {
    const [word] = tokenize('فتّوش');
    // "فت" is two letters, then the shadda: the highlight takes the shadda with the تّ.
    expect(word && originalEnd(word, 2)).toBe(3);
    const [latin] = tokenize('Taboulé');
    expect(latin && originalEnd(latin, 7)).toBe(7);
    expect(latin && originalEnd(latin, 3)).toBe(3);
  });

  it('treats a word of marks alone as no word', () => {
    expect(tokenize('َّ')).toEqual([]);
    expect(tokenize('   ')).toEqual([]);
  });
});

describe('whole names (ADR-078)', () => {
  it('compares letters and digits only', () => {
    expect(nameLetters(' Café-Crème (L) ')).toBe('cafecremel');
    expect(nameLetters('حُمّص بالطّحينة')).toBe(nameLetters('حمص بالطحينه'));
    expect(nameLetters('★ – ★')).toBe('');
  });

  it.each([
    ['Fattoush', 'Fatouch'],
    ['Kibbeh nayyeh', 'Kebbe Nayeh'],
    ['Hummus', 'Hommos'],
    ['7ummus', 'Hummus'],
    ['تبولة', 'التبّولة'],
  ])('hears %s in %s', (one, other) => {
    expect(nameSpelling(one)).toBe(nameSpelling(other));
  });

  it.each([
    ['Pepsi 250ml', 'Pepsi 350ml'],
    ['Cheese', 'Cheese and zaatar'],
    ['Kafta', 'Kibbeh'],
  ])('keeps %s apart from %s', (one, other) => {
    expect(nameSpelling(one)).not.toBe(nameSpelling(other));
  });
});
