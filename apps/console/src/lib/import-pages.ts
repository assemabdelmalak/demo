import {
  ASSET_UPLOAD_RULES,
  csvParts,
  decodeCsv,
  MAX_IMAGE_PIXELS,
  MENU_PAGE_MAX_EDGE,
  MENU_PAGE_MIN_EDGE,
} from '@radd/shared';

import { declaredMime, fileRejection, type UploadProblem } from './uploads';

/**
 * The pages of a paper menu while an owner puts them together, before anything is uploaded (P6-T03.a,
 * ADR-076). Pure: what a file is, the list and its changes, and the sizes of the pictures drawn.
 */

/** What the file picker offers. Named types make an iPhone send its HEIC photos as JPEG. */
export const MENU_FILE_ACCEPT =
  'image/jpeg,image/png,image/webp,application/pdf,.pdf,text/csv,.csv';

/** Why a chosen file cannot be used; each is a message key under `imports.fileProblem`. */
export type FileProblem =
  | 'type'
  | 'heic'
  | 'excel'
  | 'tooLarge'
  | 'empty'
  | 'unreadable'
  | 'tooSmall'
  | 'tooManyPixels'
  | 'pdfLocked'
  | 'pdfUnreadable'
  | 'csvUnreadable'
  /** The import is full: this file, or the rest of its pages, was left out. */
  | 'noRoom'
  /** Some pages of a PDF could not be drawn. */
  | 'pdfPages';

export type MenuFileKind = 'photo' | 'pdf' | 'table';

interface FileLike {
  name: string;
  type: string;
  size: number;
}

const EXCEL = /\.(xlsx?|xlsm|xlsb|numbers|ods)$/i;

/** What a chosen file is to an import, or why it cannot be one, before it is opened. */
export function menuFileKind(
  file: FileLike,
): { kind: MenuFileKind } | { problem: FileProblem; limitMb?: number } {
  if (file.size === 0) return { problem: 'empty' };
  const mime = declaredMime(file);
  const [kind, asset] =
    mime === 'application/pdf'
      ? (['pdf', 'pdf'] as const)
      : mime === 'text/csv'
        ? (['table', 'spreadsheet'] as const)
        : (['photo', 'menu_page'] as const);
  if (EXCEL.test(file.name)) return { problem: 'excel' };
  switch (fileRejection(asset, file)) {
    case null:
      return { kind };
    case 'heic_not_supported':
      return { problem: 'heic' };
    case 'too_large':
      return {
        problem: 'tooLarge',
        limitMb: ASSET_UPLOAD_RULES[asset].maxBytes / (1024 * 1024),
      };
    default:
      return { problem: 'type' };
  }
}

/** Whether the worker would refuse a picture of this size: said before it is uploaded. */
export function pictureProblem(size: { width: number; height: number }): FileProblem | null {
  if (size.width * size.height > MAX_IMAGE_PIXELS) return 'tooManyPixels';
  return Math.min(size.width, size.height) < MENU_PAGE_MIN_EDGE ? 'tooSmall' : null;
}

/** How many pages a CSV file is, counted as the worker counts them; null when it cannot be read. */
export function csvPageCount(bytes: Uint8Array): number | null {
  return csvParts(decodeCsv(bytes))?.length ?? null;
}

// ── The list ────────────────────────────────────────────────────────────────────────────────

/** Quarter turns to the right, in degrees. */
export type Turn = 0 | 90 | 180 | 270;

export type PageUpload =
  | { status: 'waiting' }
  /** `fraction` of the bytes sent; null while the worker prepares the file. */
  | { status: 'working'; fraction: number | null }
  | { status: 'done'; assetId: string }
  | { status: 'failed'; problem: UploadProblem };

export interface MenuPage {
  id: string;
  /** `table` is a CSV file: no picture, nothing to turn, and it can count as several pages. */
  source: 'photo' | 'table';
  file: Blob;
  /** Goes with the upload, and names the page in the import. */
  filename: string;
  /** Pages of the import this file is. */
  count: number;
  turn: Turn;
  /** A small copy to show, as an object URL. */
  thumb: string | null;
  upload: PageUpload;
}

export type PagesAction =
  | { type: 'add'; page: MenuPage }
  | { type: 'remove'; id: string }
  | { type: 'turn'; id: string }
  /** To the place where `overId` is. */
  | { type: 'move'; id: string; overId: string }
  | { type: 'upload'; id: string; upload: PageUpload }
  /** Uploads that are of no use any more: each belongs to one import only. */
  | { type: 'forget-uploads' }
  | { type: 'clear' };

const WAITING: PageUpload = { status: 'waiting' };
const NEXT_TURN: Readonly<Record<Turn, Turn>> = { 0: 90, 90: 180, 180: 270, 270: 0 };

const change = (pages: readonly MenuPage[], id: string, by: (page: MenuPage) => MenuPage) =>
  pages.map((page) => (page.id === id ? by(page) : page));

export function pagesReducer(pages: readonly MenuPage[], action: PagesAction): readonly MenuPage[] {
  switch (action.type) {
    case 'add':
      return [...pages, action.page];
    case 'remove':
      return pages.filter(({ id }) => id !== action.id);
    case 'turn':
      // What was uploaded is not turned: the page is uploaded again.
      return change(pages, action.id, (page) =>
        page.source === 'photo' ? { ...page, turn: NEXT_TURN[page.turn], upload: WAITING } : page,
      );
    case 'move': {
      const from = pages.findIndex(({ id }) => id === action.id);
      const to = pages.findIndex(({ id }) => id === action.overId);
      const moved = pages[from];
      if (!moved || to < 0 || from === to) return pages;
      const rest = pages.filter(({ id }) => id !== action.id);
      return [...rest.slice(0, to), moved, ...rest.slice(to)];
    }
    case 'upload':
      return change(pages, action.id, (page) => ({ ...page, upload: action.upload }));
    case 'forget-uploads':
      return pages.map((page) => ({ ...page, upload: WAITING }));
    case 'clear':
      return [];
  }
}

export const pageTotal = (pages: readonly MenuPage[]): number =>
  pages.reduce((sum, page) => sum + page.count, 0);

/** The numbers each entry of the list has in the import: a CSV file can be pages 3 to 5. */
export function pageNumbers(pages: readonly MenuPage[]): { from: number; to: number }[] {
  let last = 0;
  return pages.map(({ count }) => {
    const from = last + 1;
    last += count;
    return { from, to: last };
  });
}

/** How much of the uploading is done, 0 to 1; a file being prepared is nearly there. */
export function uploadedFraction(pages: readonly MenuPage[]): number {
  if (pages.length === 0) return 0;
  const sum = pages.reduce((total, { upload }) => {
    if (upload.status === 'done') return total + 1;
    if (upload.status !== 'working') return total;
    return total + (upload.fraction ?? 1) * 0.9;
  }, 0);
  return sum / pages.length;
}

// ── Pictures ────────────────────────────────────────────────────────────────────────────────

/**
 * The longest edge and the largest area of a picture drawn in the browser. Safari on an iPhone draws
 * nothing on a canvas over about 16.7 million pixels. The worker keeps 2,576 px, so nothing it would
 * keep is lost.
 */
const MAX_DRAWN_EDGE = 4_096;
const MAX_DRAWN_AREA = 16_000_000;

const fitted = (width: number, height: number, scale: number) => ({
  width: Math.max(1, Math.round(width * scale)),
  height: Math.max(1, Math.round(height * scale)),
});

/** The canvas for a photo turned by `turn`: at its own size, unless a phone could not draw that. */
export function turnedSize(width: number, height: number, turn: Turn) {
  const scale = Math.min(
    1,
    MAX_DRAWN_EDGE / Math.max(width, height),
    Math.sqrt(MAX_DRAWN_AREA / (width * height)),
  );
  const drawn = fitted(width, height, scale);
  const sideways = turn === 90 || turn === 270;
  return {
    drawn,
    canvas: sideways ? { width: drawn.height, height: drawn.width } : drawn,
  };
}

/**
 * How much larger than its own size (72 dots an inch) a PDF's page is drawn: its long edge as the
 * worker keeps it, and more for a long narrow page whose print would be too small.
 */
export function pdfPageScale(width: number, height: number): number {
  return Math.min(
    Math.max(
      MENU_PAGE_MAX_EDGE / Math.max(width, height),
      MENU_PAGE_MIN_EDGE / Math.min(width, height),
    ),
    Math.sqrt(MAX_DRAWN_AREA / (width * height)),
  );
}

/** "menu.pdf" page 3 is uploaded as "menu 3.jpg". */
export function pdfPageName(name: string, page: number): string {
  const base = name
    .replace(/\.pdf$/i, '')
    .trim()
    .slice(0, 200);
  return `${base === '' ? 'menu' : base} ${String(page)}.jpg`;
}
