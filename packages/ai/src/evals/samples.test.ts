import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { csvParts, decodeCsv, parseMenuPrice } from '@radd/shared';

import { toImportedPage } from '../import/imported-page.js';
import { dishesOf, type RightPrice, sampleMenuSchema } from './sample-menu.js';
import { scorePage } from './score.js';
import { perfectAnswer } from './simulated-reader.js';

const folder = new URL('../../evals/import/menus/', import.meta.url);
const samples = readdirSync(folder).map((id) => ({
  id,
  menu: sampleMenuSchema.parse(
    JSON.parse(readFileSync(new URL(`${id}/menu.json`, folder), 'utf8')),
  ),
}));
const priceOf = ({ text, amount, currency }: RightPrice) => ({ text, amount, currency });

describe('the sample menus (ADR-081)', () => {
  it('are ten, clean and difficult, with enough dishes for a share of 1% to mean something', () => {
    expect(samples).toHaveLength(10);
    const dishes = (group: string) =>
      samples
        .filter(({ menu }) => menu.difficulty === group)
        .reduce((sum, { menu }) => sum + menu.pages.flatMap(dishesOf).length, 0);
    expect(dishes('difficult')).toBeGreaterThanOrEqual(100);
    expect(dishes('clean')).toBeGreaterThanOrEqual(200);
  });

  it.each(samples)('$id: names its folder and has every page it speaks of', ({ id, menu }) => {
    expect(menu.id).toBe(id);
    const files = readdirSync(new URL(`${id}/`, folder)).filter((file) => file !== 'menu.json');
    expect([...new Set(menu.pages.map(({ file }) => file))].sort()).toEqual(files.sort());
  });

  it('were drawn from the right answers they have now (scripts/draw-eval-menus.mjs)', () => {
    const drawn: unknown = JSON.parse(
      readFileSync(new URL('../../evals/import/drawn.json', import.meta.url), 'utf8'),
    );
    const now = samples.flatMap(({ id }) => {
      const file = readFileSync(new URL(`${id}/menu.json`, folder), 'utf8');
      const { pages } = JSON.parse(file) as { pages: { file: string }[] };
      if (pages.some((page) => page.file.endsWith('.csv'))) return [];
      return [[id, createHash('sha256').update(JSON.stringify(pages)).digest('hex')]];
    });
    expect(drawn).toEqual(Object.fromEntries(now));
  });

  it.each(samples)('$id: its right answers and its printed prices agree', ({ menu }) => {
    const prices = menu.pages
      .flatMap(dishesOf)
      .flatMap((dish) => [...dish.prices, ...dish.options.flatMap(({ price }) => price ?? [])]);
    for (const price of prices) {
      const read = parseMenuPrice(price.text);
      if (!read.ok) throw new Error(`${price.text} cannot be read`);
      const [only, ...more] = read.prices;
      expect(more).toEqual([]);
      expect(priceOf(price)).toEqual({
        text: price.text,
        amount: only?.amount,
        // A mark beside the price wins; without one the page's own counts.
        currency: only?.currency ?? price.currency,
      });
    }
  });

  it('has a CSV file that holds exactly its right answers', () => {
    const { menu } = samples.find(({ id }) => id === 'csv-export')!;
    const bytes = readFileSync(new URL('csv-export/menu.csv', folder));
    const [part, ...more] = csvParts(decodeCsv(bytes)) ?? [];
    expect(more).toEqual([]);
    const lines = part?.trim().split('\n').slice(1) ?? [];
    const dishes = menu.pages.flatMap(dishesOf);
    expect(lines).toHaveLength(dishes.length);
    dishes.forEach(({ names, prices }, index) => {
      expect(lines[index]).toContain(`,${names.en},${names.ar},`);
      expect(lines[index]?.endsWith(`,${prices[0]?.text}`)).toBe(true);
    });
  });

  // A perfect copy must come out right, and the rules must not cry wolf over it.
  it.each(samples)('$id: a perfect copy of every page becomes the right menu', ({ id, menu }) => {
    for (const page of menu.pages) {
      const answer = perfectAnswer(page);
      const check = {
        dishes: dishesOf(page).map(({ names, prices }) => ({
          name: Object.values(names).join(' / '),
          prices: prices.map(({ text }) => text),
        })),
      };
      const { counts, findings } = scorePage(page, toImportedPage(answer, check));
      expect(findings).toEqual([]);
      expect(counts).toMatchObject({
        found: counts.dishes,
        pricesRight: counts.dishes,
        inCategory: counts.dishes,
        optionsRight: counts.options,
        namesRight: counts.names,
        warningsKept: counts.warnings,
        // Handwriting is always looked at, and "450" for 450,000 pounds until the owner answers.
        flaggedForNothing: page.handwritten || id === 'lbp-thousands' ? counts.dishes : 0,
      });
    }
  });
});
