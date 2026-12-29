import { describe, expect, it } from 'vitest';

import { toImportedPage } from '../import/imported-page.js';
import { type MenuPageAnswer } from '../import/page-answer.js';
import { rightDish, rightPage, rightPrice } from './__fixtures__/right-page.js';
import { type RightPage } from './sample-menu.js';
import { addCounts, scorePage } from './score.js';
import { perfectAnswer } from './simulated-reader.js';

const page = rightPage([
  rightDish('Hummus', '4.50'),
  rightDish('Fattoush', '6.00', { names: { en: 'Fattoush', ar: 'فتّوش' } }),
  rightDish('Lemonade', [
    rightPrice('3.00', { label: 'Small' }),
    rightPrice('4.50', { label: 'Large' }),
  ]),
  rightDish('Burger', '9.00', { options: [{ name: 'Extra cheese', price: rightPrice('1.50') }] }),
  rightDish('Brownie', '5.00', {
    allergens: [{ allergen: 'tree_nuts', status: 'contains', words: 'contains walnuts' }],
  }),
]);

type Dishes = MenuPageAnswer['categories'][number]['dishes'];

/** What the first reader answered with one mistake, checked by a second one that saw the same. */
function readWith(change: (dishes: Dishes) => void, right: RightPage = page) {
  const answer = structuredClone(perfectAnswer(right));
  const dishes = answer.categories[0]?.dishes ?? [];
  change(dishes);
  const check = {
    dishes: dishes.map(({ names, prices }) => ({
      name: names.map(({ text }) => text).join(' / '),
      prices: prices.map(({ price_text }) => price_text),
    })),
  };
  return scorePage(right, toImportedPage(answer, check));
}

describe('scorePage (ADR-081)', () => {
  it('finds nothing wrong with a perfect copy', () => {
    const { counts, findings } = readWith(() => undefined);
    expect(findings).toEqual([]);
    expect(counts).toEqual({
      dishes: 5,
      found: 5,
      pricesRight: 5,
      silent: 0,
      flaggedForNothing: 0,
      inCategory: 5,
      names: 6,
      namesRight: 6,
      options: 1,
      optionsRight: 1,
      warnings: 1,
      warningsKept: 1,
      warningsInvented: 0,
    });
  });

  it('counts a wrong price that both readers agree on as one that nothing points at', () => {
    const { counts, findings } = readWith(([hummus]) => {
      hummus!.prices[0]!.price_text = '$4.80';
    });
    expect(counts).toMatchObject({ found: 5, pricesRight: 4, silent: 1 });
    expect(findings).toEqual([
      {
        kind: 'wrong_price',
        dish: 'Hummus',
        printed: '$4.50',
        read: '4.80 USD',
        flags: [],
        silent: true,
      },
    ]);
  });

  it('counts a wrong price with a flag as wrong, and not as one that slipped through', () => {
    const { counts, findings } = readWith(([hummus]) => {
      hummus!.prices[0]!.price_text = '$4800';
    });
    expect(counts).toMatchObject({ pricesRight: 4, silent: 0 });
    expect(findings[0]?.flags).toContain('price_too_high');
  });

  it.each([
    ['another currency', (d: Dishes) => (d[0]!.prices[0] = usd('4.50 LL', 'LBP'))],
    ['a size too few', (d: Dishes) => d[2]!.prices.pop()],
    [
      'sizes the wrong way round',
      (d: Dishes) => {
        d[2]!.prices.forEach(swapSize);
      },
    ],
    ['a price that is not there', (d: Dishes) => (d[0]!.prices = [])],
    ['a price nobody printed', (d: Dishes) => d[0]!.prices.push(usd('$7.00'))],
  ])('calls %s a wrong price', (_, change) => {
    expect(readWith(change).counts.pricesRight).toBe(4);
  });

  it('looks at the prices of extras too, which the second reader never sees', () => {
    const { counts, findings } = readWith((dishes) => {
      dishes[3]!.options[0]!.price_text = '$7.50';
    });
    expect(counts).toMatchObject({ pricesRight: 5, optionsRight: 0, silent: 1 });
    expect(findings[0]).toMatchObject({ kind: 'wrong_option', dish: 'Burger: Extra cheese' });
  });

  it('counts a dish once, however many of its prices are wrong', () => {
    const { counts, findings } = readWith((dishes) => {
      dishes[3]!.prices[0]!.price_text = '$9.90';
      dishes[3]!.options[0]!.price_text = '$7.50';
    });
    expect(findings).toHaveLength(2);
    expect(counts.silent).toBe(1);
  });

  it('names a dish that is missing, and says when the second reader pointed at it', () => {
    const answer = perfectAnswer(page);
    const check = { dishes: [{ name: 'Hummus', prices: ['$4.50'] }] };
    const dishes = answer.categories[0]!.dishes.slice(1);
    const read = toImportedPage({ ...answer, categories: [{ names: [], dishes }] }, check);
    const { counts, findings } = scorePage(page, read);
    expect(counts).toMatchObject({ dishes: 5, found: 4 });
    expect(findings).toContainEqual(
      expect.objectContaining({ kind: 'missing', dish: 'Hummus', flags: ['dish_missed'] }),
    );
  });

  it('counts an invented dish as a wrong price, and the same dish read twice as nothing wrong', () => {
    const { counts, findings } = readWith((dishes) => {
      dishes.push({ ...dishes[0]!, names: [{ lang: 'en', text: 'Grilled octopus' }] });
      dishes.push({ ...dishes[0]! });
    });
    expect(counts.silent).toBe(1);
    expect(findings).toEqual([
      expect.objectContaining({ kind: 'not_on_menu', dish: 'Grilled octopus', silent: true }),
      expect.objectContaining({ kind: 'not_on_menu', read: 'twice', silent: false }),
    ]);
  });

  it('counts a page that could not be read as all its dishes missing', () => {
    const { counts, findings } = scorePage(page, null);
    expect(counts).toMatchObject({ dishes: 5, found: 0, silent: 0 });
    expect(findings).toHaveLength(5);
  });

  it('counts right dishes that are flagged all the same', () => {
    const { counts } = readWith(([hummus]) => {
      hummus!.unsure = ['name'];
    });
    expect(counts).toMatchObject({ pricesRight: 5, flaggedForNothing: 1, silent: 0 });
  });

  it('names an allergen warning nobody printed, and one that got lost', () => {
    const { counts, findings } = readWith((dishes) => {
      dishes[4]!.allergens = [];
      dishes[0]!.allergens = [{ allergen: 'sesame', says: 'contains', words: 'tahini' }];
    });
    expect(counts).toMatchObject({ warnings: 1, warningsKept: 0, warningsInvented: 1 });
    expect(findings[0]).toMatchObject({ kind: 'invented_warning', read: 'sesame: tahini' });
  });

  it('takes prices without a currency as asked about, since the import asks once for the menu', () => {
    const bare = rightPage([rightDish('Hummus', [rightPrice('4.50', { text: '4.50' })])], {
      currency: 'USD',
    });
    const answer = { ...perfectAnswer(bare), currency: 'none' as const };
    answer.categories[0]!.dishes[0]!.prices[0]!.currency = 'none';
    const check = { dishes: [{ name: 'Hummus', prices: ['4.50'] }] };
    const { counts, findings } = scorePage(bare, toImportedPage(answer, check));
    expect(counts).toMatchObject({ pricesRight: 0, silent: 0 });
    expect(findings[0]).toMatchObject({ flags: [], silent: false });
  });

  it('leaves out the flag of a missing second reader when that is what is compared', () => {
    const answer = perfectAnswer(page);
    answer.categories[0]!.dishes[0]!.prices[0]!.price_text = '$4.80';
    const read = toImportedPage(answer, null);
    expect(scorePage(page, read).counts.silent).toBe(0);
    expect(scorePage(page, read, { ignoreFlags: ['not_double_checked'] }).counts).toMatchObject({
      silent: 1,
      flaggedForNothing: 0,
    });
  });

  it('counts a dish read under another heading as found, in the wrong place', () => {
    const answer = perfectAnswer(page);
    const [first] = answer.categories;
    const last = first!.dishes.pop()!;
    answer.categories.push({ names: [{ lang: 'en', text: 'Drinks' }], dishes: [last] });
    expect(scorePage(page, toImportedPage(answer, null)).counts).toMatchObject({
      found: 5,
      inCategory: 4,
      pricesRight: 5,
    });
  });

  it('adds up', () => {
    const one = readWith(() => undefined).counts;
    expect(addCounts([one, one, one])).toMatchObject({ dishes: 15, names: 18, silent: 0 });
  });
});

function usd(price_text: string, currency: 'USD' | 'LBP' = 'USD') {
  return { label: '', price_text, currency };
}
function swapSize(price: { label: string }) {
  price.label = price.label === 'Small' ? 'Large' : 'Small';
}
