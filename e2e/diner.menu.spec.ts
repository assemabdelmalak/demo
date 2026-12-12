import { randomUUID } from 'node:crypto';

import { type APIRequestContext, type Browser, type BrowserContext } from '@playwright/test';

import { API_URL, localeOf, signUpOwner } from './console-helpers';
import { dinerText, watchMenuEvents } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * The diner's menu routes (P3-T01.b, ADR-049) in English (mobile-en) and Arabic (mobile-ar): a
 * table's code and a restaurant's link open the published menu, a dish opens over it in a sheet
 * or on its own page, every error state shows its own words, a publish reaches the page, and it
 * all works with no JavaScript. One owner per project builds the restaurant through the API first.
 */

const CONSOLE_URL = process.env.E2E_CONSOLE_URL ?? 'http://localhost:3001';

interface World {
  owner: BrowserContext;
  api: APIRequestContext;
  restaurantId: string;
  slug: string;
  name: string;
  dishId: string;
  dish: string;
  qrToken: string;
  oldQrToken: string;
  inactiveQrToken: string;
  draftSlug: string;
  draftQrToken: string;
}

let world: World;

/** A write as the owner, through the API, as the console would make it. */
async function write<T>(
  method: 'post' | 'patch' | 'put',
  path: string,
  data?: unknown,
): Promise<T> {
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
  // The console helpers read the project's language; the console needs its cookie to match.
  if (locale === 'ar') {
    await owner.addCookies([
      { name: 'NEXT_LOCALE', value: 'ar', domain: new URL(CONSOLE_URL).hostname, path: '/' },
    ]);
  }
  const page = await owner.newPage();
  const stamp = `${locale}-${String(Date.now())}`;
  await signUpOwner(page, `E2E Diner ${stamp}`);
  world = { owner, api: owner.request } as World;

  const name = `Diner ${stamp}`;
  const slug = `e2e-diner-${stamp}`;
  const restaurant = await write<{ id: string }>('post', '/v1/restaurants', {
    name: { en: name, ar: name },
    slug,
  });
  const rid = restaurant.id;
  const category = await write<{ id: string }>('post', `/v1/restaurants/${rid}/categories`, {
    name: { en: 'Mezze', ar: 'مازة' },
  });
  const dish = await write<{ id: string }>('post', `/v1/restaurants/${rid}/items`, {
    categoryId: category.id,
    name: { en: 'Hummus', ar: 'حمص' },
    basePriceMinor: 500,
  });
  await write('post', `/v1/restaurants/${rid}/menu/publish`, {});

  const table = await write<{ id: string; qrToken: string }>(
    'post',
    `/v1/restaurants/${rid}/tables`,
    { label: '7' },
  );
  const regenerated = await write<{ id: string; qrToken: string }>(
    'post',
    `/v1/restaurants/${rid}/tables`,
    { label: '8' },
  );
  const renewed = await write<{ qrToken: string }>(
    'post',
    `/v1/restaurants/${rid}/tables/${regenerated.id}/regenerate-qr`,
  );
  expect(renewed.qrToken).not.toBe(regenerated.qrToken);
  const inactive = await write<{ id: string; qrToken: string }>(
    'post',
    `/v1/restaurants/${rid}/tables`,
    { label: '9' },
  );
  await write('patch', `/v1/restaurants/${rid}/tables/${inactive.id}`, { isActive: false });

  // A second restaurant that never published: not live, so diners see "not available".
  const draftSlug = `e2e-draft-${stamp}`;
  const draft = await write<{ id: string }>('post', '/v1/restaurants', {
    name: { en: `Draft ${stamp}` },
    slug: draftSlug,
  });
  const draftTable = await write<{ qrToken: string }>(
    'post',
    `/v1/restaurants/${draft.id}/tables`,
    { label: '1' },
  );

  Object.assign(world, {
    restaurantId: rid,
    slug,
    name,
    dishId: dish.id,
    dish: locale === 'ar' ? 'حمص' : 'Hummus',
    qrToken: table.qrToken,
    oldQrToken: regenerated.qrToken,
    inactiveQrToken: inactive.qrToken,
    draftSlug,
    draftQrToken: draftTable.qrToken,
  });
}

test.describe.serial('diner menu routes @smoke', () => {
  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(180_000);
    await buildWorld(browser);
  });

  test.afterAll(async () => {
    await world.owner.close();
  });

  test("a table's code opens the published menu with the table and open status", async ({
    page,
    expectAccessible,
  }, testInfo) => {
    const arabic = testInfo.project.name === 'mobile-ar';
    const response = await page.goto(`/t/${world.qrToken}`);
    expect(response?.status()).toBe(200);
    expect(response?.headers()['x-robots-tag']).toBe('noindex, nofollow');
    expect(response?.headers()['referrer-policy']).toBe('no-referrer');
    await expect(page.locator('html')).toHaveAttribute('dir', arabic ? 'rtl' : 'ltr');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(world.name);
    // A new restaurant has no opening hours: the line names the table and nothing else.
    await expect(page.getByTestId('menu-status')).toHaveText(
      dinerText('menu.status.table', { label: '7' }),
    );
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(arabic ? 'مازة' : 'Mezze');
    const row = page.getByTestId('menu-dish');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(world.dish);
    await expect(row).toContainText('$5.00');
    // The pounds under it at a new restaurant's 89,500 per $1, rounded to 5,000 (ADR-051):
    // 5.00 × 89,500 = 447,500, a half step, which goes up.
    await expect(row).toContainText(arabic ? '450,000 ل.ل.' : '450,000 LBP');
    await expect(page.getByTestId('rate-disclosure')).toHaveText(
      dinerText('menu.rate.usd', { rate: '89,500' }),
    );
    await expect(page).toHaveTitle(world.name);
    await expectAccessible();
  });

  test("a table's code is a scan and a menu view for the restaurant (P3-T07.b)", async ({
    page,
  }) => {
    const sent = watchMenuEvents(page);
    await page.goto(`/t/${world.qrToken}`);
    await expect(page.locator('html')).toHaveAttribute('data-live', 'connected');
    await sent.send();
    await expect.poll(() => sent.types()).toEqual(['scan', 'menu_view']);
    expect(sent.events.map((event) => event.restaurantId)).toEqual([
      world.restaurantId,
      world.restaurantId,
    ]);
    await expect.poll(() => sent.answers).toEqual([202]);
  });

  test("a restaurant's link opens the same menu, and a dish opens over it or on its own page", async ({
    page,
    expectAccessible,
  }) => {
    await page.goto(`/r/${world.slug}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(world.name);
    await expect(page.getByTestId('menu-status')).toHaveCount(0);
    // A tap opens the dish in a sheet over the menu (P3-T04.a).
    await page.getByRole('link', { name: world.dish }).click();
    await expect(page).toHaveURL(new RegExp(`/r/${world.slug}/d/${world.dishId}$`));
    const sheet = page.getByRole('dialog', { name: world.dish });
    await expect(sheet.getByTestId('dish-allergens')).toContainText(dinerText('allergens.never'));
    await expect(sheet.getByText(dinerText('allergens.footer'))).toBeVisible();
    await expectAccessible();
    await page.goBack();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/r/${world.slug}$`));
    // A reload, or a shared link, opens it on its own page.
    await page.goto(`/r/${world.slug}/d/${world.dishId}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(world.dish);
    await expect(page.getByTestId('dish-allergens')).toContainText(dinerText('allergens.never'));
    await expectAccessible();
    await page.getByRole('link', { name: dinerText('menu.dish.back') }).click();
    await expect(page).toHaveURL(new RegExp(`/r/${world.slug}$`));
  });

  test('a new exchange rate reaches the menu and the dish page at once', async ({
    page,
  }, testInfo) => {
    const lbp = (amount: string) =>
      testInfo.project.name === 'mobile-ar' ? `${amount} ل.ل.` : `${amount} LBP`;
    await write('put', `/v1/restaurants/${world.restaurantId}/exchange-rate`, { lbpRate: 100_000 });
    await page.goto(`/t/${world.qrToken}`);
    await expect(page.getByTestId('menu-dish')).toContainText(lbp('500,000'));
    await expect(page.getByTestId('rate-disclosure')).toHaveText(
      dinerText('menu.rate.usd', { rate: '100,000' }),
    );
    await page.goto(`/r/${world.slug}/d/${world.dishId}`);
    await expect(page.getByRole('main')).toContainText(lbp('500,000'));
    await expect(page.getByTestId('rate-disclosure')).toBeVisible();
  });

  test('every control is a 44 px tap target at 360 px (UX §9)', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    for (const path of [`/t/${world.qrToken}`, `/r/${world.slug}/d/${world.dishId}`]) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      for (const control of await page.locator('button, a').all()) {
        const box = await control.boundingBox();
        expect(
          box?.height,
          `${path}: ${(await control.textContent()) ?? ''}`,
        ).toBeGreaterThanOrEqual(44);
      }
    }
  });

  test('works with JavaScript switched off', async ({ browser }, testInfo) => {
    const { baseURL, storageState, viewport } = testInfo.project.use;
    const context = await browser.newContext({
      baseURL,
      storageState,
      viewport,
      javaScriptEnabled: false,
    });
    const page = await context.newPage();
    await page.goto(`/t/${world.qrToken}`);
    await expect(page.getByTestId('menu-dish')).toContainText('$5.00');
    await page.getByRole('link', { name: world.dish }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(world.dish);
    await context.close();
  });

  test('a code that leads nowhere shows one "no longer active" page', async ({
    page,
    allowFailedRequests,
    expectAccessible,
  }) => {
    allowFailedRequests(404);
    for (const code of [world.oldQrToken, world.inactiveQrToken, 'NoSuchCode123', 'x'.repeat(80)]) {
      const response = await page.goto(`/t/${code}`);
      expect(response?.status(), code).toBe(404);
      await expect(page.getByTestId('qr-inactive')).toContainText(
        dinerText('menu.qrInactive.title'),
      );
      await expect(page.getByTestId('qr-inactive')).toContainText(
        dinerText('menu.qrInactive.body'),
      );
    }
    await expectAccessible();
  });

  test('a restaurant that is not live shows "not available", by link and by table', async ({
    page,
    allowFailedRequests,
    expectAccessible,
  }) => {
    allowFailedRequests(404);
    const byLink = await page.goto(`/r/${world.draftSlug}`);
    expect(byLink?.status()).toBe(404);
    await expect(page.getByTestId('menu-unavailable')).toContainText(
      dinerText('menu.unavailable.title'),
    );
    await page.goto(`/r/no-such-restaurant-${String(Date.now())}`);
    await expect(page.getByTestId('menu-unavailable')).toBeVisible();
    await page.goto(`/t/${world.draftQrToken}`);
    await expect(page.getByTestId('menu-unavailable')).toContainText(
      dinerText('menu.unavailable.title'),
    );
    await expectAccessible();
  });

  test('a dish no longer on the menu says so and links back to the menu', async ({
    page,
    allowFailedRequests,
    expectAccessible,
  }) => {
    allowFailedRequests(404);
    const response = await page.goto(`/r/${world.slug}/d/${randomUUID()}`);
    expect(response?.status()).toBe(404);
    await expect(page.getByTestId('dish-gone')).toContainText(dinerText('menu.dishGone.title'));
    await expectAccessible();
    await page.getByRole('link', { name: dinerText('menu.dishGone.back') }).click();
    await expect(page).toHaveURL(new RegExp(`/r/${world.slug}$`));
    await expect(page.getByTestId('menu-dish')).toBeVisible();
  });

  test('a publish reaches the page at once', async ({ page }) => {
    await page.goto(`/t/${world.qrToken}`);
    await expect(page.getByTestId('menu-dish')).toContainText('$5.00');
    await write('patch', `/v1/restaurants/${world.restaurantId}/items/${world.dishId}`, {
      basePriceMinor: 650,
    });
    // Not yet published: diners still see the old price.
    await page.reload();
    await expect(page.getByTestId('menu-dish')).toContainText('$5.00');
    const published = await write<{ version: { version: number } }>(
      'post',
      `/v1/restaurants/${world.restaurantId}/menu/publish`,
      {},
    );
    expect(published.version.version).toBe(2);
    await page.reload();
    await expect(page.getByTestId('menu-dish')).toContainText('$6.50');
    await page.goto(`/r/${world.slug}/d/${world.dishId}`);
    await expect(page.getByRole('main')).toContainText('$6.50');
  });

  test('the revalidate route takes only a POST with the secret', async ({ request }) => {
    expect((await request.get('/api/revalidate')).status()).toBe(405);
    const tags = { tags: [`menu:${world.restaurantId}`] };
    expect((await request.post('/api/revalidate', { data: tags })).status()).toBe(401);
    const wrong = await request.post('/api/revalidate', {
      data: tags,
      headers: { 'x-revalidate-secret': 'a wrong guess' },
    });
    expect(wrong.status()).toBe(401);
  });

  test('the offline page is there for the service worker to come', async ({
    page,
    expectAccessible,
  }) => {
    await page.goto('/offline');
    await expect(page.getByTestId('offline')).toContainText(dinerText('offline.title'));
    await expectAccessible();
  });
});
