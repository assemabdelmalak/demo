import { type Browser, type Locator, type Page } from '@playwright/test';

import {
  API_URL,
  expectNoHorizontalScroll,
  format,
  localeOf,
  signUpOwner,
  text,
} from './console-helpers';
import { expect, test } from './fixtures';

/**
 * Menu → Import (P6-T03.a, ADR-076): a new owner puts the pages of a paper menu together, uploads them and
 * follows the reading, at 360 px in English and Arabic and on a tablet. The worker runs with the stand-in
 * (`AI_PROVIDER=mock`): no key, no request, no cost. Needs the API, the worker, storage and a Mailpit inbox.
 */

/** The worker's stand-in cannot read a CSV file with this in it (packages/ai/src/import/stand-in.ts). */
const UNREADABLE = 'stand-in: unreadable';

interface ImportPageView {
  id: string;
  filename: string | null;
  status: string;
  width: number | null;
  height: number | null;
}
interface CurrentImport {
  pagesLeft: number;
  import: { id: string; status: string; pages: ImportPageView[] } | null;
}

/** A photo drawn in the page, `left` and `right` in two colours so that a turn shows. */
async function photo(
  page: Page,
  name: string,
  { width = 1200, height = 900, left = '#c0392b', right = '#2456a6' } = {},
) {
  const base64 = await page.evaluate(
    async ({ width, height, left, right }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('no 2d context');
      context.fillStyle = left;
      context.fillRect(0, 0, width / 2, height);
      context.fillStyle = right;
      context.fillRect(width / 2, 0, width / 2, height);
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, 'image/jpeg', 0.9);
      });
      if (!blob) throw new Error('no JPEG');
      let binary = '';
      for (const byte of new Uint8Array(await blob.arrayBuffer())) {
        binary += String.fromCharCode(byte);
      }
      return btoa(binary);
    },
    { width, height, left, right },
  );
  return { name, mimeType: 'image/jpeg', buffer: Buffer.from(base64, 'base64') };
}

const csv = (name: string, rows: string[]) => ({
  name,
  mimeType: 'text/csv',
  buffer: Buffer.from(`name,price\n${rows.join('\n')}\n`),
});

/** A picture made small, as rows of [red, green, blue]. */
async function pixels(page: Page, picture: Buffer, width: number, height: number) {
  return page.evaluate(
    async ({ base64, width, height }) => {
      const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes]));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('no 2d context');
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, width, height);
      const { data } = context.getImageData(0, 0, width, height);
      return Array.from({ length: width * height }, (_, i) => [
        data[i * 4] ?? 0,
        data[i * 4 + 1] ?? 0,
        data[i * 4 + 2] ?? 0,
      ]);
    },
    { base64: picture.toString('base64'), width, height },
  );
}

/** How far two pictures are apart, 0 (the same) to 255. */
function distance(a: number[][], b: number[][]): number {
  const sum = a.reduce(
    (total, one, at) =>
      total + one.reduce((part, value, i) => part + Math.abs(value - (b[at]?.[i] ?? 0)), 0) / 3,
    0,
  );
  return sum / a.length;
}

/** A new owner with a restaurant, on its import page. */
async function openImport(page: Page, label: string): Promise<string> {
  const stamp = `${localeOf()}-${test.info().project.name.length}-${String(Date.now())}`;
  await signUpOwner(page, `E2E ${label} ${stamp}`);
  await page.getByLabel(text('createRestaurant.name'), { exact: true }).fill(`${label} ${stamp}`);
  await page
    .getByLabel(text('createRestaurant.slug'), { exact: true })
    .fill(`e2e-${label.toLowerCase()}-${stamp}`);
  await page.getByRole('button', { name: text('createRestaurant.submit') }).click();
  await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}\/settings$/);
  const rid = /\/r\/([0-9a-f-]{36})\//.exec(page.url())?.[1] ?? '';
  await page.goto(`/r/${rid}/menu`);
  await page.getByRole('link', { name: text('imports.link') }).click();
  await expect(page).toHaveURL(new RegExp(`/r/${rid}/menu/import$`));
  await expect(page.getByRole('heading', { name: text('imports.title'), level: 1 })).toBeVisible();
  return rid;
}

async function current(page: Page, rid: string): Promise<CurrentImport> {
  const answer = await page.request.get(`${API_URL}/v1/restaurants/${rid}/imports/current`);
  expect(answer.status()).toBe(200);
  return (await answer.json()) as CurrentImport;
}

/** The picture that was kept of a page, through its signed link. */
async function keptPicture(page: Page, rid: string, importId: string, pageId: string) {
  const link = await page.request.get(
    `${API_URL}/v1/restaurants/${rid}/imports/${importId}/pages/${pageId}/link`,
  );
  expect(link.status()).toBe(200);
  const { url } = (await link.json()) as { url: string };
  return (await page.request.get(url)).body();
}

/** Temporary: printed into the job's log, to be looked at (scripts/visual-references.mjs). */
async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(400);
  await page.screenshot({
    fullPage: true,
    path: `test-results/new-references/e2e/${test.info().project.name}-${name}.png`,
  });
}

const chooser = (page: Page) => page.locator('input[data-upload="choose"]');
const pageList = (page: Page) =>
  page.getByRole('list', { name: text('imports.compose.listLabel') });
const pageName = (number: number) => format('imports.compose.page', { number });
const inMenuOrder = (list: Locator) => list.locator('li bdi').allTextContents();
/** The button that starts, whatever number of pages it says. */
const startButton = (page: Page) =>
  page.getByRole('button', { name: new RegExp(`^${localeOf() === 'ar' ? 'اقرأ' : 'Read'} `) });
const read = (page: Page) => page.getByTestId('import-read');

async function fromMenu(page: Page, number: number, action: string): Promise<void> {
  await page
    .getByRole('button', {
      name: format('menu.categories.actions', { name: pageName(number) }),
      exact: true,
    })
    .click();
  await page.getByRole('menuitem', { name: text(action), exact: true }).click();
}

test.describe('importing a paper menu @smoke', () => {
  test('photos: order, turn and remove, then upload and read them', async ({
    page,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(180_000);
    allowFailedRequests(429);
    const rid = await openImport(page, 'Photos');

    // What happens to the photos is said before the first one.
    await expect(page.getByText(text('imports.note.ai'))).toBeVisible();
    await expect(page.getByText(text('imports.note.people'))).toBeVisible();
    await expect(startButton(page)).toBeHidden();
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    await shot(page, '1-start');

    // Files that cannot be used are named with what to do; the others are added all the same.
    await chooser(page).setInputFiles([
      await photo(page, 'mezza.jpg'),
      { name: 'IMG_7.HEIC', mimeType: 'image/heic', buffer: Buffer.from('not really a photo') },
      { name: 'menu.xlsx', mimeType: '', buffer: Buffer.from('not really a sheet') },
      await photo(page, 'tiny.jpg', { width: 700, height: 400 }),
      { name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not really a photo') },
      await photo(page, 'grills.jpg'),
      await photo(page, 'drinks.jpg'),
      await photo(page, 'kids.jpg'),
    ]);
    const list = pageList(page);
    await expect(list.locator('li')).toHaveCount(4);
    for (const [problem, name] of [
      ['heic', 'IMG_7.HEIC'],
      ['excel', 'menu.xlsx'],
      ['tooSmall', 'tiny.jpg'],
      ['unreadable', 'broken.jpg'],
    ] as const) {
      await expect(
        page.getByText(format(`imports.fileProblem.${problem}`, { name })),
      ).toBeVisible();
    }
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    await shot(page, '2-notes');
    await page.getByRole('button', { name: text('imports.fileProblem.dismiss') }).click();
    await expect(page.getByText(text('imports.fileProblem.title'))).toBeHidden();

    // Moved with the row's menu, and with the keyboard by its handle.
    expect(await inMenuOrder(list)).toEqual(['mezza.jpg', 'grills.jpg', 'drinks.jpg', 'kids.jpg']);
    await fromMenu(page, 1, 'menu.categories.moveDown');
    await expect
      .poll(() => inMenuOrder(list))
      .toEqual(['grills.jpg', 'mezza.jpg', 'drinks.jpg', 'kids.jpg']);
    const handle = page.getByRole('button', {
      name: format('menu.categories.drag', { name: pageName(3) }),
      exact: true,
    });
    await handle.focus();
    await page.keyboard.press('Space');
    await expect(handle).toHaveAttribute('aria-pressed', 'true');
    await expect(async () => {
      await page.keyboard.press('ArrowUp');
      await expect(page.locator('[id^="DndLiveRegion"]')).toContainText('2', { timeout: 500 });
    }).toPass();
    await page.keyboard.press('Space');
    await expect
      .poll(() => inMenuOrder(list))
      .toEqual(['grills.jpg', 'drinks.jpg', 'mezza.jpg', 'kids.jpg']);

    // Page 2 is turned to the right, page 4 goes.
    await page
      .getByRole('button', { name: format('imports.compose.turn', { name: pageName(2) }) })
      .click();
    await fromMenu(page, 4, 'imports.compose.remove');
    await expect(list.locator('li')).toHaveCount(3);

    // Leaving would lose the pages: the console asks first.
    await page.getByRole('link', { name: text('imports.back') }).click();
    await expect(page.getByText(text('unsaved.title'))).toBeVisible();
    await page.getByRole('button', { name: text('unsaved.keep') }).click();
    await expect(list.locator('li')).toHaveCount(3);

    await startButton(page).click();
    await expect(read(page)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(text('imports.progress.draft'))).toBeVisible();
    await expect(read(page).locator('li[data-page-status="done"]')).toHaveCount(3);
    await expect(read(page).getByRole('heading')).toBeFocused();
    await expectAccessible();
    await expectNoHorizontalScroll(page);

    // The API has the pages in that order, and the turned one upright: its left side is now on top.
    const { import: made } = await current(page, rid);
    expect(made?.status).toBe('needs_review');
    expect(made?.pages.map(({ filename }) => filename)).toEqual([
      'grills.jpg',
      'drinks.jpg',
      'mezza.jpg',
    ]);
    expect(made?.pages.map(({ width, height }) => [width, height])).toEqual([
      [1200, 900],
      [900, 1200],
      [1200, 900],
    ]);
    const kept = await keptPicture(page, rid, made?.id ?? '', made?.pages[1]?.id ?? '');
    const [top, bottom] = await pixels(page, kept, 1, 2);
    expect(top?.[0]).toBeGreaterThan(150);
    expect(bottom?.[2]).toBeGreaterThan(120);
    expect(bottom?.[0]).toBeLessThan(80);

    // The import is the server's: a reload shows the same.
    await page.reload();
    await expect(read(page).locator('li')).toHaveCount(3);

    // Discarded after a question; the page is ready for another menu.
    await page.getByRole('button', { name: text('imports.cancel.discard') }).click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await expectAccessible();
    await page.getByRole('button', { name: text('imports.cancel.confirm') }).click();
    await expect(chooser(page)).toBeAttached();
    await expect(read(page)).toBeHidden();
    await expect(pageList(page)).toBeHidden();
    expect((await current(page, rid)).import).toBeNull();
  });

  test('a PDF becomes page pictures in the browser, true to the file', async ({
    page,
    browser,
    allowFailedRequests,
  }) => {
    test.setTimeout(180_000);
    allowFailedRequests(429);
    const rid = await openImport(page, 'Pdf');
    const { pdf, pictures } = await menuPdf(browser);

    await chooser(page).setInputFiles([
      { name: 'Summer menu.pdf', mimeType: 'application/pdf', buffer: pdf },
      { name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a PDF') },
    ]);
    const list = pageList(page);
    await expect(list.locator('li')).toHaveCount(2, { timeout: 30_000 });
    await expect(
      page.getByText(format('imports.fileProblem.pdfUnreadable', { name: 'broken.pdf' })),
    ).toBeVisible();
    expect(await inMenuOrder(list)).toEqual(['Summer menu 1.jpg', 'Summer menu 2.jpg']);
    await shot(page, '5-pdf');

    await startButton(page).click();
    await expect(read(page)).toBeVisible({ timeout: 60_000 });
    const { import: made } = await current(page, rid);
    expect(made?.pages).toHaveLength(2);
    const white = Array.from({ length: 60 * 85 }, () => [255, 255, 255]);
    for (const [index, view] of (made?.pages ?? []).entries()) {
      expect(view.height).toBe(2576);
      const drawn = await pixels(
        page,
        await keptPicture(page, rid, made?.id ?? '', view.id),
        60,
        85,
      );
      const same = await pixels(page, pictures[index] ?? Buffer.alloc(0), 60, 85);
      const other = await pixels(page, pictures[1 - index] ?? Buffer.alloc(0), 60, 85);
      const apart = distance(drawn, same);
      expect(apart, `page ${String(index + 1)}`).toBeLessThan(4);
      // The comparison means something: an empty page and the other page are much further away.
      expect(distance(white, same)).toBeGreaterThan(4 * apart);
      expect(distance(other, same)).toBeGreaterThan(4 * apart);
    }
  });

  test('a lost connection and a page that cannot be read', async ({
    page,
    context,
    expectAccessible,
    allowFailedRequests,
    allowOffline,
  }) => {
    test.setTimeout(180_000);
    allowFailedRequests(429);
    allowOffline();
    const rid = await openImport(page, 'Trouble');
    await chooser(page).setInputFiles([
      await photo(page, 'one.jpg'),
      await photo(page, 'two.jpg'),
      await photo(page, 'three.jpg'),
      csv('extras.csv', [`${UNREADABLE},1`]),
    ]);
    const list = pageList(page);
    await expect(list.locator('li')).toHaveCount(4);

    // The connection goes after the first file has left the phone.
    let sent = 0;
    await page.route(/\/uploads\//, async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      sent += 1;
      return sent === 1 ? route.fallback() : route.abort('internetdisconnected');
    });
    await startButton(page).click();
    await expect(page.getByText(text('imports.compose.offline'))).toBeVisible({ timeout: 30_000 });
    await expect(list.locator('li[data-upload-status="done"]')).toHaveCount(1);
    await expect(list.locator('li[data-upload-status="waiting"]')).toHaveCount(3);
    await shot(page, '3-offline');
    expect((await current(page, rid)).import).toBeNull();
    await expectAccessible();

    // Back again: only the others are sent. Then it goes once more while the pages are read, which goes on
    // without this phone, and the page catches up by itself.
    await page.unroute(/\/uploads\//);
    let puts = 0;
    page.on('request', (request) => {
      if (request.method() === 'PUT' && request.url().includes('/uploads/')) puts += 1;
    });
    const started = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && response.url().endsWith(`/${rid}/imports`),
    );
    await page.getByRole('button', { name: text('imports.compose.retry'), exact: true }).click();
    expect((await started).status()).toBe(201);
    expect(puts).toBe(3);
    await expect(page.getByTestId('import-progress')).toBeVisible();
    await context.setOffline(true);
    await expect(page.getByText(text('imports.progress.offline'))).toBeVisible({ timeout: 20_000 });
    await shot(page, '6-reading');
    await context.setOffline(false);
    await expect(read(page)).toBeVisible({ timeout: 60_000 });

    // Three pages were read; the fourth says why not, and can be tried again.
    await expect(read(page).locator('li[data-page-status="done"]')).toHaveCount(3);
    const failed = read(page).locator('li[data-page-status="failed"]');
    await expect(failed).toContainText('extras.csv');
    await expect(failed).toContainText(text('imports.progress.tableUnreadable'));
    await shot(page, '4-read');
    await expectAccessible();
    await expectNoHorizontalScroll(page);
    const left = (await current(page, rid)).pagesLeft;
    await failed
      .getByRole('button', { name: format('imports.progress.againName', { name: pageName(4) }) })
      .click();
    await expect.poll(async () => (await current(page, rid)).pagesLeft).toBe(left - 1);
    await expect(failed).toBeVisible({ timeout: 60_000 });
    await expect(read(page).locator('li[data-page-status="done"]')).toHaveCount(3);

    await page.getByRole('button', { name: text('imports.cancel.discard') }).click();
    await page.getByRole('button', { name: text('imports.cancel.confirm') }).click();

    // Nothing could be read: why, and the pages are still there to try again.
    await chooser(page).setInputFiles(csv('only.csv', [`${UNREADABLE},1`]));
    await startButton(page).click();
    await expect(page.getByText(text('imports.failure.no_page_read'))).toBeVisible({
      timeout: 60_000,
    });
    expect(await inMenuOrder(list)).toEqual(['only.csv']);
    await expect(startButton(page)).toBeEnabled();

    // AI is switched off meanwhile: said at the start, with the other way to add dishes.
    await page.route(/\/imports(\/current)?$/, async (route) => {
      if (route.request().method() === 'POST') {
        return route.fulfill({
          status: 409,
          contentType: 'application/problem+json',
          headers: {
            'access-control-allow-origin': new URL(page.url()).origin,
            'access-control-allow-credentials': 'true',
          },
          json: { type: 'about:blank', title: 'AI', status: 409, code: 'AI_DISABLED' },
        });
      }
      const response = await route.fetch();
      return route.fulfill({
        response,
        json: { ...((await response.json()) as object), aiOn: false },
      });
    });
    allowFailedRequests(409);
    await startButton(page).click();
    await expect(page.getByText(text('imports.failure.ai_off'))).toBeVisible();
    await expect(page.getByRole('link', { name: text('imports.byHand') })).toBeVisible();
    await expect(chooser(page)).toBeHidden();
  });
});

/** A real PDF of two pages, Arabic and prices on the first, and how each page looks. */
async function menuPdf(browser: Browser): Promise<{ pdf: Buffer; pictures: Buffer[] }> {
  // A4 at 96 dots an inch.
  const context = await browser.newContext({ viewport: { width: 794, height: 1123 } });
  try {
    const page = await context.newPage();
    const row = (en: string, ar: string, price: string) =>
      `<p><span>${en}</span><b>${price}</b><span dir="rtl" lang="ar">${ar}</span></p>`;
    await page.setContent(`<!doctype html><style>
      @page { size: A4; margin: 0 }
      * { margin: 0; box-sizing: border-box }
      section { width: 794px; height: 1122px; padding: 60px; overflow: hidden; break-after: page }
      section:last-child { break-after: auto }
      h1 { font: 700 72px sans-serif; padding: 24px; color: #fff; background: #7a2e1d }
      p { display: flex; justify-content: space-between; font: 600 34px sans-serif; padding: 22px 0 }
      #two { background: linear-gradient(160deg, #1f3d2b, #d9b36c); }
      #two h1 { background: #10241a; margin-top: 600px }
      </style>
      <section id="one"><h1>Mezza مازة</h1>
        ${row('Hummus', 'حمّص', '4.50')}${row('Moutabal', 'متبّل', '5.00')}
        ${row('Fattoush', 'فتّوش', '6.00')}${row('Tabbouleh', 'تبّولة', '٥٫٥٠')}
        ${row('Labneh', 'لبنة', '450,000')}${row('Vine leaves', 'ورق عنب', '5.50')}</section>
      <section id="two"><h1>Drinks</h1>${row('Ayran', 'عيران', '2.00')}</section>`);
    const pictures = [
      await page.locator('#one').screenshot(),
      await page.locator('#two').screenshot(),
    ];
    const pdf = await page.pdf({ printBackground: true, preferCSSPageSize: true });
    return { pdf, pictures };
  } finally {
    await context.close();
  }
}
