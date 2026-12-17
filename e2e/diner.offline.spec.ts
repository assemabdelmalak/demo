import { type Page } from '@playwright/test';

import { localeOf } from './console-helpers';
import { dinerText } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * The menu offline (P3-T06, ADR-055), in English and Arabic at phone width, on the seeded Beit
 * Tayta menu. After one visit online the phone has saved the menu and its dish pages; offline the
 * menu opens again from the phone, with the offline banner, and a dish opens with the "this saved
 * menu may be out of date" line under its allergen information. An address the phone never saved
 * shows the offline page, which links to the saved menu. Back online, the page reads the current
 * menu again and the banner goes. Only reads the published menu.
 *
 * Every other test blocks the service worker (playwright.config.ts); these turn it on.
 */

const SLUG = 'beit-tayta';
const NAME = { en: 'Beit Tayta', ar: 'بيت تيتا' } as const;
const VINE_LEAVES = { en: 'Vine leaves', ar: 'ورق عنب' } as const;

const pick = (text: { en: string; ar: string }) => text[localeOf()];

/**
 * The first JavaScript a menu page downloads, compressed. P3-T08.a brought it from about 233 KB
 * to about 173 KB (ADR-057). UX §10's 130 KB is below what React and Next's router need on their
 * own (about 132 KB), so this ceiling holds what was reached until the owner settles the budget.
 */
const FIRST_LOAD_JS_CEILING = 180_000;

/** Opens the menu online and waits until the phone has saved it for offline use. */
async function saveMenu(page: Page): Promise<void> {
  await page.goto(`/r/${SLUG}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-saved-menu', 'ready', {
    timeout: 30_000,
  });
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
}

test.describe('the menu offline @smoke', () => {
  test.use({ serviceWorkers: 'allow' });

  test.beforeEach(({ allowFailedRequests, allowOffline }) => {
    // Offline, Next's own page requests get the service worker's 503 and fall back to loading
    // the whole page, which comes from the phone.
    allowFailedRequests(503);
    allowOffline();
  });

  test('opens from the phone, with the banner and the saved-menu line', async ({
    page,
    context,
    expectAccessible,
  }) => {
    await saveMenu(page);
    await expect(page.getByTestId('offline-banner')).toHaveCount(0);

    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(pick(NAME));
    await expect(page.locator('html')).toHaveAttribute('data-saved-at', /^\d{4}-/);
    const banner = page.getByTestId('offline-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(dinerText('offline.banner'));
    await expectAccessible();

    // A dish opens as its own page from the phone, with its allergen information and the line.
    await page.getByRole('link', { name: pick(VINE_LEAVES), exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/r/${SLUG}/d/`));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(pick(VINE_LEAVES));
    await expect(page.getByTestId('allergens-never')).toBeVisible();
    const note = page.getByTestId('allergens-saved-note');
    await expect(note).toBeVisible();
    await expect(note).toHaveText(dinerText('allergens.savedNote'));
    await expect(page.getByTestId('offline-banner')).toBeVisible();
    await expectAccessible();

    // Back online, the page reads the current menu: the banner and the line go.
    await context.setOffline(false);
    await expect(page.getByTestId('offline-banner')).toHaveCount(0, { timeout: 15_000 });
    await expect(page.locator('html')).not.toHaveAttribute('data-saved-at');
    await expect(note).toBeHidden();
  });

  test('an address never saved shows the offline page, which leads to the saved menu', async ({
    page,
    context,
    expectAccessible,
  }) => {
    await saveMenu(page);
    await context.setOffline(true);

    await page.goto(`/r/${SLUG}-not-saved`);
    await expect(page.getByTestId('offline')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(dinerText('offline.title'));
    const saved = page.getByTestId('offline-saved-menu');
    await expect(saved).toHaveCount(1);
    await expect(saved).toContainText(pick(NAME));
    await expectAccessible();

    await saved.click();
    await expect(page).toHaveURL(new RegExp(`/r/${SLUG}$`));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(pick(NAME));
    await expect(page.getByTestId('offline-banner')).toBeVisible();
  });
});

test.describe('home screen and first load @smoke', () => {
  test('the menu has its own home-screen details', async ({ page, request }) => {
    await page.goto(`/r/${SLUG}`);
    const href = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(href).toBe(`/r/${SLUG}/manifest.webmanifest`);
    const response = await request.get(href ?? '');
    expect(response.ok()).toBe(true);
    expect(response.headers()['content-type']).toContain('application/manifest+json');
    const manifest = (await response.json()) as Record<string, unknown>;
    expect(manifest).toMatchObject({
      start_url: `/r/${SLUG}`,
      scope: `/r/${SLUG}`,
      display: 'standalone',
    });
  });

  test('the first JavaScript stays within its ceiling', async ({ page, request }) => {
    const html = await (await request.get(`/r/${SLUG}`)).text();
    const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((match) => match[1]);
    expect(scripts.length).toBeGreaterThan(0);
    await page.goto(`/r/${SLUG}`);
    await page.waitForLoadState('load');
    const bytes = await page.evaluate(
      (srcs) =>
        performance
          .getEntriesByType('resource')
          .filter((entry) => srcs.some((src) => entry.name.endsWith(src ?? '')))
          .reduce((sum, entry) => sum + (entry as PerformanceResourceTiming).encodedBodySize, 0),
      scripts,
    );
    expect(bytes).toBeGreaterThan(0);
    test.info().annotations.push({ type: 'first-load-js-bytes', description: String(bytes) });
    expect(bytes).toBeLessThan(FIRST_LOAD_JS_CEILING);
  });
});
