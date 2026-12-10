/**
 * Numbers as owners type and read them in the console. Pure and client-safe.
 *
 * Owners type on Arabic keyboards too, so Arabic-Indic digits (٠–٩, and the Persian forms) are
 * read as 0–9 and the Arabic decimal and thousands separators are understood. The console shows
 * Western digits in both languages, as Lebanese menus and receipts do (ADR-047). Rates are
 * parsed with integer arithmetic only (CLAUDE §3: no floats).
 */

const ARABIC_INDIC = /[\u0660-\u0669]/g;
const EXTENDED_ARABIC_INDIC = /[\u06f0-\u06f9]/g;

/** Arabic-Indic and Persian digits as 0–9; everything else unchanged. */
export function westernDigits(text: string): string {
  return text
    .replace(ARABIC_INDIC, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(EXTENDED_ARABIC_INDIC, (digit) => String(digit.charCodeAt(0) - 0x06f0));
}

/**
 * A whole number such as an exchange rate: "89500", "89,500", "٨٩٬٥٠٠" or "89 500". Null for
 * anything else, a decimal point included, so "89.5" is never read as 895.
 */
export function parseWholeNumber(text: string): number | null {
  const compact = westernDigits(text).replace(/[\s\u00a0\u202f,\u066c']/g, '');
  if (!/^\d{1,15}$/.test(compact)) return null;
  const value = Number(compact);
  return Number.isSafeInteger(value) ? value : null;
}

const PERCENT = /^(\d{1,3})(?:[.,\u066b](\d{1,2}))?$/;

/**
 * A percentage as basis points: "11" → 1100, "11.5" → 1150, "0,25" → 25, "١١٫٥ %" → 1150.
 * At most two decimals (a basis point is 0.01 %). Null for anything else; the range is the
 * schema's to check.
 */
export function percentToBps(text: string): number | null {
  const compact = westernDigits(text).replace(/[\s\u00a0\u202f%\u066a]/g, '');
  const match = PERCENT.exec(compact);
  if (!match) return null;
  const [, whole = '0', fraction = ''] = match;
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

/** Basis points as the percentage an owner would type: 1100 → "11", 1150 → "11.5", 25 → "0.25". */
export function bpsToPercent(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const fraction = String(bps % 100)
    .padStart(2, '0')
    .replace(/0+$/, '');
  return fraction ? `${String(whole)}.${fraction}` : String(whole);
}

/** The locale with Western digits, for `Intl` (ADR-047). */
export function latinDigitsLocale(locale: string): string {
  return `${locale}-u-nu-latn`;
}

/** A whole number with the reader's grouping and Western digits: "89,500". */
export function formatNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(latinDigitsLocale(locale)).format(value);
}

/** A moment in the restaurant's timezone, e.g. "8 Dec 2026, 14:05". */
export function formatDateTime(iso: string, locale: string, timeZone: string): string {
  return new Intl.DateTimeFormat(latinDigitsLocale(locale), {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  }).format(new Date(iso));
}

/** A time of day in the restaurant's timezone, e.g. "14:05" or "2:05 PM". */
export function formatTime(iso: string, locale: string, timeZone: string): string {
  return new Intl.DateTimeFormat(latinDigitsLocale(locale), {
    timeStyle: 'short',
    timeZone,
  }).format(new Date(iso));
}
