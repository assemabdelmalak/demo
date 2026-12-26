import { type Currency } from '../enums.js';
import { lbpToUsd, type RoundingMode, toSecondary } from '../money/exchange.js';
import { assertAmount, roundHalfUp, toSafeNumber } from './allocate.js';

/**
 * The change calculator (P5-T01.b, ADR-069; GROUP_ORDERING §12): what to hand back when someone
 * pays in dollars, pounds or both. It only suggests; staff confirm what they really hand over.
 *
 * Everything is compared in hundredths of a pound, where a cent at a whole rate is a whole number,
 * so mixed cash is added up exactly and each amount is rounded once.
 */

/** Cash in one currency: cents for dollars, whole pounds for pounds. */
export interface CashAmount {
  currency: Currency;
  minor: number;
}

export interface ChangeInput {
  /** The restaurant's base currency, which `dueMinor` is in. */
  currency: Currency;
  /** What this payment has to cover: the people's dues, plus any tip. */
  dueMinor: number;
  tendered: readonly CashAmount[];
  /** Pounds per $1, as the payment uses it. */
  rate: number;
  /** How the bill rounds pounds, so paying the pounds it shows is always enough. */
  rounding: { step: number; mode: RoundingMode };
}

export interface ChangeSuggestion {
  /** Whether the cash covers the amount, the other currency counted as the bill shows it. */
  enough: boolean;
  /** Still missing, in the base currency, a part of a cent counted as one; 0 when enough. */
  missingMinor: number;
  /** The change in the base currency, before any note is chosen. */
  changeMinor: number;
  /**
   * Ways to hand it back, the best first: whole dollars with the rest in pounds, then pounds alone.
   * Empty when there is none, or less than the smallest pound step.
   */
  options: CashAmount[][];
}

/** What a payment in cash has to come to, and the cash that changed hands. */
export interface CashCheckInput extends ChangeInput {
  changeGiven: readonly CashAmount[];
}

const HUNDREDTHS = 100n;

function tenderedIn(tendered: readonly CashAmount[], currency: Currency): number {
  const total = tendered
    .filter((cash) => cash.currency === currency)
    .reduce((sum, { minor }) => {
      assertAmount(minor, 'an amount of cash');
      return sum + minor;
    }, 0);
  assertAmount(total, 'an amount of cash');
  return total;
}

/**
 * Pounds are rounded to the nearest step, whatever way prices round: the change is then never
 * more than half a step from the exact amount, in anyone's favour.
 *
 * @example
 * // GO §7.5: $32.83 paid with $40 gives back $7 and 15,000 LBP, or 640,000 LBP.
 * suggestChange({
 *   currency: 'USD',
 *   dueMinor: 3_283,
 *   tendered: [{ currency: 'USD', minor: 4_000 }],
 *   rate: 89_500,
 *   rounding: { step: 5_000, mode: 'nearest' },
 * });
 */
export function suggestChange(input: ChangeInput): ChangeSuggestion {
  const { currency, dueMinor, tendered, rate, rounding } = input;
  const { step, mode } = rounding;
  assertAmount(dueMinor, 'an amount');
  const cents = tenderedIn(tendered, 'USD');
  const pounds = tenderedIn(tendered, 'LBP');

  // What the bill shows in the other currency for the part the base currency does not cover.
  // Asked for first: it also refuses a rate or a step that is not one.
  const [inBase, inOther] = currency === 'USD' ? [cents, pounds] : [pounds, cents];
  const left = Math.max(0, dueMinor - inBase);
  const shown = currency === 'USD' ? toSecondary(left, rate, step, mode) : lbpToUsd(left, rate);

  const perCent = BigInt(rate);
  const perBase = currency === 'USD' ? perCent : HUNDREDTHS;
  const exact = BigInt(cents) * perCent + BigInt(pounds) * HUNDREDTHS - BigInt(dueMinor) * perBase;
  if (exact < 0n) {
    const enough = cents + pounds > 0 && inOther >= shown;
    const missingMinor = enough ? 0 : toSafeNumber((-exact + perBase - 1n) / perBase);
    return { enough, missingMinor, changeMinor: 0, options: [] };
  }

  const inPounds = (hundredths: bigint): number => {
    const unit = step === 0 ? 1 : step;
    return roundHalfUp(hundredths, HUNDREDTHS * BigInt(unit)) * unit;
  };
  const perDollar = perCent * HUNDREDTHS;
  let dollars = exact / perDollar;
  let rest = inPounds(exact % perDollar);
  if (rest >= rate) {
    // The pounds rounded up to a dollar or more: one more dollar is closer, and one note.
    dollars += 1n;
    rest = 0;
  }
  const withDollars: CashAmount[] = [
    { currency: 'USD', minor: toSafeNumber(dollars * HUNDREDTHS) },
    { currency: 'LBP', minor: rest },
  ];
  const poundsAlone: CashAmount[] = [{ currency: 'LBP', minor: inPounds(exact) }];
  const options = (dollars > 0n ? [withDollars, poundsAlone] : [poundsAlone])
    .map((option) => option.filter(({ minor }) => minor > 0))
    .filter((option) => option.length > 0);
  return { enough: true, missingMinor: 0, changeMinor: roundHalfUp(exact, perBase), options };
}

/**
 * Whether the cash kept (tendered less change) comes to the payment, in the base currency: 0 when
 * it does, above 0 what is still missing, below 0 what was kept too much and is neither tip nor
 * change (GROUP_ORDERING §8). What rounding explains counts as nothing: half a pound step (half a
 * cent, when that is more) either way, and up to a step kept where the bill rounds pounds up. So
 * the pounds a bill shows, every way `suggestChange` gives change back, and its `changeMinor` kept
 * as a tip instead, always come to 0.
 *
 * @example
 * // $32.83 paid with $40: $7 and 15,000 LBP back is right, $7 alone keeps 17 cents.
 */
export function cashDifference(input: CashCheckInput): number {
  const { currency, dueMinor, tendered, changeGiven, rate, rounding } = input;
  assertAmount(dueMinor, 'an amount');
  assertAmount(rate, 'a rate');
  assertAmount(rounding.step, 'a rounding step');
  if (rate === 0) throw new RangeError('Not a rate: 0');
  const perCent = BigInt(rate);
  const perBase = currency === 'USD' ? perCent : HUNDREDTHS;
  const worth = (cash: readonly CashAmount[]): bigint =>
    BigInt(tenderedIn(cash, 'USD')) * perCent + BigInt(tenderedIn(cash, 'LBP')) * HUNDREDTHS;
  const over = worth(tendered) - worth(changeGiven) - BigInt(dueMinor) * perBase;

  const step = BigInt(rounding.step === 0 ? 1 : rounding.step) * HUNDREDTHS;
  // Twice the difference is compared, so half a step is never a fraction.
  // Half a cent at least: no amount in cents, a tip above all, says pounds more finely than that.
  const either = perCent > step ? perCent : step;
  const roundedUp = 2n * step - 1n;
  const kept =
    currency === 'USD' && rounding.mode === 'up' && roundedUp > either ? roundedUp : either;
  if (2n * over >= -either && 2n * over <= kept) return 0;
  const size = over < 0n ? -over : over;
  const minor = toSafeNumber((size + perBase - 1n) / perBase);
  return over < 0n ? minor : -minor;
}
