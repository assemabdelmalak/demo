import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { LOCALES } from '../i18n.js';
import { type LocalizedText } from '../localized-text.js';
import { menuPart, menuTexts, type MenuTexts } from './menu-texts.js';
import { fillTexts, sameText, textToTranslate } from './texts.js';

const NO_MARKS = { meta: {}, field: 'name' } as const;

describe('texts that miss a language (ADR-079)', () => {
  it('asks only for what is empty, from the owner’s words', () => {
    const what = { kind: 'dish', max: 120 } as const;
    expect(
      textToTranslate(1, { ...what, text: { en: 'Fries', ar: ' ' } }, NO_MARKS, ['ar', 'en']),
    ).toMatchObject([{ place: 1, into: ['ar'], source: { en: 'Fries', ar: ' ' } }]);
    // From the Arabic the owner wrote, not from the English a machine made of it.
    expect(
      textToTranslate(
        1,
        { ...what, text: { en: 'Potato', ar: 'بطاطا' } },
        { meta: { name: { en: 'machine' } }, field: 'name' },
        ['fr'],
      ),
    ).toMatchObject([{ into: ['fr'], source: { ar: 'بطاطا' } }]);
    expect(
      textToTranslate(1, { ...what, text: { en: 'A', ar: 'ب' } }, NO_MARKS, ['ar', 'en']),
    ).toEqual([]);
    expect(textToTranslate(1, { ...what, text: {} }, NO_MARKS, ['ar'])).toEqual([]);
  });

  it('gives no two names of a list the same word', () => {
    expect(
      fillTexts(
        [{ en: 'Large' }, { en: 'Big' }, { en: 'Small', ar: 'صغير' }, { en: 'Mini' }],
        [{ ar: 'كبير' }, { ar: ' كبير' }, undefined, { ar: 'صغير' }],
      ),
    ).toEqual({
      texts: [
        { en: 'Large', ar: 'كبير' },
        { en: 'Big' },
        { en: 'Small', ar: 'صغير' },
        { en: 'Mini' },
      ],
      filled: ['ar'],
    });
  });

  it('never changes a word that is there, whatever was found', () => {
    const text = fc
      .record({ en: fc.string(), ar: fc.string(), fr: fc.string() }, { requiredKeys: [] })
      .map((value) => value as LocalizedText);
    fc.assert(
      fc.property(fc.array(fc.tuple(text, fc.option(text, { nil: undefined }))), (list) => {
        const before = list.map(([own]) => own);
        const { texts, filled } = fillTexts(
          before,
          list.map(([, found]) => found),
        );
        texts.forEach((after, index) => {
          for (const locale of LOCALES) {
            const own = before[index]?.[locale];
            if ((own ?? '').trim() !== '') expect(after[locale]).toBe(own);
            else if (after[locale] !== own) expect(filled).toContain(locale);
          }
        });
      }),
      { numRuns: 1_000 },
    );
  });

  it('compares texts language by language', () => {
    expect(sameText({ en: 'A', ar: 'ب' }, { ar: 'ب', en: 'A' })).toBe(true);
    expect(sameText({ en: 'A' }, { en: 'A', ar: 'ب' })).toBe(false);
  });
});

describe('menuTexts', () => {
  const item = {
    id: 'dish',
    name: { en: 'Fries' },
    description: { en: 'With salt' },
    translationMeta: {},
    allergensConfirmedAt: null as Date | null,
    variants: [{ id: 'size', name: { en: 'Large' } }],
    ingredients: [{ id: 'salt', name: { en: 'Salt' } }],
  };
  const menu = (more: Partial<typeof item> = {}): MenuTexts => ({
    categories: [{ id: 'cat', name: { en: 'Sides' }, translationMeta: {} }],
    items: [{ ...item, ...more }],
    groups: [
      {
        id: 'group',
        name: { en: 'Sauce', ar: 'صلصة' },
        translationMeta: {},
        options: [{ id: 'toum', name: { en: 'Toum' } }],
      },
    ],
  });
  const kinds = (from: MenuTexts, clearConfirmations = false) => {
    const { texts, confirmedDishes } = menuTexts(from, ['ar'], { clearConfirmations });
    return [texts.map(({ kind }) => kind), confirmedDishes];
  };

  it('finds every kind of text', () => {
    expect(kinds(menu())).toEqual([
      ['category', 'dish', 'size', 'description', 'ingredient', 'option'],
      0,
    ]);
  });

  it('leaves what a confirmation vouches for, unless the owner agreed', () => {
    const confirmed = menu({ allergensConfirmedAt: new Date() });
    expect(kinds(confirmed)).toEqual([['category', 'dish', 'size', 'option'], 1]);
    expect(kinds(confirmed, true)).toEqual([
      ['category', 'dish', 'size', 'description', 'ingredient', 'option'],
      0,
    ]);
    // Nothing of it waits when its words are complete.
    expect(
      kinds(
        menu({
          allergensConfirmedAt: new Date(),
          description: { en: 'With salt', ar: 'مع ملح' } as typeof item.description,
          ingredients: [],
        }),
      )[1],
    ).toBe(0);
  });
});

describe('menuPart', () => {
  const menu = {
    categories: [{ id: 'mezza' }, { id: 'grills' }],
    items: [
      { id: 'hummus', categoryId: 'mezza', modifierGroupIds: ['bread'] },
      { id: 'labneh', categoryId: 'mezza', modifierGroupIds: [] },
      { id: 'kafta', categoryId: 'grills', modifierGroupIds: ['sides'] },
    ],
    groups: [{ id: 'bread' }, { id: 'sides' }, { id: 'unused' }],
  };
  const ids = (part: ReturnType<typeof menuPart>) =>
    [part.categories, part.items, part.groups].map((list) => list.map(({ id }) => id));

  it('is the named dishes and categories, with the options they use', () => {
    expect(menuPart(menu, {})).toBe(menu);
    expect(ids(menuPart(menu, { itemIds: ['hummus'] }))).toEqual([[], ['hummus'], ['bread']]);
    expect(ids(menuPart(menu, { categoryIds: ['mezza'], itemIds: ['kafta'] }))).toEqual([
      ['mezza'],
      ['hummus', 'labneh', 'kafta'],
      ['bread', 'sides'],
    ]);
  });
});
