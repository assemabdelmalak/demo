import { describe, expect, it } from 'vitest';

import {
  buildSearchIndex,
  highlightParts,
  type SearchEntry,
  searchMenu,
  trigramSimilarity,
  trigrams,
} from './search.js';

// Shaped like the seed (SEED_DATA, Beit Tayta): dish names in English and Arabic, the
// category's name in both, and a description on a few.
const CATEGORIES: Record<string, { en: string; ar: string }> = {
  cold: { en: 'Cold mezze', ar: 'مازة باردة' },
  hot: { en: 'Hot mezze', ar: 'مازة سخنة' },
  salads: { en: 'Salads', ar: 'سلطات' },
  grills: { en: 'Grills', ar: 'مشاوي' },
  manakish: { en: 'Manakish', ar: 'مناقيش' },
  drinks: { en: 'Drinks', ar: 'مشروبات' },
};

const DISHES: { id: string; category: string; en: string; ar: string; description?: string }[] = [
  {
    id: 'hummus',
    category: 'cold',
    en: 'Hummus',
    ar: 'حمّص',
    description: 'Chickpeas, tahini, lemon',
  },
  { id: 'moutabal', category: 'cold', en: 'Moutabal', ar: 'متبّل' },
  { id: 'labneh', category: 'cold', en: 'Labneh with garlic', ar: 'لبنة بالثوم' },
  { id: 'vine-leaves', category: 'cold', en: 'Vine leaves', ar: 'ورق عنب' },
  { id: 'batata', category: 'hot', en: 'Batata harra', ar: 'بطاطا حرّة' },
  { id: 'kibbeh', category: 'hot', en: 'Fried kibbeh (4)', ar: 'كبّة مقلية' },
  { id: 'fatteh', category: 'hot', en: 'Fatteh hummus', ar: 'فتّة حمّص' },
  { id: 'fattoush', category: 'salads', en: 'Fattoush', ar: 'فتّوش' },
  { id: 'tabbouleh', category: 'salads', en: 'Tabbouleh', ar: 'تبّولة' },
  { id: 'taouk', category: 'grills', en: 'Shish taouk plate', ar: 'صحن شيش طاووق' },
  { id: 'kafta', category: 'grills', en: 'Kafta plate', ar: 'صحن كفتة' },
  { id: 'fish', category: 'grills', en: 'Spicy fish', ar: 'سمكة حرّة' },
  { id: 'zaatar', category: 'manakish', en: 'Zaatar manoushe', ar: 'منقوشة زعتر' },
  { id: 'cheese', category: 'manakish', en: 'Cheese manoushe', ar: 'منقوشة جبنة' },
  { id: 'lahm', category: 'manakish', en: 'Lahm bi ajeen', ar: 'لحم بعجين' },
  { id: 'lemonade', category: 'drinks', en: 'Lemonade with mint', ar: 'ليموناضة بالنعنع' },
  { id: 'coffee', category: 'drinks', en: 'Lebanese coffee', ar: 'قهوة لبنانية' },
];

const entries: SearchEntry[] = DISHES.map((dish) => {
  const category = CATEGORIES[dish.category] ?? { en: '', ar: '' };
  return {
    id: dish.id,
    fields: [
      { key: 'name:en', kind: 'name', text: dish.en },
      { key: 'name:ar', kind: 'name', text: dish.ar },
      ...(dish.description
        ? [{ key: 'description:en', kind: 'description' as const, text: dish.description }]
        : []),
      { key: 'category:en', kind: 'category', text: category.en },
      { key: 'category:ar', kind: 'category', text: category.ar },
    ],
  };
});

const index = buildSearchIndex(entries);
const ids = (query: string) => searchMenu(index, query).map((match) => match.id);
const first = (query: string) => ids(query)[0];

describe('searchMenu: the acceptance words (P3-T05.a)', () => {
  it.each(['fatoush', 'فتوش', 'fattouch', 'fattoush', 'Fattoush', 'فتّوش', 'salata'])(
    '"%s" finds Fattoush',
    (query) => {
      expect(ids(query)).toContain('fattoush');
    },
  );

  it.each(['fatoush', 'فتوش', 'fattouch'])('"%s" puts Fattoush first', (query) => {
    expect(first(query)).toBe('fattoush');
  });

  it('"salata" finds the salads by their category, and nothing else', () => {
    expect(ids('salata').sort()).toEqual(['fattoush', 'tabbouleh']);
  });
});

describe('searchMenu: spellings, scripts and Arabizi', () => {
  it.each([
    ['houmous', 'hummus'],
    ['hommos', 'hummus'],
    ['7ummus', 'hummus'],
    ['حمص', 'hummus'],
    ['kebbe', 'kibbeh'],
    ['كبة', 'kibbeh'],
    ['tabouli', 'tabbouleh'],
    ['التبولة', 'tabbouleh'],
    ['za3tar', 'zaatar'],
    ['زعتر', 'zaatar'],
    ['jebne', 'cheese'],
    ['جبنة', 'cheese'],
    ['la7me', 'lahm'],
    ['tawook', 'taouk'],
    ['kofta', 'kafta'],
    ['ثوم', 'labneh'],
    ['نعنع', 'lemonade'],
    ['قهوه', 'coffee'],
    ['ahwe', 'coffee'],
  ])('"%s" finds %s first', (query, id) => {
    expect(first(query)).toBe(id);
  });

  it('finds Arabic dishes from Arabizi, names before the rest of their category', () => {
    const found = ids('man2oushe');
    expect(found.slice(0, 2).sort()).toEqual(['cheese', 'zaatar']);
    // Lahm bi ajeen is in the Manakish category (مناقيش), so it comes after.
    expect(found[2]).toBe('lahm');
  });

  it('forgives a misspelling', () => {
    expect(first('tabboulah')).toBe('tabbouleh');
    expect(first('muotabal')).toBe('moutabal');
  });
});

describe('searchMenu: words being typed, several words, ranking', () => {
  it('matches the start of a word while it is typed', () => {
    expect(ids('fat').slice(0, 2).sort()).toEqual(['fatteh', 'fattoush']);
    expect(ids('فت').sort()).toEqual(['fatteh', 'fattoush']);
  });

  it('needs every word of the query', () => {
    expect(ids('hummus')).toEqual(['hummus', 'fatteh']);
    expect(ids('fatteh hummus')).toEqual(['fatteh']);
    expect(ids('hummus pizza')).toEqual([]);
  });

  it('ranks a match in the name above one in the category or description', () => {
    // "Spicy fish" has the word in its name; Batata harra's "حرّة" is spicy too.
    expect(ids('spicy')).toEqual(['fish', 'batata']);
    // "Chickpeas" is only in Hummus's description.
    expect(ids('chickpeas')).toEqual(['hummus']);
  });

  it('drops words like "with" when the query has others', () => {
    expect(ids('labneh with garlic')).toEqual(['labneh']);
    expect(ids('with')).toEqual(['labneh', 'lemonade']);
  });

  it('finds nothing for an empty query or one of marks and spaces', () => {
    expect(searchMenu(index, '')).toEqual([]);
    expect(searchMenu(index, '   ')).toEqual([]);
    expect(searchMenu(index, 'ّ')).toEqual([]);
  });

  it('keeps menu order between equal scores', () => {
    expect(ids('plate')).toEqual(['taouk', 'kafta']);
  });
});

describe('searchMenu: what to highlight', () => {
  it('marks the whole word in either script', () => {
    const [match] = searchMenu(index, 'fatoush');
    expect(match?.ranges['name:en']).toEqual([[0, 8]]);
    expect(match?.ranges['name:ar']).toEqual([[0, 5]]);
  });

  it('marks only the typed start of a word, with its shadda', () => {
    const fattoush = searchMenu(index, 'فت').find((match) => match.id === 'fattoush');
    expect(fattoush?.ranges['name:ar']).toEqual([[0, 3]]);
    const fatteh = searchMenu(index, 'Fat').find((match) => match.id === 'fatteh');
    expect(fatteh?.ranges['name:en']).toEqual([[0, 3]]);
  });

  it('marks the word after the Arabic article', () => {
    const [match] = searchMenu(index, 'ثوم');
    expect(match?.ranges['name:ar']).toEqual([[5, 11]]);
  });

  it('marks every query word', () => {
    const [match] = searchMenu(index, 'garlic labneh');
    expect(match?.ranges['name:en']).toEqual([
      [0, 6],
      [12, 18],
    ]);
  });
});

describe('highlightParts', () => {
  it('cuts a text into plain and marked parts', () => {
    expect(
      highlightParts('Labneh with garlic', [
        [12, 18],
        [0, 6],
      ]),
    ).toEqual([
      { text: 'Labneh', match: true },
      { text: ' with ', match: false },
      { text: 'garlic', match: true },
    ]);
  });

  it('merges overlapping ranges and ignores ranges past the end', () => {
    expect(
      highlightParts('Fattoush', [
        [0, 3],
        [0, 8],
        [20, 30],
      ]),
    ).toEqual([{ text: 'Fattoush', match: true }]);
  });

  it('gives the whole text as one plain part without ranges', () => {
    expect(highlightParts('Hummus', undefined)).toEqual([{ text: 'Hummus', match: false }]);
    expect(highlightParts('Hummus', [])).toEqual([{ text: 'Hummus', match: false }]);
  });
});

describe('trigrams', () => {
  it('pads like pg_trgm and scores shared trigrams', () => {
    expect([...trigrams('ab')]).toEqual(['  a', ' ab', 'ab ']);
    expect(trigramSimilarity(trigrams('fatush'), trigrams('fatush'))).toBe(1);
    expect(trigramSimilarity(trigrams('fatush'), trigrams('kibi'))).toBe(0);
    expect(trigramSimilarity(new Set(), trigrams('kibi'))).toBe(0);
  });
});
