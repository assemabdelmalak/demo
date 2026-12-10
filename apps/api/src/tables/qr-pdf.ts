import { join } from 'node:path';

import {
  Document,
  Font,
  Image,
  Line,
  Page,
  Path,
  Rect,
  renderToBuffer,
  StyleSheet,
  Svg,
  Text,
  View,
} from '@react-pdf/renderer';
import { createElement as h, type ReactElement } from 'react';

import {
  type LocalizedText,
  qrModulesPath,
  type QrPdfLayout,
  shortTableUrl,
  tableUrl,
} from '@radd/shared';

import { qrMatrix } from './qr-svg';

/**
 * Printed table tents (P2-T10, ADR-043), drawn with `@react-pdf/renderer` in Readex Pro (OFL).
 * The owner-approved check of 2026-12-10 found its Arabic shaping right on «امسح الرمز لتصفّح
 * القائمة والطلب» (the shadda sits on the fāʼ) and on a name with a hamza, matching HarfBuzz, so
 * the SVG-to-PNG fallback is not needed. Readex Pro comes as two subsets per weight (Arabic and
 * Latin, from Fontsource 5.3.1); every text uses both, Arabic first, and react-pdf takes each
 * character from the first font that has it.
 *
 * `a6`: one A6 tent per page. `a4x4`: four A6 tents on each A4 page, with dashed cut lines.
 */

// `dist/tables` and `src/tables` are both two levels under the package, where `assets` is.
const FONTS = join(__dirname, '..', '..', 'assets', 'fonts');
const FAMILY = ['ReadexArabic', 'ReadexLatin'];

let fontsRegistered = false;
function registerFonts(): void {
  if (fontsRegistered) return;
  fontsRegistered = true;
  for (const [family, subset] of [
    ['ReadexArabic', 'arabic'],
    ['ReadexLatin', 'latin'],
  ] as const) {
    Font.register({
      family,
      fonts: [400, 600].map((fontWeight) => ({
        src: join(FONTS, `readex-pro-${subset}-${String(fontWeight)}-normal.woff`),
        fontWeight,
      })),
    });
  }
  // Labels, names and addresses are never split across lines with a hyphen.
  Font.registerHyphenationCallback((word) => [word]);
}

export const SCAN_LINE_AR = 'امسح الرمز لتصفّح القائمة والطلب';
export const SCAN_LINE_EN = 'Scan to see the menu & order';
export const POWERED_BY = 'Powered by Radd';

export interface TentTable {
  label: string;
  qrToken: string;
}

export interface QrPdfInput {
  layout: QrPdfLayout;
  restaurantName: LocalizedText;
  dinerPublicUrl: string;
  tables: readonly TentTable[];
  /** The logo's PNG copy, when there is one. */
  logo?: Buffer;
}

// A6 is 105 × 148 mm; react-pdf measures in points (1 mm ≈ 2.835 pt).
const A6 = { width: 297.64, height: 419.53 };
const QR_SIZE = 160;

const styles = StyleSheet.create({
  page: { fontFamily: FAMILY, color: '#111111' },
  a4: { flexDirection: 'row', flexWrap: 'wrap' },
  tent: {
    width: A6.width,
    height: A6.height,
    paddingVertical: 22,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'space-between',
    textAlign: 'center',
  },
  logo: { maxWidth: 120, maxHeight: 40, objectFit: 'contain', marginBottom: 6 },
  name: { fontSize: 15, fontWeight: 600 },
  nameSecond: { fontSize: 12, marginTop: 2 },
  caption: { fontSize: 9, color: '#555555', marginTop: 10 },
  label: { fontSize: 40, fontWeight: 600, lineHeight: 1.1 },
  labelLong: { fontSize: 26 },
  url: { fontSize: 8.5, color: '#333333', marginTop: 6 },
  scanAr: { fontSize: 12, fontWeight: 600 },
  scanEn: { fontSize: 10.5, marginTop: 2 },
  powered: { fontSize: 7, color: '#777777' },
  cuts: { position: 'absolute', top: 0, left: 0 },
});

/** The restaurant's name in the languages it has, Arabic and English first. */
function names(name: LocalizedText): string[] {
  const ordered = [name.ar, name.en, name.fr].filter(
    (value): value is string => value !== undefined && value.trim() !== '',
  );
  return [...new Set(ordered)].slice(0, 2);
}

function qrCode(url: string): ReactElement {
  const { data, size } = qrMatrix(url);
  const n = String(size);
  // Black on white whatever the paper; the quiet zone is part of the matrix.
  return h(
    Svg,
    { width: QR_SIZE, height: QR_SIZE, viewBox: `0 0 ${n} ${n}` },
    h(Rect, { x: 0, y: 0, width: size, height: size, fill: '#FFFFFF' }),
    h(Path, { d: qrModulesPath(data), fill: '#000000' }),
  );
}

function tent(input: QrPdfInput, table: TentTable, key: string): ReactElement {
  const [first, second] = names(input.restaurantName);
  return h(
    View,
    { key, style: styles.tent, wrap: false },
    h(
      View,
      { style: { alignItems: 'center' } },
      input.logo === undefined
        ? null
        : h(Image, { style: styles.logo, src: { data: input.logo, format: 'png' } }),
      first === undefined ? null : h(Text, { style: styles.name }, first),
      second === undefined ? null : h(Text, { style: styles.nameSecond }, second),
      h(Text, { style: styles.caption }, 'طاولة · Table'),
      h(
        Text,
        { style: [styles.label, ...(table.label.length > 9 ? [styles.labelLong] : [])] },
        table.label,
      ),
    ),
    h(
      View,
      { style: { alignItems: 'center' } },
      qrCode(tableUrl(input.dinerPublicUrl, table.qrToken)),
      h(Text, { style: styles.url }, shortTableUrl(input.dinerPublicUrl, table.qrToken)),
    ),
    h(
      View,
      { style: { alignItems: 'center' } },
      h(Text, { style: styles.scanAr }, SCAN_LINE_AR),
      h(Text, { style: styles.scanEn }, SCAN_LINE_EN),
    ),
    h(Text, { style: styles.powered }, POWERED_BY),
  );
}

/** Dashed lines between the four tents of an A4 sheet, to cut along. */
function cutLines(): ReactElement {
  const width = A6.width * 2;
  const height = A6.height * 2;
  const line = { stroke: '#999999', strokeWidth: 0.5, strokeDasharray: '4 3' };
  return h(
    Svg,
    {
      key: 'cuts',
      style: styles.cuts,
      width,
      height,
      viewBox: `0 0 ${String(width)} ${String(height)}`,
    },
    h(Line, { x1: A6.width, y1: 0, x2: A6.width, y2: height, ...line }),
    h(Line, { x1: 0, y1: A6.height, x2: width, y2: A6.height, ...line }),
  );
}

function pages(input: QrPdfInput): ReactElement[] {
  if (input.layout === 'a6') {
    return input.tables.map((table, i) =>
      h(Page, { key: String(i), size: 'A6', style: styles.page }, tent(input, table, 't')),
    );
  }
  const sheets: ReactElement[] = [];
  for (let start = 0; start < input.tables.length; start += 4) {
    const group = input.tables.slice(start, start + 4);
    sheets.push(
      h(
        Page,
        { key: String(start), size: 'A4', style: [styles.page, styles.a4] },
        ...group.map((table, i) => tent(input, table, String(i))),
        cutLines(),
      ),
    );
  }
  return sheets;
}

/** Pages a layout needs for `count` tables. */
export function qrPdfPageCount(layout: QrPdfLayout, count: number): number {
  return layout === 'a6' ? count : Math.ceil(count / 4);
}

export async function renderQrPdf(input: QrPdfInput): Promise<Buffer> {
  registerFonts();
  const document = h(
    Document,
    { title: 'Table QR codes', creator: 'Radd Menu', producer: 'Radd Menu' },
    ...pages(input),
  );
  return renderToBuffer(document);
}
