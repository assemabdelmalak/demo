import { type LbpRoundingMode } from '../dto/restaurants.js';
import { type Currency } from '../enums.js';
import { type Locale } from '../i18n.js';
import { formatMoney } from './money.js';

/**
 * The second currency on a menu (ADR-051). A restaurant prices in its base currency and may show
 * the other one under each price, converted at its live rate (LBP per $1, ADR-037) and, for
 * pounds, rounded to its step. Integer maths only: products are taken as `bigint`, every
 * division rounds exactly once, and nothing ever passes through a float.
 */

export type RoundingMode = LbpRoundingMode;

/** How a published menu shows money: `MenuSnapshot['restaurant']['currency']`. */
export interface CurrencyDisplay {
  base: Currency;
  showSecondary: boolean;
  /** For pounds only; step 0 means whole pounds, not rounded further. */
  rounding: { step: number; mode: RoundingMode };
}

function assertWhole(value: number, what: string): void {
  if (!Number.isSafeInteger(value)) throw new RangeError(`Not ${what}: ${String(value)}`);
}

function assertRate(rate: number): void {
  if (!Number.isSafeInteger(rate) || rate < 1) throw new RangeError(`Not a rate: ${String(rate)}`);
}

function assertStep(step: number): void {
  if (!Number.isSafeInteger(step) || step < 0) {
    throw new RangeError(`Not a rounding step: ${String(step)}`);
  }
}

/** ⌊n / d⌋ for d > 0, also for negative n (bigint division truncates toward zero). */
function floorDiv(n: bigint, d: bigint): bigint {
  const q = n / d;
  return n % d !== 0n && n < 0n ? q - 1n : q;
}

/**
 * n / d as a whole number, for d > 0: `nearest` takes the closer one and a half goes up, `up`
 * takes the next one up. Both round toward +∞ at a tie or a remainder, so a larger n never gives
 * a smaller result, also below zero (option price changes can be negative).
 */
function divide(n: bigint, d: bigint, mode: RoundingMode): bigint {
  return mode === 'up' ? -floorDiv(-n, d) : floorDiv(2n * n + d, 2n * d);
}

function toSafeNumber(value: bigint): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new RangeError('Amount out of range');
  return result;
}

/**
 * A whole amount rounded to a multiple of `step`; step 0 leaves it as it is. Rounding a rounded
 * amount changes nothing.
 *
 * @example roundStep(581_750, 5_000, 'nearest') === 580_000
 */
export function roundStep(amount: number, step: number, mode: RoundingMode): number {
  assertWhole(amount, 'a whole amount');
  assertStep(step);
  if (step === 0) return amount;
  const d = BigInt(step);
  return toSafeNumber(divide(BigInt(amount), d, mode) * d);
}

/**
 * Dollars (in cents) as whole pounds at `rate` pounds per $1, rounded once to `step`. Rounding
 * once, from the exact product, keeps the result within half a step of the true amount
 * (`nearest`) or less than a step above it (`up`): never rounded to pounds and then to the step.
 *
 * @example toSecondary(650, 89_500, 5_000, 'nearest') === 580_000 // $6.50 = 581,750 LBP
 */
export function toSecondary(
  minorUsd: number,
  rate: number,
  step: number,
  mode: RoundingMode,
): number {
  assertWhole(minorUsd, 'cents');
  assertRate(rate);
  assertStep(step);
  // The exact amount is minorUsd × rate hundredths of a pound.
  const pounds = BigInt(step === 0 ? 1 : step);
  return toSafeNumber(divide(BigInt(minorUsd) * BigInt(rate), 100n * pounds, mode) * pounds);
}

/**
 * Pounds as dollars (in cents) at `rate` pounds per $1, to the nearest cent (a half goes up), for
 * a restaurant that prices in pounds. The rounding step is a pound setting, so it plays no part.
 *
 * @example lbpToUsd(580_000, 89_500) === 648 // $6.48
 */
export function lbpToUsd(minorLbp: number, rate: number): number {
  assertWhole(minorLbp, 'pounds');
  assertRate(rate);
  return toSafeNumber(divide(BigInt(minorLbp) * 100n, BigInt(rate), 'nearest'));
}

/**
 * An amount in the other currency, or null when the restaurant hides it or the rate is not known
 * (the base price then shows alone, never a guess).
 */
export function secondaryAmount(
  minor: number,
  display: CurrencyDisplay,
  rate: number | null,
): { currency: Currency; minor: number } | null {
  if (!display.showSecondary || rate === null) return null;
  if (display.base === 'USD') {
    const { step, mode } = display.rounding;
    return { currency: 'LBP', minor: toSecondary(minor, rate, step, mode) };
  }
  return { currency: 'USD', minor: lbpToUsd(minor, rate) };
}

/** What the `Price` component shows: the base amount, and the other currency when shown. */
export interface FormattedPrice {
  primary: string;
  secondary: string | null;
}

/**
 * A price as diners read it (UX §6.2): "$6.50" over "580,000 LBP" (or "580,000 ل.ل." in Arabic),
 * Western digits in every language.
 */
export function formatPrice(
  minor: number,
  display: CurrencyDisplay,
  rate: number | null,
  locale: Locale,
): FormattedPrice {
  const other = secondaryAmount(minor, display, rate);
  return {
    primary: formatMoney(minor, display.base, locale),
    secondary: other ? formatMoney(other.minor, other.currency, locale) : null,
  };
}
