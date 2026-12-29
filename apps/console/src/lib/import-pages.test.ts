import { describe, expect, it } from 'vitest';

import { MENU_PAGE_MAX_EDGE, MENU_PAGE_MIN_EDGE } from '@radd/shared';

import {
  csvPageCount,
  type MenuPage,
  menuFileKind,
  pageNumbers,
  type PagesAction,
  pagesReducer,
  pageTotal,
  pdfPageName,
  pdfPageScale,
  pictureProblem,
  turnedSize,
  uploadedFraction,
} from './import-pages';

const MB = 1024 * 1024;
const page = (id: string, more: Partial<MenuPage> = {}): MenuPage => ({
  id,
  source: 'photo',
  file: new Blob(['x']),
  filename: `${id}.jpg`,
  count: 1,
  turn: 0,
  thumb: `blob:${id}`,
  upload: { status: 'waiting' },
  ...more,
});
const table = (id: string, count: number) => page(id, { source: 'table', count, thumb: null });
const ids = (pages: readonly MenuPage[]) => pages.map(({ id }) => id).join('');
const after = (pages: readonly MenuPage[], ...actions: PagesAction[]) =>
  actions.reduce<readonly MenuPage[]>(pagesReducer, pages);

describe('what a chosen file is', () => {
  const file = (name: string, type: string, size = 1000) => ({ name, type, size });
  it.each([
    [file('IMG_1.jpg', 'image/jpeg'), { kind: 'photo' }],
    [file('page.webp', ''), { kind: 'photo' }],
    [file('Menu.PDF', 'application/pdf'), { kind: 'pdf' }],
    [file('menu.pdf', ''), { kind: 'pdf' }],
    // Windows with Excel says this of a CSV file.
    [file('menu.csv', 'application/vnd.ms-excel'), { kind: 'table' }],
    [file('IMG_1.HEIC', 'image/heic'), { problem: 'heic' }],
    [
      file('menu.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
      { problem: 'excel' },
    ],
    [file('menu.xls', 'application/vnd.ms-excel'), { problem: 'excel' }],
    [file('menu.docx', 'application/msword'), { problem: 'type' }],
    [file('film.mp4', 'video/mp4'), { problem: 'type' }],
    [file('IMG_1.jpg', 'image/jpeg', 0), { problem: 'empty' }],
    [file('IMG_1.jpg', 'image/jpeg', 10 * MB), { kind: 'photo' }],
    [file('IMG_1.jpg', 'image/jpeg', 10 * MB + 1), { problem: 'tooLarge', limitMb: 10 }],
    [file('menu.pdf', 'application/pdf', 20 * MB + 1), { problem: 'tooLarge', limitMb: 20 }],
    [file('menu.csv', 'text/csv', 5 * MB + 1), { problem: 'tooLarge', limitMb: 5 }],
  ])('%o', (chosen, expected) => {
    expect(menuFileKind(chosen)).toEqual(expected);
  });

  it('refuses a picture that the worker would refuse', () => {
    expect(pictureProblem({ width: MENU_PAGE_MIN_EDGE, height: 4000 })).toBeNull();
    expect(pictureProblem({ width: 4000, height: MENU_PAGE_MIN_EDGE - 1 })).toBe('tooSmall');
    expect(pictureProblem({ width: 20_000, height: 6_000 })).toBe('tooManyPixels');
  });

  it('counts the pages of a CSV file as the worker does', () => {
    const rows = (count: number) =>
      new TextEncoder().encode(
        `name,price\n${Array.from({ length: count }, (_, i) => `Dish ${String(i)},4.50`).join('\n')}`,
      );
    expect(csvPageCount(rows(100))).toBe(1);
    expect(csvPageCount(rows(101))).toBe(2);
    expect(csvPageCount(new Uint8Array())).toBeNull();
  });
});

describe('the list of pages', () => {
  const abcd = [page('a'), page('b'), page('c'), page('d')];

  it('moves a page to where another one is, up and down', () => {
    expect(ids(after(abcd, { type: 'move', id: 'a', overId: 'c' }))).toBe('bcad');
    expect(ids(after(abcd, { type: 'move', id: 'd', overId: 'b' }))).toBe('adbc');
    expect(ids(after(abcd, { type: 'move', id: 'a', overId: 'b' }))).toBe('bacd');
    expect(ids(after(abcd, { type: 'move', id: 'd', overId: 'd' }))).toBe('abcd');
    expect(ids(after(abcd, { type: 'move', id: 'gone', overId: 'b' }))).toBe('abcd');
    expect(ids(after(abcd, { type: 'move', id: 'a', overId: 'gone' }))).toBe('abcd');
  });

  it('adds at the end, removes, and clears', () => {
    expect(ids(after(abcd, { type: 'add', page: page('e') }, { type: 'remove', id: 'b' }))).toBe(
      'acde',
    );
    expect(after(abcd, { type: 'clear' })).toEqual([]);
  });

  it('turns a photo a quarter to the right each time, and has it uploaded again', () => {
    const done = [page('a', { upload: { status: 'done', assetId: '1' } }), table('t', 1)];
    const once = after(done, { type: 'turn', id: 'a' });
    expect(once[0]).toMatchObject({ turn: 90, upload: { status: 'waiting' } });
    const turn = { type: 'turn', id: 'a' } as const;
    expect(after(once, turn)[0]?.turn).toBe(180);
    expect(after(once, turn, turn)[0]?.turn).toBe(270);
    expect(after(once, turn, turn, turn)[0]?.turn).toBe(0);
    // A CSV file has no picture.
    expect(after(done, { type: 'turn', id: 't' })[1]).toEqual(done[1]);
  });

  it('forgets every upload once an import has them', () => {
    const pages = after(abcd, {
      type: 'upload',
      id: 'b',
      upload: { status: 'done', assetId: '1' },
    });
    expect(pages[1]?.upload.status).toBe('done');
    expect(after(pages, { type: 'forget-uploads' })).toEqual(abcd);
  });

  it('numbers pages as the import will', () => {
    const pages = [page('a'), table('t', 3), page('b')];
    expect(pageTotal(pages)).toBe(5);
    expect(pageNumbers(pages)).toEqual([
      { from: 1, to: 1 },
      { from: 2, to: 4 },
      { from: 5, to: 5 },
    ]);
  });

  it('says how much is uploaded, and all of it only when it is', () => {
    expect(uploadedFraction([])).toBe(0);
    const at = (upload: MenuPage['upload']) => page('x', { upload });
    const done = at({ status: 'done', assetId: '1' });
    expect(uploadedFraction([done, at({ status: 'waiting' })])).toBe(0.5);
    expect(uploadedFraction([at({ status: 'working', fraction: 0.5 })])).toBeCloseTo(0.45);
    expect(uploadedFraction([done, at({ status: 'working', fraction: null })])).toBeLessThan(1);
    expect(uploadedFraction([done, done])).toBe(1);
  });
});

describe('sizes of drawn pictures', () => {
  it('turns a phone photo at its own size', () => {
    expect(turnedSize(4000, 3000, 90)).toEqual({
      drawn: { width: 4000, height: 3000 },
      canvas: { width: 3000, height: 4000 },
    });
    expect(turnedSize(4000, 3000, 180).canvas).toEqual({ width: 4000, height: 3000 });
  });

  it.each([
    [8064, 6048],
    [12_000, 9_000],
    [1_000, 30_000],
    [9_000, 9_000],
  ])('keeps a %i × %i photo within what an iPhone can draw', (width, height) => {
    const { canvas, drawn } = turnedSize(width, height, 270);
    expect(canvas).toEqual({ width: drawn.height, height: drawn.width });
    expect(canvas.width * canvas.height).toBeLessThanOrEqual(16_100_000);
    expect(drawn.width / drawn.height).toBeCloseTo(width / height, 1);
    // Never less than the worker keeps.
    expect(Math.max(canvas.width, canvas.height)).toBeGreaterThanOrEqual(MENU_PAGE_MAX_EDGE);
  });

  it('draws a PDF page as large as the worker keeps it', () => {
    // A4 in points.
    expect(Math.round(842 * pdfPageScale(595, 842))).toBe(MENU_PAGE_MAX_EDGE);
    // A long narrow list: wide enough to read.
    expect(Math.round(200 * pdfPageScale(200, 1200))).toBe(MENU_PAGE_MIN_EDGE);
    // A poster is drawn smaller, a business card larger.
    expect(pdfPageScale(3000, 4000)).toBeLessThan(1);
    expect(pdfPageScale(240, 150)).toBeGreaterThan(10);
  });

  it('names the pages of a PDF after it', () => {
    expect(pdfPageName('Summer menu.PDF', 3)).toBe('Summer menu 3.jpg');
    expect(pdfPageName('.pdf', 1)).toBe('menu 1.jpg');
    expect(pdfPageName(`${'م'.repeat(300)}.pdf`, 30).length).toBeLessThanOrEqual(255);
  });
});
