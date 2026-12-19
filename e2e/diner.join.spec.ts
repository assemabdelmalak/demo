import { randomUUID } from 'node:crypto';

import {
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';

import { API_URL, localeOf, signUpOwner } from './console-helpers';
import { dinerText, FIRST_LOAD_JS_CEILING, firstLoadJsBytes } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * Joining a table from the phone (P4-T02.b, ADR-059), in English and Arabic at phone width. One
 * owner per project builds a small restaurant through the API, with ordering on and three
 * tables. Two phones (two browser contexts) join the same table and see each other in the
 * table's pill; a dish sheet at the table offers "Join table to order"; at a table that starts
 * locked, a new phone waits until the first person lets it in, and a third is turned away. The
 * table page's first JavaScript stays under the menu's ceiling: the ordering code comes later.
 */

const CONSOLE_URL = process.env.E2E_CONSOLE_URL ?? 'http://localhost:3001';
const NAME = { en: 'Join Kitchen', ar: 'مطبخ الانضمام' } as const;
const HUMMUS = { en: 'Hummus', ar: 'حمص' } as const;
/** How long a phone may take to hear another phone's join on the live channel. */
const LIVE_WITHIN_MS = 5_000;
/** A waiting phone asks every 3 s whether it was let in. */
const LET_IN_WITHIN_MS = 10_000;

const pick = (text: { en: string; ar: string }) => text[localeOf()];

interface World {
  owner: BrowserContext;
  api: APIRequestContext;
  restaurantId: string;
  slug: string;
  open: { label: string; qrToken: string };
  locked: { label: string; qrToken: string };
  dish: { label: string; qrToken: string };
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

const ordering = (lockNewJoinersDefault: boolean) =>
  write('patch', `/v1/restaurants/${world.restaurantId}`, {
    orderingMode: 'diner_with_approval',
    groupOrderingEnabled: true,
    lockNewJoinersDefault,
  });

/**
 * Another phone: its own browser context with the test's own settings (size, language), whose
 * console errors fail the test as the fixture's page does. `allowed` names the statuses it
 * provokes on purpose.
 */
async function phone(
  browser: Browser,
  baseURL: string,
  locale: string,
  ...allowed: number[]
): Promise<{ page: Page; context: BrowserContext; errors: string[] }> {
  const context = await browser.newContext({
    baseURL,
    locale,
    viewport: { width: 360, height: 780 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
    storageState: {
      cookies: [
        {
          name: 'NEXT_LOCALE',
          value: localeOf(),
          domain: new URL(baseURL).hostname,
          path: '/',
          expires: -1,
          httpOnly: false,
          secure: false,
          sameSite: 'Lax',
        },
      ],
      origins: [],
    },
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const status = /Failed to load resource: .*status of (\d{3})/.exec(message.text())?.[1];
    if (status && allowed.includes(Number(status))) return;
    errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return { page, context, errors };
}

/** Opens a table's page and waits until the phone's live connection is up. */
async function openTable(page: Page, qrToken: string): Promise<void> {
  await page.goto(`/t/${qrToken}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(pick(NAME));
  await expect(page.locator('html')).toHaveAttribute('data-live', 'connected');
}

const pill = (page: Page) => page.getByTestId('table-pill');

/** Opens the join sheet from the pill (or finds it open) and joins with a name. */
async function join(page: Page, label: string, name: string, emoji?: string): Promise<void> {
  const sheet = page.getByTestId('join-sheet');
  if (!(await sheet.isVisible())) await pill(page).click();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('heading')).toHaveText(dinerText('table.sheet.title'));
  await sheet.getByLabel(dinerText('table.sheet.name')).fill(name);
  if (emoji) await sheet.getByTestId('join-emoji').getByText(emoji, { exact: true }).click();
  await sheet.getByRole('button', { name: dinerText('table.sheet.submit', { label }) }).click();
}

test.describe.serial('joining a table from the phone @smoke', () => {
  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(120_000);
    const locale = localeOf();
    const owner = await browser.newContext({ baseURL: CONSOLE_URL, locale: 'en-US' });
    const ownerPage = await owner.newPage();
    const stamp = `${locale}-${String(Date.now())}`;
    await signUpOwner(ownerPage, `E2E Join ${stamp}`);
    world = { owner, api: owner.request } as World;

    const slug = `e2e-join-${stamp}`;
    const { id: rid } = await write<{ id: string }>('post', '/v1/restaurants', {
      name: NAME,
      slug,
    });
    world.restaurantId = rid;
    await write('patch', `/v1/restaurants/${rid}`, {
      defaultLocale: 'en',
      enabledLocales: ['en', 'ar'],
    });
    await ordering(false);
    const { id: categoryId } = await write<{ id: string }>(
      'post',
      `/v1/restaurants/${rid}/categories`,
      { name: { en: 'Starters', ar: 'مقبلات' } },
    );
    await write('post', `/v1/restaurants/${rid}/items`, {
      categoryId,
      name: HUMMUS,
      basePriceMinor: 600,
    });
    await write('post', `/v1/restaurants/${rid}/menu/publish`, {});
    const table = async (label: string) => {
      const { qrToken } = await write<{ qrToken: string }>(
        'post',
        `/v1/restaurants/${rid}/tables`,
        { label },
      );
      return { label, qrToken };
    };
    Object.assign(world, {
      slug,
      open: await table('4'),
      dish: await table('8'),
      locked: await table('9'),
    });
  });

  test.afterAll(async () => {
    await world.owner.close();
  });

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
  });

  test('two phones join the same table and see each other', async ({
    page,
    browser,
    expectAccessible,
    baseURL,
    locale,
  }) => {
    await openTable(page, world.open.qrToken);
    await expect(pill(page)).toHaveAttribute('data-join', 'out');
    await expect(pill(page)).toHaveAttribute('data-count', '0');
    await expect(pill(page)).toContainText(dinerText('table.join'));
    await expectAccessible();

    await pill(page).click();
    const sheet = page.getByTestId('join-sheet');
    await expect(sheet).toBeVisible();
    // A name is needed; the sheet says so before anything is sent.
    await sheet
      .getByRole('button', { name: dinerText('table.sheet.submit', { label: world.open.label }) })
      .click();
    await expect(sheet.getByText(dinerText('table.sheet.problem.required'))).toBeVisible();
    await expect(sheet.getByText(dinerText('table.sheet.smallPrint'))).toBeVisible();
    await expectAccessible();

    const host = localeOf() === 'ar' ? 'رامي' : 'Rami';
    await join(page, world.open.label, host, '🌿');
    await expect(sheet).toBeHidden();
    await expect(pill(page)).toHaveAttribute('data-join', 'host');
    await expect(pill(page)).toHaveAttribute('data-count', '1');
    await expect(pill(page)).toContainText(dinerText('table.youAre', { name: host }));
    await expect(page.getByTestId('joined-table')).toHaveAttribute('data-live', 'live');

    const second = await phone(browser, baseURL ?? '', locale ?? 'en-US');
    try {
      await openTable(second.page, world.open.qrToken);
      await expect(pill(second.page)).toHaveAttribute('data-count', '1');
      const guest = localeOf() === 'ar' ? 'نور' : 'Nour';
      await join(second.page, world.open.label, guest);
      await expect(pill(second.page)).toHaveAttribute('data-join', 'in');
      await expect(pill(second.page)).toHaveAttribute('data-count', '2');
      await expect(pill(second.page)).toContainText(dinerText('table.youAre', { name: guest }));
      // The first phone hears the join on its live channel, with no reload.
      await expect(pill(page)).toHaveAttribute('data-count', '2', { timeout: LIVE_WITHIN_MS });

      // A reload keeps the phone at the table, with the same person.
      await second.page.reload();
      await expect(pill(second.page)).toHaveAttribute('data-join', 'in');
      await expect(pill(second.page)).toContainText(dinerText('table.youAre', { name: guest }));
      await expect(pill(page)).toHaveAttribute('data-count', '2');
      expect(second.errors).toEqual([]);
    } finally {
      await second.context.close();
    }
  });

  test('a dish sheet at the table offers to join, and the join sheet opens', async ({ page }) => {
    await openTable(page, world.dish.qrToken);
    await page.getByRole('link', { name: pick(HUMMUS), exact: true }).click();
    const dishSheet = page.getByRole('dialog', { name: pick(HUMMUS) });
    await expect(dishSheet).toBeVisible();
    const cta = dishSheet.getByTestId('dish-cta');
    await expect(cta).toHaveAttribute('data-cta', 'join');
    await cta.getByRole('button', { name: dinerText('menu.dish.joinToOrder') }).click();

    await expect(page).toHaveURL(new RegExp(`/t/${world.dish.qrToken}$`));
    await expect(dishSheet).toBeHidden();
    const sheet = page.getByTestId('join-sheet');
    await expect(sheet).toBeVisible();
    await join(page, world.dish.label, 'Maya');
    await expect(pill(page)).toHaveAttribute('data-join', 'host');

    // Once joined, the dish sheet offers to add instead (P4-T05.b, `diner.draft.spec.ts`).
    await page.getByRole('link', { name: pick(HUMMUS), exact: true }).click();
    await expect(dishSheet.getByTestId('dish-cta')).toHaveAttribute('data-cta', 'add');
    await expect(
      dishSheet.getByRole('button', { name: dinerText('menu.dish.joinToOrder') }),
    ).toHaveCount(0);
  });

  test('at a locked table, the first person lets one phone in and turns another away', async ({
    page,
    browser,
    expectAccessible,
    baseURL,
    locale,
    allowFailedRequests,
  }) => {
    // Decided twice by mistake (a double tap) answers 409; that is not an error here.
    allowFailedRequests(409);
    await ordering(true);
    await openTable(page, world.locked.qrToken);
    await join(page, world.locked.label, 'Rami');
    await expect(pill(page)).toHaveAttribute('data-join', 'host');

    // A removed person reads 403 for where it stands.
    const waiting = await phone(browser, baseURL ?? '', locale ?? 'en-US');
    const turned = await phone(browser, baseURL ?? '', locale ?? 'en-US', 403);
    try {
      await openTable(waiting.page, world.locked.qrToken);
      await join(waiting.page, world.locked.label, 'Nour');
      const waitingSheet = waiting.page.getByTestId('join-sheet');
      await expect(waitingSheet).toHaveAttribute('data-phase', 'waiting');
      await expect(waitingSheet.getByRole('heading')).toHaveText(dinerText('table.waiting.title'));

      const requests = page.getByTestId('join-requests');
      const nour = requests.getByTestId('join-request').filter({ hasText: 'Nour' });
      await expect(nour).toBeVisible({ timeout: LIVE_WITHIN_MS });
      await expectAccessible();
      await nour.getByRole('button', { name: dinerText('table.requests.approve') }).click();
      await expect(nour).toHaveCount(0, { timeout: LIVE_WITHIN_MS });
      await expect(pill(waiting.page)).toHaveAttribute('data-join', 'in', {
        timeout: LET_IN_WITHIN_MS,
      });
      await expect(waitingSheet).toBeHidden();
      await expect(pill(page)).toHaveAttribute('data-count', '2', { timeout: LIVE_WITHIN_MS });

      await openTable(turned.page, world.locked.qrToken);
      await join(turned.page, world.locked.label, 'Karim');
      const karim = requests.getByTestId('join-request').filter({ hasText: 'Karim' });
      await expect(karim).toBeVisible({ timeout: LIVE_WITHIN_MS });
      await karim.getByRole('button', { name: dinerText('table.requests.deny') }).click();
      const turnedSheet = turned.page.getByTestId('join-sheet');
      await expect(turnedSheet).toHaveAttribute('data-phase', 'turnedAway', {
        timeout: LET_IN_WITHIN_MS,
      });
      await expect(turnedSheet.getByRole('heading')).toHaveText(
        dinerText('table.turnedAway.title'),
      );
      await expect(
        turnedSheet.getByRole('button', { name: dinerText('table.turnedAway.again') }),
      ).toBeVisible();
      await expect(pill(page)).toHaveAttribute('data-count', '2');
      expect(waiting.errors).toEqual([]);
      expect(turned.errors).toEqual([]);
    } finally {
      await waiting.context.close();
      await turned.context.close();
      await ordering(false);
    }
  });

  test('the table page’s first JavaScript stays within the menu’s ceiling', async ({
    page,
    request,
  }) => {
    const bytes = await firstLoadJsBytes(page, request, `/t/${world.open.qrToken}`);
    expect(bytes).toBeGreaterThan(0);
    test.info().annotations.push({ type: 'table-first-load-js-bytes', description: String(bytes) });
    expect(bytes).toBeLessThan(FIRST_LOAD_JS_CEILING);
  });
});
