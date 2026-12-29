import { describe, expect, it } from 'vitest';

import { type Currency } from '@radd/shared';

import { compareReadings, likeness } from './compare-readings.js';

const dish = (
  names: string | string[],
  amounts: (string | null)[],
  currency: Currency | null = 'USD',
) => ({
  names: [names].flat(),
  prices: amounts.map((amount) => ({ amount, currency })),
});
const outcomes = (...args: Parameters<typeof compareReadings>) =>
  compareReadings(...args).dishes.map(({ outcome }) => outcome);

describe('compareReadings: the second reader (ADR-077)', () => {
  it('agrees when the numbers are the same, however each wrote them', () => {
    expect(
      outcomes(
        [
          dish('Hummus', ['4.50']),
          dish(['Fattoush', 'فتوش'], ['5']),
          dish('كبة نية', ['450000'], 'LBP'),
          dish('Lemonade', ['3', '5']),
          dish('Dish of the day', []),
        ],
        [
          { name: 'Hommus', prices: ['$4.5'] },
          { name: 'فتّوش / Fattoush', prices: ['5.00'] },
          { name: 'كبّة نيّة', prices: ['٤٥٠٬٠٠٠'] },
          { name: 'Lemonade', prices: ['S 3 / L 5'] },
          { name: 'Dish of the day', prices: [] },
        ],
      ),
    ).toEqual(['agree', 'agree', 'agree', 'agree', 'agree']);
  });

  it('reports another number, another count of prices and another currency, as read', () => {
    const second = [
      { name: 'Hummus', prices: ['4.80'] },
      { name: 'Tabbouleh', prices: ['5', '8'] },
      { name: 'Kibbeh', prices: ['450,000 LL'] },
      { name: 'Falafel', prices: ['?'] },
    ];
    const first = [
      dish('Hummus', ['4.50']),
      dish('Tabbouleh', ['5']),
      dish('Kibbeh', ['450000'], 'USD'),
      dish('Falafel', ['3']),
    ];
    expect(compareReadings(first, second).dishes).toEqual(
      second.map(({ prices }) => ({ outcome: 'differ', read: prices })),
    );
  });

  it('takes two unclear prices for the same, and one that only one reader could read not', () => {
    const unclear = [{ name: 'Fish', prices: ['market price'] }];
    expect(outcomes([dish('Fish', [null])], unclear)).toEqual(['agree']);
    expect(outcomes([dish('Fish', [null])], [{ name: 'Fish', prices: ['20'] }])).toEqual([
      'differ',
    ]);
  });

  it('pairs dishes of the same name by price and place', () => {
    const first = [dish('Chicken', ['5']), dish('Chicken', ['12'])];
    const second = [
      { name: 'Chicken', prices: ['5'] },
      { name: 'Chicken', prices: ['12'] },
    ];
    expect(outcomes(first, second)).toEqual(['agree', 'agree']);
    // In another order the prices still find each other.
    expect(outcomes(first, [...second].reverse())).toEqual(['agree', 'agree']);
  });

  it('names what only one of them saw', () => {
    const result = compareReadings(
      [dish('Hummus', ['4']), dish('Moutabal', ['5'])],
      [
        { name: 'Hummus', prices: ['4'] },
        { name: 'Grilled halloumi', prices: ['7'] },
      ],
    );
    expect(result.dishes).toEqual([{ outcome: 'agree' }, { outcome: 'unseen' }]);
    expect(result.extra).toEqual([{ name: 'Grilled halloumi', prices: ['7'] }]);
  });

  it('measures likeness in both scripts', () => {
    expect(likeness('fattoush', 'fattoush')).toBe(1);
    expect(likeness('fattoush', 'fatoush')).toBeGreaterThan(0.8);
    expect(likeness('hummus', 'halloumi')).toBeLessThan(0.3);
    expect(likeness('', 'x')).toBe(0);
    expect(likeness('x', 'y')).toBe(0);
  });
});
