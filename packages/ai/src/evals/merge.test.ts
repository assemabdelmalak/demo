import { readdirSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  type Currency,
  draftDishes,
  draftDishIssues,
  editDraft,
  importQuestions,
  menuLookup,
  mergePages,
  uuidv7,
} from '@radd/shared';

import { toImportedPage } from '../import/imported-page.js';
import { dishesOf, sampleMenuSchema } from './sample-menu.js';
import { perfectAnswer } from './simulated-reader.js';

/**
 * Every sample menu read without a mistake and put together: what the owner would find in the
 * review (ADR-078). It shows that the merge loses, joins and invents nothing on ten whole menus.
 */

const folder = new URL('../../evals/import/menus/', import.meta.url);
const samples = readdirSync(folder).map((id) => ({
  id,
  menu: sampleMenuSchema.parse(
    JSON.parse(readFileSync(new URL(`${id}/menu.json`, folder), 'utf8')),
  ),
}));
const RATE = { lbpPerUsd: 89_500, step: 0, mode: 'nearest' } as const;

/** In thousands where the sample leaves the zeros out; in minor units, as the menu stores it. */
function rightMinor(amount: string, currency: Currency | null, thousands: boolean): number {
  const [whole = '', fraction = ''] = amount.split('.');
  if (currency === 'USD') return Number(whole + fraction.padEnd(2, '0'));
  return Number(whole) * (thousands ? 1_000 : 1);
}

describe('the sample menus as drafts (ADR-078)', () => {
  it.each(samples)('$id: every dish is there once, at its price', ({ id, menu }) => {
    const pages = menu.pages.map((page) => {
      const answer = perfectAnswer(page);
      const check = {
        dishes: dishesOf(page).map(({ names, prices }) => ({
          name: Object.values(names).join(' / '),
          prices: prices.map(({ text }) => text),
        })),
      };
      return { id: uuidv7(), attempt: 1, page: toImportedPage(answer, check) };
    });
    const right = menu.pages.flatMap(dishesOf);
    const currency =
      right.flatMap(({ prices }) => prices.flatMap((price) => price.currency ?? []))[0] ?? 'USD';
    const restaurant = { currency, defaultLocale: 'en' as const };
    let draft = mergePages(null, pages, {
      restaurant,
      pageOrder: pages.map((page) => page.id),
      onMenu: menuLookup([]),
    });
    const thousands = id === 'lbp-thousands';
    const questions = importQuestions(draft);
    expect(questions.thousands !== null).toBe(thousands);
    const answered = editDraft(
      draft,
      {
        kind: 'answers',
        ...(questions.currency ? { currency } : {}),
        ...(thousands ? { thousands: true } : {}),
      },
      { restaurant, rate: RATE, onMenu: menuLookup([]) },
    );
    if (!answered.ok) throw new Error('the answers were refused');
    draft = answered.draft;

    const dishes = draftDishes(draft);
    const seen = (names: Partial<Record<string, string>>, minors: (number | null)[]) =>
      `${names.ar ?? ''}|${names.en ?? ''}|${names.fr ?? ''}|${minors.join()}`;
    expect(
      dishes
        .map(({ name, prices }) =>
          seen(
            name,
            prices.map(({ minor }) => minor),
          ),
        )
        .sort(),
    ).toEqual(
      right
        .map(({ names, prices }) =>
          seen(
            names,
            prices.map((price) => rightMinor(price.amount, price.currency, thousands)),
          ),
        )
        .sort(),
    );
    // Handwriting is looked at dish by dish; nothing else of a perfect copy needs a person.
    const clear = dishes.filter(({ flags }) => flags.length === 0);
    const byHand = menu.pages.filter((page) => page.handwritten).flatMap(dishesOf).length;
    expect(clear).toHaveLength(dishes.length - byHand);
    // A name still to be translated has no code; everything else would be the merge's fault.
    const issues = clear.flatMap((dish) => draftDishIssues(dish, restaurant));
    expect(issues.filter(({ code }) => code !== undefined)).toEqual([]);
  });
});
