import { comparableAmount, type Currency, parseMenuPrice } from '@radd/shared';
import { normalizeSearchText } from '@radd/shared/search';

import { type PriceCheckAnswer } from './page-answer.js';

/** A dish as the first reader has it, reduced to what the second one can speak about. */
export interface FirstReading {
  names: readonly string[];
  prices: readonly { amount: string | null; currency: Currency | null }[];
}

export interface Comparison {
  /** For each dish: agreed, another price (as the second reader read it), or not seen by it. */
  dishes: ({ outcome: 'agree' } | { outcome: 'unseen' } | { outcome: 'differ'; read: string[] })[];
  /** What only the second reader saw. */
  extra: PriceCheckAnswer['dishes'];
}

/** Two names are taken for one from this likeness on: "Fattoush" and "Fatoush" are, at 0.8. */
const SAME_NAME = 0.55;

/** A name reduced to what two readings of it should share. */
export const letters = (name: string): string =>
  normalizeSearchText(name).replace(/[^\p{L}\p{N}]/gu, '');

function pairs(text: string): Map<string, number> {
  const found = new Map<string, number>();
  for (let at = 0; at < text.length - 1; at += 1) {
    const pair = text.slice(at, at + 2);
    found.set(pair, (found.get(pair) ?? 0) + 1);
  }
  return found;
}

/** Dice's coefficient on pairs of letters, 0 to 1. */
export function likeness(a: string, b: string): number {
  if (a === '' || b === '') return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const inA = pairs(a);
  let shared = 0;
  for (const [pair, count] of pairs(b)) shared += Math.min(count, inA.get(pair) ?? 0);
  return (2 * shared) / (a.length + b.length - 2);
}

/**
 * Which entry of `second` is the same dish as which of `first`, each used once: the most alike names
 * first, among equals the same price and then the same place on the page. Names are `letters`, and
 * a dish may have several.
 */
export function pairByName(
  first: readonly (readonly string[])[],
  second: readonly (readonly string[])[],
  samePrice: (i: number, j: number) => boolean,
): Map<number, number> {
  const candidates: { i: number; j: number; score: number }[] = [];
  first.forEach((names, i) => {
    second.forEach((others, j) => {
      const alike = Math.max(0, ...names.flatMap((a) => others.map((b) => likeness(a, b))));
      if (alike < SAME_NAME) return;
      const apart = Math.abs(i / first.length - j / second.length);
      candidates.push({ i, j, score: alike + (samePrice(i, j) ? 0.05 : 0) - apart * 0.04 });
    });
  });
  candidates.sort((a, b) => b.score - a.score);
  const matched = new Map<number, number>();
  const taken = new Set<number>();
  for (const { i, j } of candidates) {
    if (matched.has(i) || taken.has(j)) continue;
    matched.set(i, j);
    taken.add(j);
  }
  return matched;
}

interface Read {
  /** Sorted; null for a text that no price can be read from. */
  amounts: (number | null)[];
  currencies: Set<Currency>;
}

function readSecond(texts: readonly string[]): Read {
  const amounts: (number | null)[] = [];
  const currencies = new Set<Currency>();
  for (const text of texts) {
    const result = parseMenuPrice(text);
    if (result.ok) {
      for (const { amount, currency } of result.prices) {
        amounts.push(comparableAmount(amount));
        if (currency) currencies.add(currency);
      }
    } else if (result.reason === 'unclear') amounts.push(null);
  }
  return { amounts: sorted(amounts), currencies };
}

const sorted = (amounts: (number | null)[]) => amounts.sort((a, b) => (a ?? -1) - (b ?? -1));

function samePrices(first: FirstReading, second: Read): boolean {
  const amounts = sorted(
    first.prices.map(({ amount }) => (amount === null ? null : comparableAmount(amount))),
  );
  if (amounts.length !== second.amounts.length) return false;
  if (amounts.some((amount, index) => amount !== second.amounts[index])) return false;
  // The page's own currency is not beside the price, so a missing mark is no disagreement.
  const currencies = new Set(first.prices.flatMap(({ currency }) => currency ?? []));
  return currencies.size === 0 || [...second.currencies].every((one) => currencies.has(one));
}

/**
 * Lays the second reader's list beside the first's (ADR-077). Names decide which lines belong
 * together (`pairByName`).
 */
export function compareReadings(
  first: readonly FirstReading[],
  second: PriceCheckAnswer['dishes'],
): Comparison {
  const firstNames = first.map(({ names }) => names.map(letters));
  const secondNames = second.map(({ name }) => [...name.split('/'), name].map(letters));
  const secondPrices = second.map(({ prices }) => readSecond(prices));

  const matched = pairByName(firstNames, secondNames, (i, j) => {
    const [dish, prices] = [first[i], secondPrices[j]];
    return dish !== undefined && prices !== undefined && samePrices(dish, prices);
  });
  const taken = new Set(matched.values());
  return {
    dishes: first.map((dish, i) => {
      const j = matched.get(i);
      const prices = j === undefined ? undefined : secondPrices[j];
      if (j === undefined || !prices) return { outcome: 'unseen' };
      return samePrices(dish, prices)
        ? { outcome: 'agree' }
        : { outcome: 'differ', read: second[j]?.prices ?? [] };
    }),
    extra: second.filter((_, j) => !taken.has(j)),
  };
}
