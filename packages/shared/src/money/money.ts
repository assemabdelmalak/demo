import { type Currency } from '../enums.js';
import { type Locale } from '../i18n.js';

/**
 * Money as integers in minor units (CLAUDE §3.2): USD cents, whole Lebanese pounds. Owners type
 * prices as text, possibly on an Arabic keyboard; `parseMoney` turns that text into minor units
 * with string and integer arithmetic only, and `formatMoney` shows minor units again. No float
 * ever holds an amount. Conversion between the two currencies is in `exchange.ts` (ADR-051).
 */

/** Digits after the decimal point in each currency. LBP has none in practice. */
export const CURRENCY_DECIMALS = { USD: 2, LBP: 0 } as const satisfies Record<Currency, number>;

/**
 * The largest price an owner can type, in minor units: USD 100,000.00 and LBP 1,000,000,000.
 * Both are far above any dish and well inside a Postgres `integer`, the column type (DATA_MODEL).
 */
export const MAX_PRICE_MINOR = {
  USD: 10_000_000,
  LBP: 1_000_000_000,
} as const satisfies Record<Currency, number>;

const ARABIC_INDIC = /[\u0660-\u0669]/g;
const EXTENDED_ARABIC_INDIC = /[\u06f0-\u06f9]/g;

/** Arabic-Indic and Persian digits as 0–9; everything else unchanged. */
export function westernDigits(text: string): string {
  return text
    .replace(ARABIC_INDIC, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(EXTENDED_ARABIC_INDIC, (digit) => String(digit.charCodeAt(0) - 0x06f0));
}

/** What an owner may write around a price; only the restaurant's own currency is accepted. */
const SYMBOLS: Record<Currency, readonly string[]> = {
  USD: ['us$', 'usd', '$'],
  LBP: ['l.l.', 'l.l', 'ل.ل.', 'ل.ل', 'lbp', 'll'],
};

export type MoneyParseError =
  /** Nothing but spaces. */
  | 'empty'
  /** Not a number in any form we read. */
  | 'invalid'
  /** More decimals than the currency has, e.g. "6.505" in dollars or "580.000" in pounds. */
  | 'too_precise'
  /** A minus sign where only a price is allowed. */
  | 'negative'
  /** Above `MAX_PRICE_MINOR`. */
  | 'too_large';

export type MoneyParseResult = { ok: true; minor: number } | { ok: false; error: MoneyParseError };

export interface ParseMoneyOptions {
  /** Allow a leading minus or plus, for price changes such as an option's "−$1.00". */
  signed?: boolean;
}

// After normalising: digits with an optional decimal part. Thousands are grouped by commas in
// threes, or not grouped at all; a decimal point (or the Arabic «٫») starts the fraction.
const PLAIN = /^(\d+)(?:\.(\d*))?$/;
const GROUPED = /^(\d{1,3}(?:,\d{3})+)(?:\.(\d*))?$/;
const FRACTION_ONLY = /^\.(\d+)$/;
// One comma followed by one or two digits cannot be a thousands group, so it is a decimal
// comma ("6,50" as French and some Arabic keyboards write it). "1,500" stays one thousand five
// hundred.
const DECIMAL_COMMA = /^(\d+),(\d{1,2})$/;

function stripSymbol(text: string, currency: Currency): string {
  const lower = text.toLowerCase();
  for (const symbol of SYMBOLS[currency]) {
    if (lower.startsWith(symbol)) return text.slice(symbol.length);
    if (lower.endsWith(symbol)) return text.slice(0, text.length - symbol.length);
  }
  return text;
}

function splitNumber(text: string): { whole: string; fraction: string } | null {
  for (const pattern of [PLAIN, GROUPED, DECIMAL_COMMA]) {
    const match = pattern.exec(text);
    if (match) return { whole: (match[1] ?? '').replaceAll(',', ''), fraction: match[2] ?? '' };
  }
  const fractionOnly = FRACTION_ONLY.exec(text);
  return fractionOnly ? { whole: '0', fraction: fractionOnly[1] ?? '' } : null;
}

/**
 * A price as an owner types it, in minor units of `currency`: "6.50", "$6.50", "6,50", "١٢٫٥",
 * "1,250.00", "580,000 ل.ل.". Spaces, the currency's own symbol, Arabic-Indic digits and the
 * Arabic decimal and thousands separators are understood. Anything ambiguous is refused rather
 * than guessed: "580.000" in pounds is `too_precise`, never 580.
 */
export function parseMoney(
  text: string,
  currency: Currency,
  { signed = false }: ParseMoneyOptions = {},
): MoneyParseResult {
  let compact = westernDigits(text)
    // Spaces of every width, bidi marks, and the apostrophe some write between thousands.
    .replace(/[\s\u00a0\u202f\u2009\u200e\u200f\u061c']/g, '')
    .replaceAll('\u066b', '.')
    .replaceAll('\u066c', ',')
    .replaceAll('\u2212', '-');
  if (compact === '') return { ok: false, error: 'empty' };

  let negative = false;
  const sign = compact[0];
  if (sign === '-' || sign === '+') {
    if (!signed && sign === '-') return { ok: false, error: 'negative' };
    if (!signed) return { ok: false, error: 'invalid' };
    negative = sign === '-';
    compact = compact.slice(1);
  }
  compact = stripSymbol(compact, currency);

  const parts = splitNumber(compact);
  if (!parts) return { ok: false, error: 'invalid' };
  const decimals = CURRENCY_DECIMALS[currency];
  if (parts.fraction.length > decimals) return { ok: false, error: 'too_precise' };

  const digits = (parts.whole + parts.fraction.padEnd(decimals, '0')).replace(/^0+(?=\d)/, '');
  if (digits.length > 15) return { ok: false, error: 'too_large' };
  const minor = Number(digits);
  if (minor > MAX_PRICE_MINOR[currency]) return { ok: false, error: 'too_large' };
  return { ok: true, minor: negative && minor !== 0 ? -minor : minor };
}

function grouped(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Splits a whole number of minor units into its whole and fraction digits, with integer maths. */
function minorParts(minor: number, currency: Currency): { whole: string; fraction: string } {
  if (!Number.isSafeInteger(minor)) throw new RangeError(`Not minor units: ${String(minor)}`);
  const decimals = CURRENCY_DECIMALS[currency];
  const abs = Math.abs(minor);
  if (decimals === 0) return { whole: String(abs), fraction: '' };
  const scale = 10 ** decimals;
  const fraction = abs % scale;
  return {
    whole: String((abs - fraction) / scale),
    fraction: String(fraction).padStart(decimals, '0'),
  };
}

/**
 * An amount as menus and bills show it, always with Western digits (ADR-047): "$6.50",
 * "-$1.25", "580,000 LBP" and, in Arabic, "580,000 ل.ل.". Put it inside a `<bdi>` in Arabic text
 * so the symbol stays on its side.
 */
export function formatMoney(minor: number, currency: Currency, locale: Locale): string {
  const { whole, fraction } = minorParts(minor, currency);
  const sign = minor < 0 ? '-' : '';
  const amount = fraction ? `${grouped(whole)}.${fraction}` : grouped(whole);
  if (currency === 'USD') return `${sign}$${amount}`;
  return `${sign}${amount} ${locale === 'ar' ? 'ل.ل.' : 'LBP'}`;
}

/** An amount as an owner edits it, with no symbol or grouping: 650 → "6.50", 580000 → "580000". */
export function moneyInputValue(minor: number, currency: Currency): string {
  const { whole, fraction } = minorParts(minor, currency);
  return `${minor < 0 ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

/**
 * An exchange rate (LBP per $1) as the rate disclosure shows it: grouped, Western digits, no
 * symbol, in every language (ADR-051): 89500 → "89,500".
 */
export function formatLbpRate(rate: number): string {
  if (!Number.isSafeInteger(rate) || rate < 1) throw new RangeError(`Not a rate: ${String(rate)}`);
  return grouped(String(rate));
}

/**
 * Amounts in minor units added up, such as a dish's price and the extra prices of the options a
 * diner chose (P3-T04.a). Every amount must be a whole number and so must the total, or it
 * throws: a fraction of a cent here would be a bug upstream, never something to round away.
 *
 * @example sumMinor([650, 300]) === 950 // $6.50 with chicken +$3.00
 */
export function sumMinor(amounts: Iterable<number>): number {
  let total = 0;
  for (const amount of amounts) {
    if (!Number.isSafeInteger(amount)) {
      throw new RangeError(`Not an amount in minor units: ${String(amount)}`);
    }
    total += amount;
    if (!Number.isSafeInteger(total)) throw new RangeError('Amount out of range');
  }
  return total;
}
