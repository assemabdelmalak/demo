import { describe, expect, it } from 'vitest';

import { type ImportDraftChange } from '../dto/imports.js';
import { type Locale } from '../i18n.js';
import { uuidv7 } from '../ids.js';
import { type LocalizedText } from '../localized-text.js';
import { type TranslatedText } from '../translation/texts.js';
import { dish, page, printed } from './__fixtures__/pages.js';
import { editDraft } from './draft-edit.js';
import { type DraftTextPlace, draftTexts, withTranslations } from './draft-translate.js';
import { draftDishes, draftDishIssues, type ImportDraft, importDraftSchema } from './draft.js';
import { menuLookup, mergePages } from './merge.js';
import { type ImportedDish } from './page.js';

const [FIRST, SECOND] = [uuidv7(), uuidv7()];
const RESTAURANT = { currency: 'USD', defaultLocale: 'en' } as const;
const CONTEXT = {
  restaurant: RESTAURANT,
  pageOrder: [FIRST, SECOND],
  onMenu: menuLookup([]),
};
const BOTH: Locale[] = ['ar', 'en'];

const made = (dishes: ImportedDish[], heading: LocalizedText = { en: 'Mezza' }) =>
  mergePages(null, [{ id: FIRST, attempt: 1, page: page([[heading, dishes]]) }], CONTEXT);
const more = (
  draft: ImportDraft,
  dishes: ImportedDish[],
  heading: LocalizedText = { en: 'Mezza' },
) => mergePages(draft, [{ id: SECOND, attempt: 1, page: page([[heading, dishes]]) }], CONTEXT);

/** Translates with these words, found by any word of the original. */
function translated(
  draft: ImportDraft,
  words: Record<string, LocalizedText>,
  asked = false,
): ImportDraft {
  const found = draftTexts(draft, BOTH, { asked }).flatMap(
    (entry): TranslatedText<DraftTextPlace>[] => {
      const word = Object.values(entry.source).flatMap((text) => words[text] ?? [])[0];
      return word ? [{ entry, found: word }] : [];
    },
  );
  return withTranslations(draft, found);
}
const edited = (draft: ImportDraft, change: ImportDraftChange) => {
  const result = editDraft(draft, change, {
    restaurant: RESTAURANT,
    rate: { lbpPerUsd: 89_500, step: 5_000, mode: 'nearest' },
    onMenu: CONTEXT.onMenu,
  });
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.draft;
};
const first = (draft: ImportDraft) => {
  const [one] = draftDishes(draft);
  if (!one) throw new Error('no dish');
  return one;
};

const WORDS: Record<string, LocalizedText> = {
  Mezza: { ar: 'مازة' },
  Fries: { ar: 'بطاطا مقلية' },
  'With salt': { ar: 'مع ملح' },
  Small: { ar: 'صغير' },
  Large: { ar: 'كبير' },
  Toum: { ar: 'توم' },
  Salt: { ar: 'ملح' },
  حمص: { en: 'Hummus' },
};

describe('translating a draft (P6-T04.a, ADR-079)', () => {
  it('fills every text that misses a language, and marks what it filled', () => {
    const draft = translated(
      made([
        dish('Fries', 'Small $3 / Large $5', {
          descriptions: { en: 'With salt' },
          options: [{ name: 'Toum', price: printed('$1')[0]! }],
          ingredients: ['Salt'],
        }),
        dish({ en: 'Labneh', ar: 'لبنة' }, '$4'),
      ]),
      WORDS,
    );
    expect(draft.categories[0]).toMatchObject({
      name: { en: 'Mezza', ar: 'مازة' },
      translationMeta: { name: { ar: 'machine' } },
    });
    const [fries, labneh] = draftDishes(draft);
    expect(fries).toMatchObject({
      name: { en: 'Fries', ar: 'بطاطا مقلية' },
      description: { en: 'With salt', ar: 'مع ملح' },
      prices: [
        { label: { en: 'Small', ar: 'صغير' }, minor: 300 },
        { label: { en: 'Large', ar: 'كبير' }, minor: 500 },
      ],
      options: [{ name: { en: 'Toum', ar: 'توم' } }],
      ingredients: [{ en: 'Salt', ar: 'ملح' }],
      translationMeta: {
        name: { ar: 'machine' },
        description: { ar: 'machine' },
        variants: { ar: 'machine' },
        options: { ar: 'machine' },
        ingredients: { ar: 'machine' },
      },
      edited: false,
      decision: 'pending',
    });
    expect(labneh?.translationMeta).toEqual({});
    expect(draftTexts(draft, BOTH, { asked: true })).toEqual([]);
    // What the draft's own rules do later loses none of it.
    expect(edited(draft, { kind: 'answers', thousands: null })).toEqual(draft);
    expect(importDraftSchema.parse(JSON.parse(JSON.stringify(draft)))).toEqual(draft);
  });

  it('lets a dish printed in the other language be accepted', () => {
    const draft = made([dish({ ar: 'حمص' }, '$4')], { ar: 'مازة' });
    expect(draftDishIssues(first(draft), RESTAURANT)).toHaveLength(1);
    const now = translated(draft, WORDS);
    expect(first(now)).toMatchObject({ name: { ar: 'حمص', en: 'Hummus' }, flags: [] });
    expect(draftDishIssues(first(now), RESTAURANT)).toEqual([]);
  });

  it('leaves alone what the owner touched, until they ask', () => {
    const draft = made([dish('Fries', '$3'), dish('Toum', '$1'), dish('Salt', '$1')]);
    const [fries, toum, salt] = draftDishes(draft).map(({ id }) => id);
    let mine = edited(draft, { kind: 'dish', dishId: fries!, set: { spicy: true } });
    mine = edited(mine, { kind: 'dish', dishId: toum!, decision: 'accepted' });
    mine = edited(mine, { kind: 'dish', dishId: salt!, decision: 'left_out' });
    const names = (of: ImportDraft) => draftDishes(of).map(({ name }) => name.ar);
    expect(names(translated(mine, WORDS))).toEqual([undefined, undefined, undefined]);
    const asked = translated(mine, WORDS, true);
    expect(names(asked)).toEqual(['بطاطا مقلية', 'توم', undefined]);
    // An accepted dish stays accepted: neither its price nor its own words changed.
    expect(draftDishes(edited(asked, { kind: 'answers', thousands: null }))[1]?.decision).toBe(
      'accepted',
    );
  });

  it('writes nothing where the text changed since it was read', () => {
    const draft = made([dish('Fries', '$3')]);
    const found = draftTexts(draft, BOTH, { asked: false }).map((entry) => ({
      entry,
      found: { ar: 'ترجمة' },
    }));
    const changed = edited(draft, {
      kind: 'dish',
      dishId: first(draft).id,
      set: { name: { en: 'Wedges' } },
    });
    expect(first(withTranslations(changed, found)).name).toEqual({ en: 'Wedges' });
    const typed = edited(draft, {
      kind: 'dish',
      dishId: first(draft).id,
      set: { name: { en: 'Fries', ar: 'فرايز' } },
    });
    expect(first(withTranslations(typed, found))).toMatchObject({
      name: { en: 'Fries', ar: 'فرايز' },
      translationMeta: {},
    });
  });

  it('makes a language the owner’s once they change it', () => {
    const draft = translated(
      made([dish('Fries', 'Small $3 / Large $5', { descriptions: { en: 'With salt' } })]),
      WORDS,
    );
    const set = { name: { en: 'Fries', ar: 'فرايز' }, description: { en: 'Salted', ar: 'مع ملح' } };
    const now = edited(draft, { kind: 'dish', dishId: first(draft).id, set });
    expect(first(now).translationMeta).toEqual({
      description: { ar: 'machine' },
      variants: { ar: 'machine' },
    });
    const category = draft.categories[0]!;
    const named = edited(draft, {
      kind: 'category',
      categoryId: category.id,
      name: { en: 'Mezza', ar: 'مقبلات' },
    });
    expect(named.categories[0]?.translationMeta).toEqual({});
  });

  describe('a page read after the translation', () => {
    const before = translated(
      made([dish('Fries', '$3', { descriptions: { en: 'With salt' } })]),
      WORDS,
    );

    it('still knows a dish that both pages print, and prefers the printed words', () => {
      const draft = more(before, [
        dish({ en: 'Fries', ar: 'بطاطا' }, '$3', { descriptions: { ar: 'مملّحة' } }),
      ]);
      expect(draftDishes(draft)).toHaveLength(1);
      expect(first(draft)).toMatchObject({
        name: { en: 'Fries', ar: 'بطاطا' },
        description: { en: 'With salt', ar: 'مملّحة' },
        translationMeta: {},
        alsoOn: [SECOND],
      });
      const same = more(before, [dish('Fries', '$3')]);
      expect(first(same)).toMatchObject({
        name: { ar: 'بطاطا مقلية' },
        translationMeta: { name: { ar: 'machine' }, description: { ar: 'machine' } },
      });
    });

    it('takes a printed heading in place of the translated one', () => {
      const draft = more(before, [dish('Salt', '$1')], { en: 'MEZZA', ar: 'مازة ساخنة' });
      expect(draft.categories).toHaveLength(1);
      expect(draft.categories[0]).toMatchObject({
        name: { en: 'Mezza', ar: 'مازة ساخنة' },
        translationMeta: {},
      });
    });

    it('does not take two translated names that came out alike for a double', () => {
      const alike = translated(made([dish('Fries', '$3'), dish('Potato', '$4')]), {
        Fries: { ar: 'بطاطا' },
        Potato: { ar: 'بطاطا' },
      });
      expect(draftDishes(edited(alike, { kind: 'answers', thousands: null }))).toMatchObject([
        { name: { ar: 'بطاطا' }, flags: [] },
        { name: { ar: 'بطاطا' }, flags: [] },
      ]);
    });

    it('knows extras again after they were translated', () => {
      const withToum = () =>
        dish('Fries', '$3', { options: [{ name: 'Toum', price: printed('$1')[0]! }] });
      const draft = more(translated(made([withToum()]), WORDS), [withToum()]);
      expect(draftDishes(draft)).toHaveLength(1);
      const other = dish('Fries', '$3', {
        options: [{ name: 'Toum', price: printed('$2')[0]! }],
      });
      expect(draftDishes(more(translated(made([withToum()]), WORDS), [other]))).toHaveLength(2);
    });
  });
});
