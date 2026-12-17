import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
  type TestInfo,
} from '@playwright/test';

import { API_URL, localeOf, signUpOwner } from './console-helpers';
import { dinerText } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * The diner's dish rows, sold-out and closed states, and footer (P3-T02.c, ADR-050) in English
 * and Arabic at phone width. One owner per project builds a restaurant through the API: a cover,
 * three dish photos, tag icons, a sold-out dish and a breakfast category that is never open
 * during the test. Pictures of both layouts are compared with references made on CI's Linux
 * machine; where one is missing, the run keeps its picture and CI prints it into the job's log,
 * from which `scripts/visual-references.mjs` saves it (docs/HANDOFF.md §6).
 */

const CONSOLE_URL = process.env.E2E_CONSOLE_URL ?? 'http://localhost:3001';
const NAME = { en: 'Rows Kitchen', ar: 'مطبخ الصفوف' } as const;
const BREAKFAST = { en: 'Breakfast', ar: 'فطور' } as const;
const STARTERS = { en: 'Starters', ar: 'مقبلات' } as const;
const GRILLS = { en: 'Grills', ar: 'مشاوي' } as const;
/** A minute a day: the category is closed whenever the test runs (unless at 04:00 Beirut). */
const NEVER_NOW = [{ days: [0, 1, 2, 3, 4, 5, 6], from: '04:00', to: '04:01' }];

interface World {
  owner: BrowserContext;
  ownerPage: Page;
  api: APIRequestContext;
  restaurantId: string;
  slug: string;
  breakfastId: string;
  startersId: string;
}

let world: World;

async function write<T>(method: 'post' | 'patch', path: string, data?: unknown): Promise<T> {
  const response = await world.api[method](`${API_URL}${path}`, {
    headers: { origin: new URL(CONSOLE_URL).origin, 'idempotency-key': randomUUID() },
    ...(data === undefined ? {} : { data }),
  });
  expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}

/** A JPEG drawn in the owner's browser: a plate on a table, the same bytes on every run. */
async function photo(width: number, height: number, hue: number): Promise<Buffer> {
  const base64 = await world.ownerPage.evaluate(
    async ([w, h, tint]) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('no 2d context');
      context.fillStyle = `hsl(${String(tint)} 45% 40%)`;
      context.fillRect(0, 0, w, h);
      context.fillStyle = '#f4efe6';
      context.beginPath();
      context.arc(w / 2, h / 2, Math.min(w, h) * 0.38, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = `hsl(${String(tint + 30)} 60% 55%)`;
      context.beginPath();
      context.arc(w / 2, h / 2, Math.min(w, h) * 0.24, 0, Math.PI * 2);
      context.fill();
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, 'image/jpeg', 0.9);
      });
      if (!blob) throw new Error('no JPEG');
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary);
    },
    [width, height, hue] as const,
  );
  return Buffer.from(base64, 'base64');
}

/** Uploads a photo as the console does (presign, PUT, complete) and waits for the worker. */
async function upload(bytes: Buffer, filename: string): Promise<string> {
  const presigned = await write<{
    assetId: string;
    uploadUrl: string;
    headers: Record<string, string>;
  }>('post', '/v1/assets/presign', {
    kind: 'image',
    mime: 'image/jpeg',
    bytes: bytes.length,
    filename,
  });
  const put = await world.api.put(presigned.uploadUrl, { headers: presigned.headers, data: bytes });
  expect(put.ok(), `upload ${filename}: ${String(put.status())}`).toBe(true);
  await write('post', `/v1/assets/${presigned.assetId}/complete`);
  await expect
    .poll(
      async () => {
        const response = await world.api.get(`${API_URL}/v1/assets/${presigned.assetId}`, {
          headers: { origin: new URL(CONSOLE_URL).origin },
        });
        return ((await response.json()) as { status: string }).status;
      },
      { timeout: 60_000 },
    )
    .toBe('ready');
  return presigned.assetId;
}

async function buildWorld(browser: Browser): Promise<void> {
  const locale = localeOf();
  const owner = await browser.newContext({ baseURL: CONSOLE_URL, locale: 'en-US' });
  const ownerPage = await owner.newPage();
  const stamp = `${locale}-${String(Date.now())}`;
  await signUpOwner(ownerPage, `E2E Rows ${stamp}`);
  world = { owner, ownerPage, api: owner.request } as World;

  const slug = `e2e-rows-${stamp}`;
  const { id: rid } = await write<{ id: string }>('post', '/v1/restaurants', { name: NAME, slug });
  const cover = await upload(await photo(1600, 900, 25), 'cover.jpg');
  await write('patch', `/v1/restaurants/${rid}`, {
    coverAssetId: cover,
    defaultLocale: 'en',
    enabledLocales: ['en', 'ar'],
  });

  const category = async (name: { en: string; ar: string }, schedule?: unknown) =>
    (
      await write<{ id: string }>('post', `/v1/restaurants/${rid}/categories`, {
        name,
        ...(schedule ? { availabilitySchedule: schedule } : {}),
      })
    ).id;
  const dish = async (categoryId: string, fields: Record<string, unknown>) =>
    (
      await write<{ id: string }>('post', `/v1/restaurants/${rid}/items`, {
        categoryId,
        ...fields,
      })
    ).id;

  const breakfastId = await category(BREAKFAST, NEVER_NOW);
  await dish(breakfastId, {
    name: { en: 'Manakish', ar: 'مناقيش' },
    basePriceMinor: 300,
  });
  const startersId = await category(STARTERS);
  await dish(startersId, {
    name: { en: 'Hummus', ar: 'حمص' },
    description: {
      en: 'Chickpeas whipped with tahini, lemon and garlic, finished with olive oil and paprika.',
      ar: 'حمص مهروس مع الطحينة والليمون والثوم، مع زيت الزيتون والفلفل الأحمر.',
    },
    basePriceMinor: 600,
    imageAssetId: await upload(await photo(800, 800, 40), 'hummus.jpg'),
    dietTags: ['vegan'],
    itemTags: ['chef_pick'],
  });
  await dish(startersId, {
    name: { en: 'Spicy potatoes', ar: 'بطاطا حرة' },
    description: {
      en: 'Fried potatoes with chilli and coriander.',
      ar: 'بطاطا مقلية مع الفلفل والكزبرة.',
    },
    basePriceMinor: 450,
    imageAssetId: await upload(await photo(800, 600, 10), 'potatoes.jpg'),
    spiceLevel: 2,
  });
  const fattoush = await dish(startersId, {
    name: { en: 'Fattoush', ar: 'فتوش' },
    description: { en: 'Garden salad with toasted bread.', ar: 'سلطة مع خبز مقرمش.' },
    basePriceMinor: 500,
  });
  const grillsId = await category(GRILLS);
  await dish(grillsId, {
    name: { en: 'Mixed grill', ar: 'مشاوي مشكلة' },
    basePriceMinor: 1800,
    imageAssetId: await upload(await photo(900, 600, 200), 'grill.jpg'),
  });
  await dish(grillsId, {
    name: { en: 'Shish taouk', ar: 'شيش طاووق' },
    basePriceMinor: 1200,
  });
  await write('post', `/v1/restaurants/${rid}/menu/publish`, {});
  // Sold out today (86): live, no publish needed (ADR-049).
  await write('patch', `/v1/restaurants/${rid}/items/${fattoush}/availability`, {
    isAvailable: false,
  });
  Object.assign(world, { restaurantId: rid, slug, breakfastId, startersId });
}

/** Loads every picture on the page, lazy ones too, so a picture of the page is complete. */
async function loadPictures(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const images = Array.from(document.images);
    for (const image of images) image.loading = 'eager';
    await Promise.all(
      images.map((image) =>
        image.complete
          ? Promise.resolve()
          : new Promise((resolve) => {
              image.addEventListener('load', resolve, { once: true });
              image.addEventListener('error', resolve, { once: true });
            }),
      ),
    );
    await document.fonts.ready;
    window.scrollTo(0, 0);
  });
}

/**
 * Compares the whole page at 360 px with its reference. References are made on CI's Linux
 * machine only: where one is missing, the picture goes to `test-results/new-references/` for CI
 * to print, and the comparison is skipped.
 */
async function matchesReference(page: Page, name: string, testInfo: TestInfo): Promise<void> {
  const options = {
    fullPage: true,
    scale: 'css' as const,
    animations: 'disabled' as const,
    caret: 'hide' as const,
  };
  const reference = testInfo.snapshotPath(name, { kind: 'screenshot' });
  if (existsSync(reference)) {
    await expect(page).toHaveScreenshot(name, { ...options, maxDiffPixelRatio: 0.01 });
    return;
  }
  const picture = await page.screenshot(options);
  const relative = path.relative(process.cwd(), reference);
  testInfo.annotations.push({ type: 'missing reference', description: relative });
  const copy = path.join('test-results', 'new-references', relative);
  mkdirSync(path.dirname(copy), { recursive: true });
  writeFileSync(copy, picture);
}

test.describe.serial('diner dish rows, sold-out and closed states, footer @smoke', () => {
  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(240_000);
    await buildWorld(browser);
  });

  test.afterAll(async () => {
    await world.owner.close();
  });

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
  });

  // The diner pages share the API's anonymous rate limit in CI, so each test opens few pages.
  test('one list: rows with tags and photos, a sold-out dish, a closed category, the footer', async ({
    page,
    expectAccessible,
  }, testInfo) => {
    const locale = localeOf();
    // Layout shift while the fonts and pictures arrive, from the first paint (CLS < 0.05).
    await page.addInitScript(() => {
      const scope = window as unknown as { layoutShift: number };
      scope.layoutShift = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as (PerformanceEntry & {
          value: number;
          hadRecentInput: boolean;
        })[]) {
          if (!entry.hadRecentInput) scope.layoutShift += entry.value;
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    await page.goto(`/r/${world.slug}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(NAME[locale]);

    const rows = page.getByTestId('menu-dish');
    await expect(rows).toHaveCount(5);
    const hummus = rows.filter({ hasText: locale === 'ar' ? 'حمص' : 'Hummus' });
    const tags = hummus.getByTestId('dish-tags').getByRole('listitem');
    await expect(tags).toHaveCount(2);
    await expect(hummus.locator('[data-tag="vegan"]')).toHaveText(dinerText('menu.dish.vegan'));
    await expect(hummus.locator('[data-tag="chef-pick"]')).toHaveText(
      dinerText('menu.dish.chefPick'),
    );
    await expect(hummus.locator('img')).toHaveCount(1);
    const potatoes = rows.filter({ hasText: locale === 'ar' ? 'بطاطا حرة' : 'Spicy potatoes' });
    await expect(potatoes.locator('[data-tag="spice"]')).toHaveAttribute('data-level', '2');
    // The dish name is still the link to its page.
    await expect(hummus.getByRole('link')).toHaveAttribute('href', /\/r\/.+\/d\/.+$/);

    // Sold out: in place, with its chip; no empty box where there is no photo.
    const fattoush = rows.filter({ hasText: locale === 'ar' ? 'فتوش' : 'Fattoush' });
    await expect(fattoush).toHaveAttribute('data-state', 'soldOut');
    await expect(fattoush.getByTestId('dish-unavailable')).toHaveText(
      dinerText('menu.dish.soldOut'),
    );
    await expect(fattoush.locator('img')).toHaveCount(0);

    // Breakfast is closed by its schedule: its hours instead of its dishes.
    const breakfast = page.locator(`#category-${world.breakfastId}`);
    await expect(breakfast.getByTestId('category-closed')).toContainText(
      dinerText('menu.closed.title'),
    );
    await expect(breakfast.getByTestId('category-closed')).toContainText('04:00');
    await expect(breakfast.getByTestId('menu-dish')).toHaveCount(0);

    // The footer: the allergen notice, the rate, the two pages and the small print.
    const footer = page.getByTestId('menu-footer');
    await expect(footer).toContainText(dinerText('allergens.footer'));
    await expect(footer.getByTestId('rate-disclosure')).toBeVisible();
    await expect(footer).toContainText(dinerText('menu.footer.poweredBy'));

    await expectAccessible();
    await loadPictures(page);
    await page.waitForTimeout(500);
    const shift = await page.evaluate(
      () => (window as unknown as { layoutShift: number }).layoutShift,
    );
    expect(shift).toBeLessThan(0.05);
    await matchesReference(page, 'menu-list.png', testInfo);

    // The allergen notice page, from the footer.
    await footer.getByRole('link', { name: dinerText('menu.footer.allergenNotice') }).click();
    await expect(page).toHaveURL(/\/allergen-notice$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      dinerText('allergenNotice.title'),
    );
    await expectAccessible();
  });

  test('the privacy page opens from the footer', async ({ page, expectAccessible }) => {
    await page.goto('/privacy');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(dinerText('privacy.title'));
    await expect(page.getByTestId('privacy')).toBeVisible();
    await expectAccessible();
  });

  test('one category at a time: the first open category opens, a closed one shows its hours', async ({
    page,
    expectAccessible,
  }, testInfo) => {
    await write('patch', `/v1/restaurants/${world.restaurantId}`, { menuLayout: 'category' });
    await write('post', `/v1/restaurants/${world.restaurantId}/menu/publish`, {});
    await page.goto(`/r/${world.slug}`);
    await expect(page.locator('[data-layout="category"]')).toBeVisible();
    // Breakfast comes first but is closed, so Starters opens.
    await expect(page.locator(`#category-${world.startersId}`)).toBeVisible();
    await expect(page.getByTestId('menu-dish')).toHaveCount(3);
    await expect(page.getByTestId('category-closed')).toHaveCount(0);
    await expectAccessible();
    await loadPictures(page);
    await matchesReference(page, 'menu-category.png', testInfo);

    await page
      .getByTestId('category-tabs')
      .getByRole('link', { name: BREAKFAST[localeOf()] })
      .click();
    await expect(page).toHaveURL(new RegExp(`c=${world.breakfastId}`));
    await expect(page.getByTestId('category-closed')).toBeVisible();
    await expect(page.getByTestId('menu-dish')).toHaveCount(0);
  });

  test("the restaurant's own language is the default, and a chosen language wins", async ({
    browser,
  }, testInfo) => {
    await write('patch', `/v1/restaurants/${world.restaurantId}`, { defaultLocale: 'ar' });
    await write('post', `/v1/restaurants/${world.restaurantId}/menu/publish`, {});
    const arabic = testInfo.project.name === 'mobile-ar';
    // A diner with no language chosen gets Arabic; one who chose English keeps it.
    const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    if (arabic) {
      await context.addCookies([
        { name: 'NEXT_LOCALE', value: 'en', url: testInfo.project.use.baseURL ?? '' },
      ]);
    }
    const page = await context.newPage();
    await page.goto(`/r/${world.slug}`);
    await expect(page.locator('html')).toHaveAttribute('lang', arabic ? 'en' : 'ar');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(arabic ? NAME.en : NAME.ar);
    await context.close();
  });
});
