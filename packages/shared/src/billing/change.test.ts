import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { LBP_ROUNDING_MODES, LBP_ROUNDING_STEPS } from '../dto/restaurants.js';
import { lbpToUsd, toSecondary } from '../money/exchange.js';
import { type CashAmount, cashDifference, type ChangeInput, suggestChange } from './change.js';

const NUM_RUNS = 2_000;

const usd = (minor: number): CashAmount => ({ currency: 'USD', minor });
const lbp = (minor: number): CashAmount => ({ currency: 'LBP', minor });

/** GROUP_ORDERING §7.5: Rami pays $32.83 for himself and Nour. */
const EXAMPLE: ChangeInput = {
  currency: 'USD',
  dueMinor: 3_283,
  tendered: [usd(4_000)],
  rate: 89_500,
  rounding: { step: 5_000, mode: 'nearest' },
};

function change(dueMinor: number, tendered: CashAmount[], rest: Partial<ChangeInput> = {}) {
  return suggestChange({ ...EXAMPLE, dueMinor, tendered, ...rest });
}

describe('the worked example (GO §7.5)', () => {
  it('gives back $7 and 15,000 LBP for $40, or pounds alone', () => {
    expect(suggestChange(EXAMPLE)).toEqual({
      enough: true,
      missingMinor: 0,
      changeMinor: 717,
      // $7.17 is 641,715 LBP.
      options: [[usd(700), lbp(15_000)], [lbp(640_000)]],
    });
  });
});

describe('change for a restaurant that prices in dollars', () => {
  it('adds dollars and pounds together before it takes the bill off', () => {
    // $30 and 500,000 LBP are $35.5865; 246,715 LBP over.
    expect(change(3_283, [usd(3_000), lbp(500_000)])).toEqual({
      enough: true,
      missingMinor: 0,
      changeMinor: 276,
      options: [[usd(200), lbp(70_000)], [lbp(245_000)]],
    });
    expect(change(3_283, [lbp(200_000), usd(3_000), lbp(300_000)])).toEqual(
      change(3_283, [usd(3_000), lbp(500_000)]),
    );
  });

  it('gives back dollars alone when it is whole dollars, and pounds alone under one', () => {
    expect(change(3_300, [usd(4_000)]).options).toEqual([[usd(700)], [lbp(625_000)]]);
    expect(change(3_950, [usd(4_000)]).options).toEqual([[lbp(45_000)]]);
  });

  it('gives one more dollar when the pounds would come to one', () => {
    // $1.99: 88,605 LBP over the first dollar rounds to 90,000, and $1 is 89,500.
    expect(change(1_801, [usd(2_000)])).toMatchObject({
      changeMinor: 199,
      options: [[usd(200)], [lbp(180_000)]],
    });
  });

  it('has no change for the exact amount, or for less than the smallest step', () => {
    const none = { enough: true, missingMinor: 0, options: [] };
    expect(change(4_000, [usd(4_000)])).toEqual({ ...none, changeMinor: 0 });
    expect(change(3_998, [usd(4_000)])).toEqual({ ...none, changeMinor: 2 });
    expect(change(0, [])).toEqual({ ...none, changeMinor: 0 });
  });

  it('takes the pounds the bill shows as enough, though rounding took a little off', () => {
    // $15.04 is 1,346,080 LBP and shows as 1,345,000.
    const paid = { enough: true, missingMinor: 0, changeMinor: 0, options: [] };
    expect(change(1_504, [lbp(1_345_000)])).toEqual(paid);
    expect(change(1_504, [usd(1_000), lbp(450_000)])).toEqual(paid);
    // The last 4 cents are less than any note.
    expect(change(1_502, [usd(1_500)])).toEqual(paid);
  });

  it('says what is missing otherwise, never less than a cent', () => {
    const short = { enough: false, changeMinor: 0, options: [] };
    // 1,080 + 5,000 LBP short of $15.04 is 6.79 cents.
    expect(change(1_504, [lbp(1_340_000)])).toEqual({ ...short, missingMinor: 7 });
    expect(change(1_504, [usd(1_000)])).toEqual({ ...short, missingMinor: 504 });
    expect(change(1_504, [])).toEqual({ ...short, missingMinor: 1_504 });
    expect(change(1, [])).toEqual({ ...short, missingMinor: 1 });
  });

  it('asks for the pounds rounded up where the restaurant rounds up', () => {
    const rounding = { step: 5_000, mode: 'up' as const };
    // Shows 1,350,000; 1,346,000 is 80 LBP short.
    expect(change(1_504, [lbp(1_346_000)], { rounding }).enough).toBe(false);
    // More than the exact amount is enough, and the change still goes to the nearest step.
    expect(change(1_504, [lbp(1_350_000)], { rounding })).toEqual({
      enough: true,
      missingMinor: 0,
      changeMinor: 4,
      options: [[lbp(5_000)]],
    });
  });

  it('rounds to whole pounds with no step', () => {
    const rounding = { step: 0, mode: 'nearest' as const };
    expect(change(3_283, [usd(4_000)], { rounding }).options).toEqual([
      [usd(700), lbp(15_215)],
      [lbp(641_715)],
    ]);
  });
});

describe('change for a restaurant that prices in pounds (E18)', () => {
  const inPounds = (dueMinor: number, tendered: CashAmount[]) =>
    change(dueMinor, tendered, { currency: 'LBP' });

  it('gives back dollars first here too, its own amount in pounds', () => {
    expect(inPounds(1_193_334, [usd(2_000)])).toEqual({
      enough: true,
      missingMinor: 0,
      changeMinor: 596_666,
      options: [[usd(600), lbp(60_000)], [lbp(595_000)]],
    });
  });

  it('takes the dollars the bill shows as enough', () => {
    // 580,000 LBP shows as $6.48, which is 579,960.
    expect(inPounds(580_000, [usd(648)])).toMatchObject({ enough: true, options: [] });
    expect(inPounds(580_000, [usd(647)])).toMatchObject({ enough: false, missingMinor: 935 });
    expect(inPounds(580_000, [lbp(575_000)])).toMatchObject({ enough: false, missingMinor: 5_000 });
  });
});

describe('whether the cash comes to the payment (P5-T03.a, ADR-072)', () => {
  const kept = (
    tendered: CashAmount[],
    changeGiven: CashAmount[],
    rest: Partial<ChangeInput> = {},
  ) => cashDifference({ ...EXAMPLE, tendered, changeGiven, ...rest });

  it('takes $40 with $7 and 15,000 LBP back for $32.83, as staff choose to give it', () => {
    expect(kept([usd(4_000)], [usd(700), lbp(15_000)])).toBe(0);
    expect(kept([usd(4_000)], [lbp(640_000)])).toBe(0);
    expect(kept([usd(4_000)], [usd(500), lbp(195_000)])).toBe(0);
    expect(kept([usd(3_283)], [])).toBe(0);
  });

  it('says what was kept too much, which is a tip or change', () => {
    // 15,215 LBP is a little over 17 cents.
    expect(kept([usd(4_000)], [usd(700)])).toBe(-17);
    expect(kept([usd(4_000)], [])).toBe(-717);
    // Classed as a tip, it comes out.
    expect(kept([usd(4_000)], [usd(700)], { dueMinor: 3_283 + 17 })).toBe(0);
  });

  it('says what is missing, a part of a cent counted as one', () => {
    expect(kept([usd(3_000)], [])).toBe(283);
    expect(kept([usd(4_000)], [usd(800)])).toBe(83);
    // 10,000 LBP short is 11.2 cents.
    expect(kept([lbp(2_928_285)], [])).toBe(12);
  });

  it('takes the pounds the bill shows, rounded down or up', () => {
    // $32.83 is 2,938,285 LBP: 2,940,000 to the nearest 5,000, 2,935,000 is not half a step off.
    expect(kept([lbp(2_940_000)], [])).toBe(0);
    expect(kept([lbp(2_935_000)], [])).toBeGreaterThan(0);
    // $1.31 is 117,245 LBP: 115,000 to the nearest 5,000, 120,000 rounded up.
    expect(kept([lbp(115_000)], [], { dueMinor: 131 })).toBe(0);
    expect(kept([lbp(120_000)], [], { dueMinor: 131 })).toBe(-4);
    const up = { step: 5_000, mode: 'up' as const };
    expect(kept([lbp(120_000)], [], { dueMinor: 131, rounding: up })).toBe(0);
    expect(kept([lbp(125_000)], [], { dueMinor: 131, rounding: up })).toBeLessThan(0);
  });

  it('works the same where prices are in pounds (E18)', () => {
    const inPounds = { currency: 'LBP' as const, dueMinor: 580_000 };
    // 580,000 LBP shows as $6.48, which is 579,960.
    expect(kept([usd(648)], [], inPounds)).toBe(0);
    expect(kept([usd(700)], [lbp(45_000)], inPounds)).toBe(0);
    expect(kept([usd(700)], [], inPounds)).toBe(-46_500);
    expect(kept([lbp(500_000)], [], inPounds)).toBe(80_000);
    // Half a cent is more than half of no step.
    const whole = { step: 0, mode: 'nearest' as const };
    expect(kept([usd(648)], [], { ...inPounds, rounding: whole })).toBe(0);
    expect(kept([usd(647)], [], { ...inPounds, rounding: whole })).toBeGreaterThan(0);
  });

  it('takes a tip in whole cents for pounds kept, also with no pound step (P5-T03.b)', () => {
    const whole = { step: 0, mode: 'nearest' as const };
    // 3,000,000 LBP for $32.83 leaves 61,715 LBP, 68.96 cents: a tip of 69 cents is 40 LBP off.
    expect(kept([lbp(3_000_000)], [], { rounding: whole })).toBe(-69);
    expect(kept([lbp(3_000_000)], [], { rounding: whole, dueMinor: 3_283 + 69 })).toBe(0);
    expect(kept([lbp(3_000_000)], [], { rounding: whole, dueMinor: 3_283 + 68 })).toBe(-1);
    expect(kept([lbp(3_000_000)], [], { rounding: whole, dueMinor: 3_283 + 70 })).toBe(2);
  });

  it('refuses what is not money', () => {
    expect(() => kept([usd(-1)], [])).toThrow(RangeError);
    expect(() => kept([usd(1)], [lbp(0.5)])).toThrow(RangeError);
    expect(() => kept([usd(1)], [], { rate: 0 })).toThrow(RangeError);
    expect(() => kept([usd(1)], [], { dueMinor: -1 })).toThrow(RangeError);
  });
});

describe('what is not money is refused', () => {
  const cases: [string, Partial<ChangeInput>][] = [
    ['an amount below 0', { dueMinor: -1 }],
    ['part of a cent', { dueMinor: 0.5 }],
    ['cash below 0', { tendered: [usd(-1)] }],
    ['cash below 0 hidden by more', { tendered: [usd(4_000), usd(-1)] }],
    ['a rate of 0', { rate: 0 }],
    ['a step below 0', { rounding: { step: -1, mode: 'nearest' } }],
    ['cash out of range', { tendered: [usd(Number.MAX_SAFE_INTEGER), usd(1)] }],
  ];
  it.each(cases)('%s', (_name, part) => {
    expect(() => suggestChange({ ...EXAMPLE, ...part })).toThrow(RangeError);
  });
});

const anyCash: fc.Arbitrary<ChangeInput> = fc
  .record({
    currency: fc.constantFrom('USD' as const, 'LBP' as const),
    due: fc.oneof(fc.nat({ max: 200 }), fc.nat({ max: 50_000 })),
    dollars: fc.array(fc.nat({ max: 30_000 }), { maxLength: 3 }),
    pounds: fc.array(fc.nat({ max: 20_000_000 }), { maxLength: 3 }),
    rate: fc.integer({ min: 1_000, max: 200_000 }),
    rounding: fc.record({
      step: fc.constantFrom(...LBP_ROUNDING_STEPS),
      mode: fc.constantFrom(...LBP_ROUNDING_MODES),
    }),
  })
  .map(({ due, dollars, pounds, ...settings }) => ({
    ...settings,
    dueMinor: settings.currency === 'USD' ? due : due * 895,
    tendered: [...dollars.map(usd), ...pounds.map(lbp)],
  }));

/** The exact worth of some cash in hundredths of a pound. */
function worth(cash: readonly CashAmount[], rate: number): bigint {
  return cash.reduce(
    (sum, { currency, minor }) => sum + BigInt(minor) * (currency === 'USD' ? BigInt(rate) : 100n),
    0n,
  );
}

describe('any cash for any amount', () => {
  const always = (check: (input: ChangeInput, over: bigint) => void) => {
    fc.assert(
      fc.property(anyCash, (input) => {
        const due = [{ currency: input.currency, minor: input.dueMinor }];
        check(input, worth(input.tendered, input.rate) - worth(due, input.rate));
      }),
      { numRuns: NUM_RUNS },
    );
  };

  it('gives back the exact change to within half a pound step, dollars in whole notes', () => {
    always((input, over) => {
      const { options, enough } = suggestChange(input);
      if (over < 0n) {
        expect(options).toEqual([]);
        return;
      }
      expect(enough).toBe(true);
      const halfStep = BigInt(Math.max(1, input.rounding.step)) * 50n;
      // No option at all is giving back nothing.
      for (const option of options.length > 0 ? options : [[]]) {
        const off = worth(option, input.rate) - over;
        expect(off <= halfStep && off >= -halfStep).toBe(true);
        for (const { currency, minor } of option) {
          expect(minor).toBeGreaterThan(0);
          expect(minor % (currency === 'USD' ? 100 : Math.max(1, input.rounding.step))).toBe(0);
        }
      }
      // Dollars first: what is left in pounds is less than one more dollar.
      const pounds = options[0]?.find(({ currency }) => currency === 'LBP')?.minor ?? 0;
      expect(pounds).toBeLessThan(input.rate);
    });
  });

  it('takes every change it suggests, and nothing off by a dollar', () => {
    always((input, over) => {
      const { options, enough } = suggestChange(input);
      if (!enough) return;
      // With no option there is nothing to give back.
      for (const changeGiven of options.length > 0 ? options : [[]]) {
        expect(cashDifference({ ...input, changeGiven })).toBe(0);
      }
      if (over < 0n) return;
      const [best = []] = options;
      const more = BigInt(input.rounding.step) * 100n;
      const dollar = usd(100);
      if (BigInt(input.rate) * 100n <= 2n * more) return;
      expect(cashDifference({ ...input, changeGiven: [...best, dollar] })).toBeGreaterThan(0);
      expect(
        cashDifference({ ...input, tendered: [...input.tendered, dollar], changeGiven: best }),
      ).toBeLessThan(0);
    });
  });

  it('takes all of the change as a tip instead', () => {
    always((input) => {
      const { enough, changeMinor } = suggestChange(input);
      if (!enough) return;
      const dueMinor = input.dueMinor + changeMinor;
      expect(cashDifference({ ...input, dueMinor, changeGiven: [] })).toBe(0);
    });
  });

  it('is enough to hand over what the bill shows, in either currency or both', () => {
    always((input) => {
      const { currency, dueMinor, rate, rounding } = input;
      const inBase = input.tendered.filter((cash) => cash.currency === currency);
      const left = dueMinor - inBase.reduce((sum, { minor }) => sum + minor, 0);
      if (left <= 0) return;
      const shown =
        currency === 'USD'
          ? lbp(toSecondary(left, rate, rounding.step, rounding.mode))
          : usd(lbpToUsd(left, rate));
      if (inBase.length === 0 && shown.minor === 0) return;
      const tendered = [...inBase, { currency, minor: 0 }, shown];
      if (worth(tendered, rate) === 0n) return;
      expect(suggestChange({ ...input, tendered })).toMatchObject({
        enough: true,
        missingMinor: 0,
      });
      expect(cashDifference({ ...input, tendered, changeGiven: [] })).toBe(0);
    });
  });

  it('is enough once the missing amount is added, and not before', () => {
    always((input, over) => {
      const { enough, missingMinor, changeMinor } = suggestChange(input);
      expect(missingMinor > 0).toBe(!enough);
      if (enough) return;
      expect(changeMinor).toBe(0);
      expect(over < 0n).toBe(true);
      const more = { currency: input.currency, minor: missingMinor };
      const after = suggestChange({ ...input, tendered: [...input.tendered, more] });
      expect(after.enough).toBe(true);
      // Never asks for more than a cent (or a pound) too much.
      expect(worth([more], input.rate) + over < worth([{ ...more, minor: 1 }], input.rate)).toBe(
        true,
      );
    });
  });
});
