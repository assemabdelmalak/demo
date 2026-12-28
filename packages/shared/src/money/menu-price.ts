import { type Currency } from '../enums.js';
import { parseMoney, westernDigits } from './money.js';

/**
 * Prices as paper menus print them (P6-T02.b, ADR-077). The model copies the text; this turns it
 * into exact amounts, with string and integer work only, and answers "unclear" for whatever can be
 * read in more than one way: a person looks at those, nobody guesses. An owner typing a price goes
 * through `parseMoney`, which is stricter, since they can correct it at once.
 */

export interface PrintedPrice {
  /** The size or portion printed with it, e.g. "S", "½ kg"; null when there is none. */
  label: string | null;
  /** The number as plain digits, two of them after a point: "4.50", "450000". */
  amount: string;
  /** From a mark printed beside the number; null when there is none. */
  currency: Currency | null;
}

export type PrintedPriceResult =
  { ok: true; prices: PrintedPrice[] } | { ok: false; reason: 'empty' | 'unclear' };

const UNCLEAR: PrintedPriceResult = { ok: false, reason: 'unclear' };

/** Longer than any price: a sentence, or a model that went astray. */
const MAX_TEXT = 200;
const MAX_SEGMENTS = 10;

/** Stands for a currency mark that was taken out, so that "4$50" does not become "4 50". */
const MARK = '¤';
const notInWord = (words: string) => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, 'giu');
const MARKS: Record<Currency, RegExp> = {
  USD: notInWord(String.raw`us\s?\$|\$|usd|dollars?|دولار(?:\s(?:أميركي|اميركي|أمريكي|امريكي))?`),
  LBP: notInWord(
    String.raw`l\s?\.\s?l\.?|lbp|ll|ل\s?\.\s?ل\s?\.?|ل\sل|لل|لير[ةه](?:\sلبناني[ةه])?`,
  ),
};
const OTHER_CURRENCY =
  /[€£¥₺﷼]|(?<!\p{L})(?:euros?|eur|gbp|aed|sar|qar|kwd|egp|syp|jod|try|يورو|درهم|ريال|جنيه|دينار)(?!\p{L})/iu;
const FREE = /^(?:free|gratis|gratuit|offert|مجاني|مجانا)$/iu;

const UNIT = String.raw`(?:kgs?|kilos?|gr?|grams?|ml|cl|lt|ltr|lit(?:er|re)s?|pcs?|pieces?|pers|persons?|cm|inch|كيلو|كغ|كلغ|غ|غرام|ليتر|قطع[ةه]?|حب[ةه]|حبات|[أا]شخاص|سم)`;
const QUANTITY = new RegExp(String.raw`\d+(?:[.,]\d+)?\s?${UNIT}(?!\p{L})`, 'giu');
const STARTS_WITH_UNIT = new RegExp(String.raw`^${UNIT}(?!\p{L})`, 'iu');
/** "1/2 kg" and "1/2 chicken" are a portion, not two prices. */
const PORTION = /(?<![\d.,/])([13])\/([234])(?=\s*\p{L})/gu;
const PORTIONS: Record<string, string> = { '1/2': '½', '1/3': '⅓', '1/4': '¼', '3/4': '¾' };

const NUMBER = String.raw`\d[\d.,'’]*(?:\s\d{3})*`;
const THOUSAND = String.raw`(?:k|ألف|الف)(?!\p{L})`;
const LABEL_FIRST = new RegExp(
  String.raw`^(?<label>|.*?[^\d.,'’\s])\s*(?<number>${NUMBER})\s?(?<thousand>${THOUSAND})?$`,
  'iu',
);
const NUMBER_FIRST = new RegExp(
  String.raw`^(?<number>${NUMBER})\s?(?<thousand>${THOUSAND})?\s(?<label>[^\d]+)$`,
  'iu',
);

/** Digits, thousands removed and at most two after the point; null when it could be two numbers. */
function readNumber(text: string, inThousands: boolean): string | null {
  let whole: string;
  let fraction = '';
  const decimal = /^(\d+)[.,](\d{1,2})$/.exec(text);
  const grouped = /^\d{1,3}(?:([.,'’])\d{3})(?:\1\d{3})*$/.test(text);
  // "1,250.00" and "1.250,00": the thousands mark and the decimal mark are different.
  const both = /^(\d{1,3}(?:([.,'’])\d{3})(?:\2\d{3})*)(?!\2)[.,](\d{1,2})$/.exec(text);
  if (/^\d+$/.test(text)) whole = text;
  else if (decimal) [whole, fraction] = [decimal[1] ?? '', decimal[2] ?? ''];
  // A space parts thousands only before round hundreds: "450 000", but "12 345" may be two numbers.
  else if (grouped || /^\d{1,3}(?: \d{3})* \d00$/.test(text)) whole = text.replace(/\D/g, '');
  else if (both) [whole, fraction] = [(both[1] ?? '').replace(/\D/g, ''), both[3] ?? ''];
  else return null;
  // "05" and "0.500" are a misread number, not a small one.
  if (whole.length > 1 && whole.startsWith('0')) return null;
  if (inThousands) {
    if (whole === '0' || (text.length > whole.length && !decimal)) return null;
    return whole + fraction.padEnd(3, '0');
  }
  return fraction ? `${whole}.${fraction.padEnd(2, '0')}` : whole;
}

/** The size's words, null for none, undefined for something that is not a size. */
function readLabel(text: string): string | null | undefined {
  const label = text.replace(/^[\s:.=()*_–-]+|[\s:.=()*_–-]+$/gu, '').replace(/\s+/g, ' ');
  if (label === '') return null;
  if (!/[\p{L}½⅓¼¾]/u.test(label)) return undefined;
  return /\d/.test(label.replace(QUANTITY, '')) ? undefined : label;
}

/** One price with its size, e.g. "small $5"; null when it is not exactly that. */
function readSegment(segment: string): PrintedPrice | null {
  if (OTHER_CURRENCY.test(segment)) return null;
  let text = segment;
  const found: Currency[] = [];
  for (const currency of ['USD', 'LBP'] as const) {
    const without = text.replace(MARKS[currency], MARK);
    if (without !== text) found.push(currency);
    text = without;
  }
  if (found.length > 1 || new RegExp(String.raw`\d\s*${MARK}\s*\d`).test(text)) return null;
  text = text.replaceAll(MARK, ' ').replace(/\s+/g, ' ').trim();
  if (/^[-−–]\s?\d/u.test(text)) return null;

  const labelFirst = LABEL_FIRST.exec(text)?.groups;
  const parts = labelFirst ?? NUMBER_FIRST.exec(text)?.groups;
  if (!parts) return null;
  const amount = readNumber(parts.number ?? '', parts.thousand !== undefined);
  const label = readLabel(parts.label ?? '');
  if (amount === null || label === undefined) return null;
  // "5 kg" is a weight, and the L of "450 L" a size or half of "LL".
  if (!labelFirst && label && (STARTS_WITH_UNIT.test(label) || /^[lل]$/iu.test(label))) return null;
  return { label, amount, currency: found[0] ?? null };
}

/** The same number, however it was printed: "4", "4.00". */
export function comparableAmount(amount: string): number {
  const [whole = '0', fraction = ''] = amount.split('.');
  return Number(whole + fraction.padEnd(2, '0'));
}

/** What a printed amount says when the menu leaves three zeros out: "450" is "450000". */
export function thousandsAmount(amount: string): string {
  const [whole = '0', fraction = ''] = amount.split('.');
  return (whole + fraction.padEnd(3, '0')).replace(/^0+(?=\d)/, '');
}

/** `amount` of a printed price in minor units; null when the currency has no such amount. */
export function printedPriceMinor(amount: string, currency: Currency): number | null {
  const result = parseMoney(amount, currency);
  return result.ok ? result.minor : null;
}

const possible = ({ amount, currency }: PrintedPrice): boolean =>
  (currency ? [currency] : (['USD', 'LBP'] as const)).some(
    (one) => printedPriceMinor(amount, one) !== null,
  );

/**
 * One mark can speak for every size ("S 5 / L 8 $"), but not for "$5 / 450,000": only when each
 * number is an ordinary price in it.
 */
function shareMark(prices: PrintedPrice[]): PrintedPrice[] | null {
  const marks = new Set(prices.flatMap(({ currency }) => currency ?? []));
  const [mark] = marks;
  if (!mark || prices.every(({ currency }) => currency !== null)) return prices;
  const ordinary = prices.every(({ amount }) =>
    mark === 'USD' ? comparableAmount(amount) < 100_000 : comparableAmount(amount) >= 100_000,
  );
  if (marks.size > 1 || !ordinary) return null;
  return prices.map((price) => ({ ...price, currency: mark }));
}

/**
 * The prices in a printed text, in either script's digits: "٤٥٠٬٠٠٠ ل.ل", "450.000 LL", "$4.50",
 * "S 5 / L 8", "20$/kg", "450K". The currency is only what is printed here; the page may say it
 * elsewhere.
 */
export function parseMenuPrice(printed: string): PrintedPriceResult {
  if (printed.length > MAX_TEXT) return UNCLEAR;
  const text = westernDigits(printed)
    .replace(/[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g, '')
    .replaceAll('\u066b', '.')
    .replace(/[\u066c\u060c]/g, ',')
    .replace(/[^\S\n]+/g, ' ')
    .trim()
    .replace(/^\+\s?/, '');
  if (text === '') return { ok: false, reason: 'empty' };
  if (FREE.test(text.replace(/[\u064b-\u0652]/g, ''))) {
    return { ok: true, prices: [{ label: null, amount: '0', currency: null }] };
  }

  const segments = text
    .replace(PORTION, (portion) => PORTIONS[portion] ?? portion)
    .split(/[/|;\n•]|\s[-–—]\s/u)
    .map((segment) => segment.trim());
  if (segments.length > MAX_SEGMENTS) return UNCLEAR;
  // "20$/kg": what the price is for, after a slash.
  const per = segments.length === 2 && !/\d/.test(segments[1] ?? '') ? segments.pop() : undefined;

  const prices: PrintedPrice[] = [];
  for (const segment of segments) {
    const price = readSegment(segment);
    if (!price) return UNCLEAR;
    prices.push(price);
  }
  const [only] = prices;
  if (per !== undefined && only) {
    const label = readLabel(per);
    if (!label || only.label !== null) return UNCLEAR;
    only.label = label;
  }
  const marked = shareMark(prices);
  return marked?.every(possible) ? { ok: true, prices: marked } : UNCLEAR;
}
