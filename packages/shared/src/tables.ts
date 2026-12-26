import { z } from 'zod';

/**
 * Table QR codes (P2-T10, ADR-043). A table's `qr_token` is the only thing its printed code
 * carries: 12 base58 characters from a cryptographic source, about 70 bits, never sequential
 * (SECURITY T2). The generator itself is `generateQrToken` in `@radd/shared/node` (it needs
 * `node:crypto`); the format lives here so the browser can check a token too.
 */

/** Bitcoin's base58: no 0, O, I or l, so a token read aloud or typed from a tent is unambiguous. */
export const QR_TOKEN_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export const QR_TOKEN_LENGTH = 12;

const QR_TOKEN_PATTERN = new RegExp(`^[${QR_TOKEN_ALPHABET}]{${String(QR_TOKEN_LENGTH)}}$`);

export function isQrToken(value: unknown): value is string {
  return typeof value === 'string' && QR_TOKEN_PATTERN.test(value);
}

export const qrTokenSchema = z.string().regex(QR_TOKEN_PATTERN);

/** Bits of randomness in one token: 12 × log2(58), about 70.3. */
export const QR_TOKEN_BITS = QR_TOKEN_LENGTH * Math.log2(QR_TOKEN_ALPHABET.length);

/**
 * The fixed words of a printed table tent, in Arabic and English whatever the restaurant's
 * languages: the API prints them (`qr-pdf.ts`) and the console's print preview shows them, so
 * the preview never drifts from the paper.
 */
export const TENT_TEXT = {
  caption: 'طاولة · Table',
  scanAr: 'امسح الرمز لتصفّح القائمة والطلب',
  scanEn: 'Scan to see the menu & order',
  poweredBy: 'Powered by Radd',
} as const;

/** Where a printed code sends the diner: `{DINER_PUBLIC_URL}/t/{qrToken}` (ARCHITECTURE §4). */
export function tableUrl(dinerPublicUrl: string, qrToken: string): string {
  return `${withoutTrailingSlashes(dinerPublicUrl)}/t/${qrToken}`;
}

/** Where a person's receipt opens: `{DINER_PUBLIC_URL}/receipt/{token}` (P5-T04, ADR-073). */
export function receiptUrl(dinerPublicUrl: string, token: string): string {
  return `${withoutTrailingSlashes(dinerPublicUrl)}/receipt/${token}`;
}

/** Drops trailing slashes in one linear pass (a `/\/+$/` regex is quadratic on long runs). */
function withoutTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

/** The short form printed under the code: the address without its scheme. */
export function shortTableUrl(dinerPublicUrl: string, qrToken: string): string {
  return tableUrl(dinerPublicUrl, qrToken).replace(/^https?:\/\//, '');
}

/**
 * One SVG path for the dark modules of a QR matrix, with each run of dark modules in a row drawn
 * as one rectangle: small markup, crisp at any size.
 */
export function qrModulesPath(data: readonly (readonly boolean[])[]): string {
  const parts: string[] = [];
  data.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (!row[x]) {
        x += 1;
        continue;
      }
      const start = x;
      while (x < row.length && row[x]) x += 1;
      parts.push(`M${String(start)} ${String(y)}h${String(x - start)}v1h-${String(x - start)}z`);
    }
  });
  return parts.join('');
}
