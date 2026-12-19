import { randomUUID } from 'node:crypto';

import {
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';

import { API_URL, localeOf, signUpOwner } from './console-helpers';
import { dinerText, openTableSheet } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * Sharing a dish at the table (P4-T06, ADR-062, GROUP_ORDERING §5.2), in English and Arabic at
 * phone width. One owner per project builds a small restaurant through the API with hummus and
 * ordering on. Three phones (three browser contexts) join one table; the first adds hummus and
 * shares it with the other two: every phone shows its part, ⅓. Custom portions (2, 1, 1) give
 * ½, ¼ and ¼; "Stop sharing" makes the hummus the first person's alone again on every phone.
 */

const CONSOLE_URL = process.env.E2E_CONSOLE_URL ?? 'http://localhost:3001';
const NAME = { en: 'Share Kitchen', ar: 'مطبخ المشاركة' } as const;
const HUMMUS = { en: 'Hummus', ar: 'حمص' } as const;
const PEOPLE = {
  rami: { en: 'Rami', ar: 'رامي' },
  nour: { en: 'Nour', ar: 'نور' },
  lina: { en: 'Lina', ar: 'لينا' },
} as const;
/** How long a phone may take to hear another phone's change on the live channel. */
const LIVE_WITHIN_MS = 5_000;

const pick = (text: { en: string; ar: string }) => text[localeOf()];

interface World {
  owner: BrowserContext;
  api: APIRequestContext;
  table: { label: string; qrToken: string };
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

/**
 * Another phone: its own browser context with the test's own settings (size, language), whose
 * console errors fail the test as the fixture's page does.
 */
async function phone(
  browser: Browser,
  baseURL: string,
  locale: string,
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
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return { page, context, errors };
}

/** Opens the table's page, waits for the live connection, and joins with a name. */
async function joinTable(page: Page, name: string) {
  await page.goto(`/t/${world.table.qrToken}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(pick(NAME));
  await expect(page.locator('html')).toHaveAttribute('data-live', 'connected');
  await page.getByTestId('table-pill').click();
  const sheet = page.getByTestId('join-sheet');
  await expect(sheet).toBeVisible();
  await sheet.getByLabel(dinerText('table.sheet.name')).fill(name);
  await sheet
    .getByRole('button', { name: dinerText('table.sheet.submit', { label: world.table.label }) })
    .click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('joined-table')).toHaveAttribute('data-live', 'live');
}

const myLine = (page: Page) =>
  page.getByTestId('table-sheet').getByTestId('my-drafts').getByTestId('draft-line').first();
const sharedLines = (page: Page) =>
  page.getByTestId('table-sheet').getByTestId('shared-with-me').getByTestId('shared-line');

/** Opens "Share with…" on the hummus line. */
async function openShare(page: Page) {
  await myLine(page)
    .getByRole('button', { name: dinerText('table.drafts.shareLabel', { name: pick(HUMMUS) }) })
    .click();
  const sheet = page.getByTestId('share-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('heading')).toHaveText(
    dinerText('table.share.title', { name: pick(HUMMUS) }),
  );
  return sheet;
}

/** The share sheet's row for a person, by their name. */
const personRow = (sheet: ReturnType<Page['getByTestId']>, name: string) =>
  sheet.getByTestId('share-person').filter({ hasText: name });

test.describe.serial('sharing a dish at the table @smoke', () => {
  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(120_000);
    const locale = localeOf();
    const owner = await browser.newContext({ baseURL: CONSOLE_URL, locale: 'en-US' });
    const ownerPage = await owner.newPage();
    const stamp = `${locale}-${String(Date.now())}`;
    await signUpOwner(ownerPage, `E2E Share ${stamp}`);
    world = { owner, api: owner.request } as World;

    const { id: rid } = await write<{ id: string }>('post', '/v1/restaurants', {
      name: NAME,
      slug: `e2e-share-${stamp}`,
    });
    await write('patch', `/v1/restaurants/${rid}`, {
      defaultLocale: 'en',
      enabledLocales: ['en', 'ar'],
    });
    await write('patch', `/v1/restaurants/${rid}`, {
      orderingMode: 'diner_direct',
      groupOrderingEnabled: true,
      lockNewJoinersDefault: false,
    });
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
    const { qrToken } = await write<{ qrToken: string }>('post', `/v1/restaurants/${rid}/tables`, {
      label: '7',
    });
    world.table = { label: '7', qrToken };
  });

  test.afterAll(async () => {
    await world.owner.close();
  });

  test('hummus shared by three: every phone shows its part', async ({
    page,
    browser,
    baseURL,
    locale,
    expectAccessible,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 360, height: 780 });
    const rami = pick(PEOPLE.rami);
    const nour = pick(PEOPLE.nour);
    const lina = pick(PEOPLE.lina);
    await joinTable(page, rami);
    const second = await phone(browser, baseURL ?? '', locale ?? 'en-US');
    const third = await phone(browser, baseURL ?? '', locale ?? 'en-US');
    try {
      await joinTable(second.page, nour);
      await joinTable(third.page, lina);
      await expect(page.getByTestId('table-pill')).toHaveAttribute('data-count', '3', {
        timeout: LIVE_WITHIN_MS,
      });

      // Rami adds hummus.
      await page.getByRole('link', { name: pick(HUMMUS), exact: true }).click();
      const dish = page.getByRole('dialog', { name: pick(HUMMUS) });
      await expect(dish).toBeVisible();
      await dish.getByTestId('dish-add').click();
      await expect(dish).toBeHidden();
      await openTableSheet(page);
      await expect(myLine(page)).toBeVisible();
      await expect(myLine(page).getByTestId('draft-shared')).toHaveCount(0);
      await expect(page).toHaveTitle(new RegExp(pick(NAME)));

      // … and shares it with Nour and Lina: a third each.
      let sheet = await openShare(page);
      await expect(sheet.getByTestId('share-person')).toHaveCount(3);
      const me = personRow(sheet, rami).getByRole('checkbox');
      await expect(me).toBeChecked();
      await expect(me).toBeDisabled();
      await personRow(sheet, nour).getByRole('checkbox').check();
      await personRow(sheet, lina).getByRole('checkbox').check();
      await expect(sheet.getByTestId('share-part')).toHaveText(['⅓', '⅓', '⅓']);
      await expectAccessible();
      await sheet.getByTestId('share-save').click();
      await expect(sheet).toBeHidden();
      await expect(myLine(page).getByTestId('draft-shared')).toHaveAttribute('data-part', '⅓');
      await expect(myLine(page).getByTestId('draft-shared')).toContainText(
        dinerText('table.drafts.sharedBadge', { part: '⅓' }),
      );
      await expect(page.getByTestId('draft-notice')).toHaveText(
        dinerText('table.drafts.shared', { name: pick(HUMMUS) }),
      );
      await expectAccessible();

      // Nour and Lina see it under "Shared with you", added by Rami, a third theirs.
      for (const other of [second.page, third.page]) {
        await openTableSheet(other);
        await expect(sharedLines(other)).toHaveCount(1, { timeout: LIVE_WITHIN_MS });
        await expect(
          other.getByRole('heading', { name: dinerText('table.drafts.sharedWithMe') }),
        ).toBeVisible();
        await expect(sharedLines(other).getByTestId('shared-name')).toHaveText(pick(HUMMUS));
        await expect(sharedLines(other).getByTestId('shared-owner')).toHaveText(
          dinerText('table.drafts.addedBy', { name: rami, part: '⅓' }),
        );
        // A sharer cannot take themselves off: their phone offers no share button for it.
        await expect(sharedLines(other).getByRole('button')).toHaveCount(0);
        // The Table tab lists the hummus under Rami, and under each sharer with their part.
        const table = await openTableSheet(other, 'table');
        const groups = table.getByTestId('person-group');
        const groupOf = (name: string) =>
          groups.filter({ has: other.getByTestId('person-name').filter({ hasText: name }) });
        await expect(groups).toHaveCount(3);
        await expect(groupOf(rami).getByTestId('order-line')).toHaveCount(1);
        await expect(groupOf(nour).getByTestId('shared-owner')).toHaveAttribute('data-part', '⅓');
        await openTableSheet(other, 'mine');
      }

      // Custom portions: Rami takes two, Nour and Lina one each.
      sheet = await openShare(page);
      await expect(personRow(sheet, nour).getByRole('checkbox')).toBeChecked();
      await sheet.getByTestId('share-custom').check();
      await personRow(sheet, rami)
        .getByRole('button', { name: dinerText('table.share.more', { name: rami }) })
        .click();
      await expect(personRow(sheet, rami).getByTestId('share-weight')).toHaveText('2');
      await expect(sheet.getByTestId('share-part')).toHaveText(['½', '¼', '¼']);
      await sheet.getByTestId('share-save').click();
      await expect(sheet).toBeHidden();
      await expect(myLine(page).getByTestId('draft-shared')).toHaveAttribute('data-part', '½');
      await expect(sharedLines(second.page).getByTestId('shared-owner')).toHaveText(
        dinerText('table.drafts.addedBy', { name: rami, part: '¼' }),
        { timeout: LIVE_WITHIN_MS },
      );

      // The split is the server's: a reload keeps it.
      await second.page.reload();
      await expect(second.page.getByTestId('joined-table')).toHaveAttribute('data-live', 'live');
      await openTableSheet(second.page);
      await expect(sharedLines(second.page).getByTestId('shared-owner')).toHaveText(
        dinerText('table.drafts.addedBy', { name: rami, part: '¼' }),
      );

      // Stop sharing: the hummus is Rami's alone again, on every phone.
      sheet = await openShare(page);
      await sheet.getByTestId('share-stop').click();
      await expect(sheet).toBeHidden();
      await expect(myLine(page).getByTestId('draft-shared')).toHaveCount(0);
      await expect(page.getByTestId('draft-notice')).toHaveText(
        dinerText('table.drafts.unshared', { name: pick(HUMMUS) }),
      );
      for (const other of [second.page, third.page]) {
        await expect(other.getByTestId('shared-with-me')).toBeHidden({ timeout: LIVE_WITHIN_MS });
      }
      expect(second.errors).toEqual([]);
      expect(third.errors).toEqual([]);
    } finally {
      await second.context.close();
      await third.context.close();
    }
  });
});
