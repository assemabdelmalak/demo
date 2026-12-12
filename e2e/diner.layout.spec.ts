import { randomUUID } from 'node:crypto';

import { type APIRequestContext, type Browser, type BrowserContext } from '@playwright/test';

import { API_URL, localeOf, signUpOwner } from './console-helpers';
import { dinerText } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * The diner's menu page (P3-T02.b, ADR-050) in English and Arabic at phone width: the
 * restaurant's theme, the header, the sticky category tabs, and both of the owner's layouts. One
 * list: the tabs jump to a category and follow the scroll. One category at a time: the tabs
 * switch the category, which the address keeps through the back button, a reload and a visit
 * with no JavaScript. One owner per project builds a three-category restaurant through the API.
 */

const CONSOLE_URL = process.env.E2E_CONSOLE_URL ?? 'http://localhost:3001';

const CATEGORIES = [
  { en: 'Mezze', ar: 'مازة' },
  { en: 'Grills', ar: 'مشاوي' },
  { en: 'Sweets', ar: 'حلويات' },
] as const;
const DISHES_PER_CATEGORY = 6;

interface World {
  owner: BrowserContext;
  api: APIRequestContext;
  restaurantId: string;
  slug: string;
  name: string;
  qrToken: string;
  categories: { id: string; name: string }[];
}

let world: World;

/** The nth category of the world, by menu order. */
function category(index: number): World['categories'][number] {
  const found = world.categories[index];
  if (!found) throw new Error(`no category ${String(index)}`);
  return found;
}

async function write<T>(method: 'post' | 'patch', path: string, data?: unknown): Promise<T> {
  const response = await world.api[method](`${API_URL}${path}`, {
    headers: { origin: new URL(CONSOLE_URL).origin, 'idempotency-key': randomUUID() },
    ...(data === undefined ? {} : { data }),
  });
  expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}

async function buildWorld(browser: Browser): Promise<void> {
  const locale = localeOf();
  const owner = await browser.newContext({ baseURL: CONSOLE_URL, locale: 'en-US' });
  if (locale === 'ar') {
    await owner.addCookies([
      { name: 'NEXT_LOCALE', value: 'ar', domain: new URL(CONSOLE_URL).hostname, path: '/' },
    ]);
  }
  const page = await owner.newPage();
  const stamp = `${locale}-${String(Date.now())}`;
  await signUpOwner(page, `E2E Layout ${stamp}`);
  world = { owner, api: owner.request } as World;

  const name = `Layout ${stamp}`;
  const slug = `e2e-layout-${stamp}`;
  const { id: rid } = await write<{ id: string }>('post', '/v1/restaurants', {
    name: { en: name, ar: name },
    slug,
  });
  // Rooftop, the dark preset, and both languages, so the switch shows in both projects.
  await write('patch', `/v1/restaurants/${rid}`, {
    theme: { preset: 'rooftop' },
    defaultLocale: 'en',
    enabledLocales: ['en', 'ar'],
  });
  const categories: World['categories'] = [];
  for (const category of CATEGORIES) {
    const { id } = await write<{ id: string }>('post', `/v1/restaurants/${rid}/categories`, {
      name: category,
    });
    categories.push({ id, name: category[locale] });
    for (let n = 1; n <= DISHES_PER_CATEGORY; n += 1) {
      await write('post', `/v1/restaurants/${rid}/items`, {
        categoryId: id,
        name: { en: `${category.en} ${String(n)}`, ar: `${category.ar} ${String(n)}` },
        description: { en: 'A dish with a line about it.', ar: 'طبق مع سطر عنه.' },
        basePriceMinor: 400 + n * 50,
      });
    }
  }
  await write('post', `/v1/restaurants/${rid}/menu/publish`, {});
  const table = await write<{ qrToken: string }>('post', `/v1/restaurants/${rid}/tables`, {
    label: '4',
  });
  Object.assign(world, { restaurantId: rid, slug, name, qrToken: table.qrToken, categories });
}

test.describe.serial('diner menu page and layouts @smoke', () => {
  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(240_000);
    await buildWorld(browser);
  });

  test.afterAll(async () => {
    await world.owner.close();
  });

  test("the page wears the restaurant's theme, Rooftop being dark", async ({
    page,
    expectAccessible,
  }) => {
    await page.goto(`/r/${world.slug}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(world.name);
    await expect(page.locator('[data-preset="rooftop"]')).toHaveAttribute(
      'data-color-scheme',
      'dark',
    );
    await expect(page.getByRole('group', { name: dinerText('language.label') })).toBeVisible();
    await expectAccessible();
  });

  test('one list: every category shows, and a tab jumps to its category', async ({
    page,
    expectAccessible,
  }) => {
    await page.goto(`/r/${world.slug}`);
    await expect(page.locator('[data-layout="list"]')).toBeVisible();
    await expect(page.getByTestId('menu-category')).toHaveCount(CATEGORIES.length);
    await expect(page.getByTestId('menu-dish')).toHaveCount(
      CATEGORIES.length * DISHES_PER_CATEGORY,
    );
    const tabs = page.getByTestId('category-tabs');
    const first = category(0);
    const last = category(2);
    await expect(tabs.getByRole('link', { name: first.name })).toHaveAttribute(
      'aria-current',
      'true',
    );
    // Checked at the top of the page: further down, the sticky tabs cover part of whichever
    // dish row is passing under them, and axe then measures that row's link as too small.
    await expectAccessible();
    await tabs.getByRole('link', { name: last.name }).click();
    await expect(page).toHaveURL(new RegExp(`#category-${last.id}$`));
    await expect(page.getByRole('heading', { level: 2, name: last.name })).toBeInViewport();
    await expect(tabs.getByRole('link', { name: last.name })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await expect(tabs.getByRole('link', { name: first.name })).not.toHaveAttribute(
      'aria-current',
      'true',
    );
    // The tabs stay at the top of the screen while the menu scrolls under them.
    const box = await tabs.boundingBox();
    expect(Math.round(box?.y ?? -1)).toBe(0);
  });

  test('one list: the underline follows the scroll', async ({ page }) => {
    await page.goto(`/r/${world.slug}`);
    const tabs = page.getByTestId('category-tabs');
    const first = category(0);
    const second = category(1);
    await page.getByRole('heading', { level: 2, name: second.name }).evaluate((heading) => {
      heading.scrollIntoView({ block: 'start' });
    });
    await expect(tabs.getByRole('link', { name: second.name })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await page.evaluate(() => {
      window.scrollTo(0, 0);
    });
    await expect(tabs.getByRole('link', { name: first.name })).toHaveAttribute(
      'aria-current',
      'true',
    );
  });

  test('every tab is a 44 px tap target, and the tabs work by keyboard', async ({ page }) => {
    await page.goto(`/r/${world.slug}`);
    const links = page.getByTestId('category-tabs').getByRole('link');
    await expect(links).toHaveCount(CATEGORIES.length);
    for (const link of await links.all()) {
      expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
    const last = category(2);
    await links.last().focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`#category-${last.id}$`));
  });

  test('one category at a time: a tab shows its category, kept by the address', async ({
    page,
    expectAccessible,
  }) => {
    await write('patch', `/v1/restaurants/${world.restaurantId}`, { menuLayout: 'category' });
    // Like every setting but the rate, diners see the layout once it is published (ADR-050).
    await page.goto(`/r/${world.slug}`);
    await expect(page.locator('[data-layout="list"]')).toBeVisible();
    await write('post', `/v1/restaurants/${world.restaurantId}/menu/publish`, {});
    await page.reload();
    await expect(page.locator('[data-layout="category"]')).toBeVisible();

    const first = category(0);
    const second = category(1);
    const tabs = page.getByTestId('category-tabs');
    const shown = page.getByTestId('menu-category');
    // The first category opens.
    await expect(shown).toHaveCount(1);
    await expect(shown.getByRole('heading', { level: 2 })).toHaveText(first.name);
    await expect(page.getByTestId('menu-dish')).toHaveCount(DISHES_PER_CATEGORY);
    await expect(tabs.getByRole('link', { name: first.name })).toHaveAttribute(
      'aria-current',
      'page',
    );

    await tabs.getByRole('link', { name: second.name }).click();
    await expect(page).toHaveURL(new RegExp(`/r/${world.slug}\\?c=${second.id}$`));
    await expect(shown.getByRole('heading', { level: 2 })).toHaveText(second.name);
    await expect(tabs.getByRole('link', { name: second.name })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expectAccessible();

    await page.reload();
    await expect(shown.getByRole('heading', { level: 2 })).toHaveText(second.name);
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/r/${world.slug}$`));
    await expect(shown.getByRole('heading', { level: 2 })).toHaveText(first.name);
  });

  test('one category at a time: a table keeps its own address, and an unknown category opens the first', async ({
    page,
  }) => {
    const first = category(0);
    const last = category(2);
    await page.goto(`/t/${world.qrToken}`);
    await expect(page.getByTestId('menu-status')).toContainText(
      dinerText('menu.status.table', { label: '4' }),
    );
    await page.getByTestId('category-tabs').getByRole('link', { name: last.name }).click();
    await expect(page).toHaveURL(new RegExp(`/t/${world.qrToken}\\?c=${last.id}$`));
    await expect(page.getByTestId('menu-category').getByRole('heading', { level: 2 })).toHaveText(
      last.name,
    );

    const response = await page.goto(`/r/${world.slug}?c=${randomUUID()}`);
    expect(response?.status()).toBe(200);
    await expect(page.getByTestId('menu-category').getByRole('heading', { level: 2 })).toHaveText(
      first.name,
    );
  });

  test('one category at a time works with JavaScript switched off', async ({
    browser,
  }, testInfo) => {
    const { baseURL, storageState, viewport } = testInfo.project.use;
    const context = await browser.newContext({
      baseURL,
      storageState,
      viewport,
      javaScriptEnabled: false,
    });
    const page = await context.newPage();
    const last = category(2);
    await page.goto(`/r/${world.slug}`);
    await page.getByTestId('category-tabs').getByRole('link', { name: last.name }).click();
    await expect(page).toHaveURL(new RegExp(`\\?c=${last.id}$`));
    await expect(page.getByTestId('menu-category').getByRole('heading', { level: 2 })).toHaveText(
      last.name,
    );
    await context.close();
  });
});
