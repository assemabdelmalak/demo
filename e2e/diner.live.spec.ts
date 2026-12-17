import { randomUUID } from 'node:crypto';

import { type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';

import { API_URL, localeOf, signUpOwner } from './console-helpers';
import { dinerText } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * Live availability on the diner (P3-T09, ADR-053), in English and Arabic at phone width. One
 * owner per project builds a small restaurant through the API. A diner's open menu, and a dish
 * sheet open over it, follow the kitchen's "86" within 2 seconds of the console's answer, with no
 * reload: the dish greys out, then comes back.
 */

const CONSOLE_URL = process.env.E2E_CONSOLE_URL ?? 'http://localhost:3001';
const NAME = { en: 'Live Kitchen', ar: 'المطبخ المباشر' } as const;
const HUMMUS = { en: 'Hummus', ar: 'حمص' } as const;
const FATTOUSH = { en: 'Fattoush', ar: 'فتوش' } as const;
/** The demo's promise: an 86 in the console greys the dish out on the phone within 2 s. */
const LIVE_WITHIN_MS = 2_000;

const pick = (text: { en: string; ar: string }) => text[localeOf()];

interface World {
  owner: BrowserContext;
  api: APIRequestContext;
  restaurantId: string;
  slug: string;
  hummusId: string;
  fattoushId: string;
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

/** The kitchen switches a dish off ("86") or back on, as the console's switch does. */
const setAvailable = (dishId: string, isAvailable: boolean) =>
  write('patch', `/v1/restaurants/${world.restaurantId}/items/${dishId}/availability`, {
    isAvailable,
  });

/** Opens the menu and waits for its live connection. */
async function openMenu(page: Page): Promise<void> {
  await page.goto(`/r/${world.slug}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(NAME[localeOf()]);
  await expect(page.locator('html')).toHaveAttribute('data-live', 'connected');
}

const row = (page: Page, dish: { en: string; ar: string }) =>
  page.getByTestId('menu-dish').filter({ hasText: pick(dish) });

test.describe.serial('live availability on the diner @smoke', () => {
  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(120_000);
    const locale = localeOf();
    const owner = await browser.newContext({ baseURL: CONSOLE_URL, locale: 'en-US' });
    const ownerPage = await owner.newPage();
    const stamp = `${locale}-${String(Date.now())}`;
    await signUpOwner(ownerPage, `E2E Live ${stamp}`);
    world = { owner, api: owner.request } as World;

    const slug = `e2e-live-${stamp}`;
    const { id: rid } = await write<{ id: string }>('post', '/v1/restaurants', {
      name: NAME,
      slug,
    });
    await write('patch', `/v1/restaurants/${rid}`, {
      defaultLocale: 'en',
      enabledLocales: ['en', 'ar'],
    });
    const { id: categoryId } = await write<{ id: string }>(
      'post',
      `/v1/restaurants/${rid}/categories`,
      { name: { en: 'Starters', ar: 'مقبلات' } },
    );
    const dish = async (name: { en: string; ar: string }, basePriceMinor: number) =>
      (
        await write<{ id: string }>('post', `/v1/restaurants/${rid}/items`, {
          categoryId,
          name,
          basePriceMinor,
        })
      ).id;
    const hummusId = await dish(HUMMUS, 600);
    const fattoushId = await dish(FATTOUSH, 500);
    await write('post', `/v1/restaurants/${rid}/menu/publish`, {});
    Object.assign(world, { restaurantId: rid, slug, hummusId, fattoushId });
  });

  test.afterAll(async () => {
    await world.owner.close();
  });

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
  });

  test('an 86 greys the dish out on an open menu within 2 s, and back on brings it back', async ({
    page,
  }) => {
    await openMenu(page);
    const hummus = row(page, HUMMUS);
    await expect(hummus).toHaveAttribute('data-state', 'available');

    await setAvailable(world.hummusId, false);
    await expect(hummus).toHaveAttribute('data-state', 'soldOut', { timeout: LIVE_WITHIN_MS });
    await expect(hummus.getByTestId('dish-unavailable')).toHaveText(dinerText('menu.dish.soldOut'));
    // Nothing else changed, and the page was not reloaded.
    await expect(row(page, FATTOUSH)).toHaveAttribute('data-state', 'available');
    await expect(page.locator('html')).toHaveAttribute('data-live', 'connected');

    await setAvailable(world.hummusId, true);
    await expect(hummus).toHaveAttribute('data-state', 'available', { timeout: LIVE_WITHIN_MS });
  });

  test('a dish sheet open over the menu follows the 86 too, and stays open', async ({ page }) => {
    await openMenu(page);
    await page.getByRole('link', { name: pick(FATTOUSH), exact: true }).click();
    const sheet = page.getByRole('dialog', { name: pick(FATTOUSH) });
    await expect(sheet).toBeVisible();
    const details = sheet.getByTestId('dish-details');
    await expect(details).toHaveAttribute('data-state', 'available');

    await setAvailable(world.fattoushId, false);
    await expect(details).toHaveAttribute('data-state', 'soldOut', { timeout: LIVE_WITHIN_MS });
    await expect(sheet).toBeVisible();
    await expect(row(page, FATTOUSH)).toHaveAttribute('data-state', 'soldOut');

    await setAvailable(world.fattoushId, true);
    await expect(details).toHaveAttribute('data-state', 'available', { timeout: LIVE_WITHIN_MS });
  });
});
