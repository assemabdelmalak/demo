import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { type ImportDraftChange, importDraftChangeSchema } from '../dto/imports.js';
import { type Currency } from '../enums.js';
import { type Locale } from '../i18n.js';
import { uuidv7 } from '../ids.js';
import { lbpToUsd, toSecondary } from '../money/exchange.js';
import { dish, page, printed } from './__fixtures__/pages.js';
import { editDraft, stillMissed } from './draft-edit.js';
import {
  draftDishes,
  draftDishIssues,
  type ImportDraft,
  importQuestions,
  settleDraft,
} from './draft.js';
import { menuLookup, mergePages } from './merge.js';
import { type ImportedDish } from './page.js';

const RATE = { lbpPerUsd: 89_500, step: 5_000, mode: 'nearest' } as const;
const PAGE = uuidv7();
const NOTHING = menuLookup([]);
const USD = { currency: 'USD', defaultLocale: 'en' } as const;
const LBP = { currency: 'LBP', defaultLocale: 'en' } as const;

interface Restaurant {
  currency: Currency;
  defaultLocale: Locale;
}
const made = (dishes: ImportedDish[], restaurant: Restaurant = USD): ImportDraft =>
  mergePages(null, [{ id: PAGE, attempt: 1, page: page([['Mains', dishes]]) }], {
    restaurant,
    pageOrder: [PAGE],
    onMenu: NOTHING,
  });
const tried = (draft: ImportDraft, change: ImportDraftChange, restaurant: Restaurant = USD) =>
  editDraft(draft, importDraftChangeSchema.parse(change), {
    restaurant,
    rate: RATE,
    onMenu: NOTHING,
  });
function edited(draft: ImportDraft, change: ImportDraftChange, restaurant?: Restaurant) {
  const result = tried(draft, change, restaurant);
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.draft;
}
const answers = (
  draft: ImportDraft,
  given: Omit<Extract<ImportDraftChange, { kind: 'answers' }>, 'kind'>,
  restaurant?: Restaurant,
) => edited(draft, { kind: 'answers', ...given }, restaurant);
const minors = (draft: ImportDraft) =>
  draftDishes(draft).map(({ prices }) => prices.map(({ minor }) => minor));
const flags = (draft: ImportDraft) => draftDishes(draft).map((one) => one.flags);
const decisions = (draft: ImportDraft) => draftDishes(draft).map(({ decision }) => decision);
const idOf = (draft: ImportDraft, at = 0) => draftDishes(draft)[at]?.id ?? '';

describe('prices in the restaurant’s currency (ADR-078)', () => {
  it('takes what is printed, and asks nothing, when everything is clear', () => {
    const draft = made([dish('Hummus', '$4.50'), dish('Juice', 'S $3 / L $5')]);
    expect(minors(draft)).toEqual([[450], [300, 500]]);
    expect(importQuestions(draft)).toEqual({ currency: null, thousands: null, convert: null });
  });

  it('waits for the currency when none is printed', () => {
    const draft = made([
      dish('Hummus', '4.50', { options: [{ name: 'Extra', price: printed('1')[0]! }] }),
      dish('Labneh', '$4'),
    ]);
    expect(minors(draft)).toEqual([[null], [400]]);
    expect(importQuestions(draft).currency).toEqual({ prices: 2, answer: null });
    const answered = answers(draft, { currency: 'USD' });
    expect(minors(answered)).toEqual([[450], [400]]);
    expect(draftDishes(answered)[0]?.options[0]?.minor).toBe(100);
    // It stays, so that the answer can be changed or taken back.
    expect(importQuestions(answered).currency).toEqual({ prices: 2, answer: 'USD' });
    expect(answers(answered, { currency: null })).toEqual(draft);
  });

  it('asks once whether low prices are in thousands, and touches only those', () => {
    const draft = made(
      [
        dish('Hummus', '450 LL'),
        dish('Moutabal', printed('12,50', 'LBP')),
        dish('Mixed grill', '1.250 LL'),
        dish('Lobster', '2,400,000 LL'),
      ],
      LBP,
    );
    expect(importQuestions(draft).thousands).toEqual({ prices: 3, answer: null });
    // Until then nobody can accept 450 pounds by mistake.
    expect(minors(draft)).toEqual([[null], [null], [null], [2_400_000]]);

    const yes = answers(draft, { thousands: true }, LBP);
    expect(minors(yes)).toEqual([[450_000], [12_500], [1_250_000], [2_400_000]]);
    expect(flags(yes)[0]).toEqual([]);
    expect(importQuestions(yes).thousands).toEqual({ prices: 3, answer: true });

    const no = answers(yes, { thousands: false }, LBP);
    expect(minors(no)).toEqual([[450], [null], [1_250], [2_400_000]]);
    expect(flags(no)[0]).toContain('price_too_low');
    expect(flags(no)[1]).toContain('price_unclear');
  });

  it('converts at the restaurant’s rate only when the owner says so, either way', () => {
    const dollars = made([dish('Hummus', '$4.50')], LBP);
    expect(minors(dollars)).toEqual([[null]]);
    expect(importQuestions(dollars).convert).toEqual({ prices: 1, from: 'USD', answer: null });
    const pounds = answers(dollars, { convert: true }, LBP);
    expect(minors(pounds)).toEqual([[405_000]]);
    expect(pounds.rate).toEqual(RATE);
    expect(draftDishes(pounds)[0]?.printed[0]).toMatchObject({ text: '$4.50', minor: 450 });
    expect(minors(answers(pounds, { convert: false }, LBP))).toEqual([[null]]);

    const cents = answers(made([dish('Hummus', '450,000 LL')]), { convert: true });
    expect(minors(cents)).toEqual([[503]]);
  });

  it('converts a price in thousands only once both are answered', () => {
    const draft = made([dish('Hummus', '450')]);
    const currency = answers(draft, { currency: 'LBP' });
    const convert = answers(currency, { convert: true });
    expect(minors(convert)).toEqual([[null]]);
    expect(minors(answers(convert, { thousands: true }))).toEqual([[503]]);
  });

  it('takes the restaurant’s own currency where each price is printed in both', () => {
    const both = [...printed('S $5 / L $8'), ...printed('S 450,000 LL / L 700,000 LL')];
    expect(minors(made([dish('Pizza', both)]))).toEqual([[500, 800]]);
    expect(minors(made([dish('Pizza', both)], LBP))).toEqual([[450_000, 700_000]]);
    expect(importQuestions(made([dish('Pizza', both)])).convert).toBeNull();
    // One size in dollars and another in pounds is not the same price twice.
    const mixed = [...printed('S $5'), ...printed('L 700,000 LL')];
    expect(minors(made([dish('Pizza', mixed)]))).toEqual([[500, null]]);
  });

  it('is exact whatever is printed and answered', () => {
    fc.assert(
      fc.property(
        fc.record({
          cents: fc.integer({ min: 1, max: 99_999 }),
          pounds: fc.integer({ min: 1, max: 9_999 }),
          rate: fc.integer({ min: 1_000, max: 200_000 }),
          step: fc.constantFrom(0, 1_000, 5_000),
        }),
        ({ cents, pounds, rate, step }) => {
          const own = { lbpPerUsd: rate, step, mode: 'up' } as const;
          const dollars = `$${String(Math.trunc(cents / 100))}.${String(cents % 100).padStart(2, '0')}`;
          const all = { currency: null, thousands: true, convert: true };
          const inPounds = settleDraft(
            { ...made([dish('A', dollars)], LBP), answers: all, rate: own },
            LBP,
          );
          expect(minors(inPounds)).toEqual([[toSecondary(cents, rate, step, 'up')]]);
          const inDollars = settleDraft(
            { ...made([dish('A', `${String(pounds)} LL`)]), answers: all, rate: own },
            USD,
          );
          expect(minors(inDollars)).toEqual([[lbpToUsd(pounds * 1_000, rate)]]);
        },
      ),
      { numRuns: 1_000 },
    );
  });
});

describe('what the owner decides (ADR-078)', () => {
  const clear = () => made([dish('Hummus', '$4.50'), dish('Labneh', '$4')]);

  it('accepts the clear dishes of a page at once, and never one that has a flag', () => {
    const draft = made([
      dish('Hummus', '$4.50'),
      dish('Labneh', '$4', { flags: ['readers_disagree'], secondReading: ['$4.80'] }),
      dish('Taouk', '4.50'),
      dish('Kafta', ''),
    ]);
    const accepted = edited(draft, { kind: 'accept_page', pageId: PAGE });
    expect(decisions(accepted)).toEqual(['accepted', 'pending', 'pending', 'pending']);
  });

  it('takes a flagged dish only from someone who says that they looked', () => {
    const draft = made([dish('Hummus', '$4.50', { flags: ['handwritten'] })]);
    const accept = { kind: 'dish', dishId: idOf(draft), decision: 'accepted' } as const;
    expect(tried(draft, accept)).toMatchObject({ ok: false, issues: [{ code: 'not_checked' }] });
    expect(decisions(edited(draft, { ...accept, checked: true }))).toEqual(['accepted']);
  });

  it('accepts no dish without a known price or a name in the menu’s language', () => {
    const draft = made([dish({ ar: 'حمص' }, '4.50')]);
    const accept = {
      kind: 'dish',
      dishId: idOf(draft),
      decision: 'accepted',
      checked: true,
    } as const;
    expect(tried(draft, accept)).toMatchObject({
      ok: false,
      issues: [{ path: ['name', 'en'] }, { path: ['prices', '0', 'minor'], code: 'price_unknown' }],
    });
    const fixed = edited(draft, {
      ...accept,
      set: { name: { ar: 'حمص', en: 'Hummus' }, prices: [{ label: null, minor: 450 }] },
    });
    expect(draftDishes(fixed)[0]).toMatchObject({ decision: 'accepted', edited: true });
  });

  it('drops the flags on a price that the owner typed, and keeps the others', () => {
    const draft = made([
      dish('Hummus', '$4.50', {
        flags: ['readers_disagree', 'unsure', 'handwritten'],
        unsure: ['price'],
        secondReading: ['$4.80'],
      }),
    ]);
    const typed = edited(draft, {
      kind: 'dish',
      dishId: idOf(draft),
      set: { prices: [{ label: null, minor: 480 }] },
    });
    expect(draftDishes(typed)[0]).toMatchObject({
      prices: [{ minor: 480, printedIndex: null }],
      flags: ['handwritten'],
      unsure: [],
      // What was printed stays to compare with.
      printed: [{ text: '$4.50' }],
      decision: 'pending',
    });
  });

  it('asks again about an accepted dish whose price an answer changed, not about the others', () => {
    let draft = made([dish('Hummus', '450,000 LL'), dish('Labneh', '$4')]);
    draft = answers(draft, { convert: true });
    draft = edited(draft, { kind: 'accept_page', pageId: PAGE });
    expect(decisions(draft)).toEqual(['accepted', 'accepted']);
    expect(decisions(answers(draft, { convert: false }))).toEqual(['pending', 'accepted']);
    // A price the owner typed does not follow any answer.
    const typed = edited(draft, {
      kind: 'dish',
      dishId: idOf(draft),
      set: { prices: [{ label: null, minor: 500 }] },
    });
    const after = answers(typed, { convert: false });
    expect(minors(after)).toEqual([[500], [400]]);
    expect(decisions(after)).toEqual(['accepted', 'accepted']);
  });

  it('asks again when an answer changes an accepted price to another known one', () => {
    let draft = made([dish('Hummus', '450 LL'), dish('Fish', '2,400,000 LL')], LBP);
    draft = answers(draft, { thousands: true }, LBP);
    draft = edited(
      draft,
      { kind: 'dish', dishId: idOf(draft), decision: 'accepted', checked: true },
      LBP,
    );
    const no = answers(draft, { thousands: false }, LBP);
    expect(minors(no)).toEqual([[450], [2_400_000]]);
    expect(decisions(no)).toEqual(['pending', 'pending']);
  });

  it('forgets typed prices, and a yes to converting, when the restaurant changes its currency', () => {
    let draft = answers(clear(), { convert: true });
    draft = edited(draft, {
      kind: 'dish',
      dishId: idOf(draft),
      set: {
        prices: [{ label: null, minor: 500 }],
        options: [{ name: { en: 'Extra' }, minor: 100 }],
      },
      decision: 'accepted',
    });
    const moved = settleDraft(draft, LBP);
    expect(moved).toMatchObject({ currency: 'LBP', answers: { convert: null }, rate: null });
    expect(draftDishes(moved)[0]).toMatchObject({
      prices: [{ minor: null }],
      options: [{ minor: null }],
      decision: 'pending',
    });
    // And it does not turn into nothing to pay later.
    expect(draftDishes(settleDraft(moved, LBP))[0]?.options).toMatchObject([{ minor: null }]);
  });

  it('stops flagging a shared name once one of the two is left out or renamed', () => {
    const draft = made([dish('Cola', '$1'), dish('Cola', '$2')]);
    expect(flags(draft)).toEqual([['same_name'], ['same_name']]);
    const first = { kind: 'dish', dishId: idOf(draft) } as const;
    expect(flags(edited(draft, { ...first, decision: 'left_out' }))).toEqual([[], []]);
    expect(flags(edited(draft, { ...first, set: { name: { en: 'Small cola' } } }))).toEqual([
      [],
      [],
    ]);
  });

  it('moves a dish, renames a category and adds a missed dish', () => {
    let draft = mergePages(
      null,
      [
        {
          id: PAGE,
          attempt: 1,
          page: page([
            ['Mains', [dish('Hummus', '$4.50')]],
            ['Drinks', [dish('Ayran', '$2')]],
          ]),
        },
      ],
      { restaurant: USD, pageOrder: [PAGE], onMenu: NOTHING },
    );
    const [mains = '', drinks = ''] = draft.categories.map(({ id }) => id);
    draft = edited(draft, { kind: 'dish', dishId: idOf(draft), set: { categoryId: drinks } });
    draft = edited(draft, { kind: 'category', categoryId: mains, name: { en: 'Grills' } });
    const missed = [
      { name: 'Taouk / طاووق', price: '$12' },
      { name: 'Kafta', price: '$11' },
    ];
    draft = edited(draft, {
      kind: 'add_dish',
      pageId: PAGE,
      categoryId: mains,
      name: { en: 'Taouk' },
      prices: [{ label: null, minor: 1_200 }],
    });
    expect(draft.categories.map(({ name, dishes }) => [name, dishes.map((d) => d.name)])).toEqual([
      [{ en: 'Grills' }, [{ en: 'Taouk' }]],
      [{ en: 'Drinks' }, [{ en: 'Ayran' }, { en: 'Hummus' }]],
    ]);
    expect(stillMissed(draft, PAGE, missed)).toEqual([missed[1]]);
  });

  it('says what is not there', () => {
    const draft = clear();
    const gone = uuidv7();
    expect(tried(draft, { kind: 'dish', dishId: gone, decision: 'accepted' })).toEqual({
      ok: false,
      missing: 'dish',
    });
    expect(tried(draft, { kind: 'accept_page', pageId: gone })).toEqual({
      ok: false,
      missing: 'page',
    });
    const move = { kind: 'dish', dishId: idOf(draft), set: { categoryId: gone } } as const;
    expect(tried(draft, move)).toEqual({ ok: false, missing: 'category' });
  });

  it('holds a dish to the menu’s own rules', () => {
    const context = { currency: 'USD', defaultLocale: 'en' } as const;
    const issues = (one: ImportedDish) =>
      draftDishIssues(draftDishes(made([one]))[0]!, context).map(({ path, code }) => [
        path.join('.'),
        code,
      ]);
    expect(issues(dish('Hummus', '$4.50'))).toEqual([]);
    expect(issues(dish('Water', '$0'))).toEqual([['prices', 'price_required']]);
    expect(issues(dish('Water', '$0', { tags: ['free'] }))).toEqual([]);
    expect(issues(dish('Hummus', ''))).toEqual([['prices', 'price_required']]);
    // Two prices and nothing that says what each is for.
    expect(issues(dish('Hummus', '$4 / $6'))).toEqual([
      ['prices.0.name.en', undefined],
      ['prices.1.name.en', undefined],
    ]);
    // One price that is for a kilo is the dish's price.
    expect(issues(dish('Kafta', '$20/kg'))).toEqual([]);
  });
});
