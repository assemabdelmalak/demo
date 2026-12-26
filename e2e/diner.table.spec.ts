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
import { closeTableSheet, dinerText, openTableSheet } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * The table bar and the Table sheet (P4-T07, GROUP_ORDERING §11, UX §6.5), in English and Arabic
 * at phone width. One owner per project builds a small restaurant through the API (hummus and
 * falafel, ordering on with staff approval, group ordering on).
 *
 * - Two phones at one table: the bar shows the people, the dish count and the running total;
 *   the sheet's Mine tab shows the draft with its "Draft" chip and the ready switch; the other
 *   phone hears "Rami is ready to order", and its Table tab shows "1 of 2 ready" and Rami's dish
 *   under Rami. The host alone has the lock switch, which a reload keeps. Tabs and the bar follow
 *   the reading direction. Reference pictures of both tabs in en and ar.
 * - Three phones making random changes (adds, removes, ready) end with the same table on every
 *   phone, and the one the changes add up to (the browser fuzz planned in P4-T04).
 *
 * - Sending (P4-T08.b): "Send my order" opens the send confirmation and the line goes from Draft
 *   to Waiting for approval, which the other phone sees; a price changed since the dish was added
 *   is shown ("Price updated from…") and sent once seen; the host's "Send everyone's ready
 *   orders" sends a ready person's dish, and that person's phone hears it and is no longer ready.
 *
 * - Each phone on its own (P4-T08.c, ADR-067): the owner turns group ordering off, and at a
 *   table opened after that two phones each see only their own dish, with no Table tab, no ready
 *   switch and no **Share**, and each sends its own order; neither ever sees the other's dish.
 *
 * The later chips (in the kitchen, ready, served, not accepted with staff's reason) need staff's
 * decisions, which come with P4-T09.a: their words and their announcements are unit-tested until
 * then (`apps/diner/src/lib/table-sheet.test.ts`).
 */

const CONSOLE_URL = process.env.E2E_CONSOLE_URL ?? 'http://localhost:3001';
const NAME = { en: 'Table Kitchen', ar: 'مطبخ الطاولة' } as const;
const HUMMUS = { en: 'Hummus', ar: 'حمص' } as const;
const FALAFEL = { en: 'Falafel', ar: 'فلافل' } as const;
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
  rid: string;
  falafelId: string;
  tables: { two: Table; fuzz: Table; send: Table; solo: Table };
}

interface Table {
  label: string;
  qrToken: string;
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
 * Another phone: its own browser context with the test's size and language. Chromium logs every
 * 4xx answer as a console error; a test that provokes one on purpose (a price change turning a
 * send back) names its status in `allowed`, and every other console error still fails it.
 */
async function phone(
  browser: Browser,
  baseURL: string,
  locale: string,
  allowed: readonly number[] = [],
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

async function joinTable(page: Page, table: Table, name: string) {
  await page.goto(`/t/${table.qrToken}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(pick(NAME));
  await expect(page.locator('html')).toHaveAttribute('data-live', 'connected');
  await page.getByTestId('table-pill').click();
  const sheet = page.getByTestId('join-sheet');
  await expect(sheet).toBeVisible();
  await sheet.getByLabel(dinerText('table.sheet.name')).fill(name);
  await sheet
    .getByRole('button', { name: dinerText('table.sheet.submit', { label: table.label }) })
    .click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('joined-table')).toHaveAttribute('data-live', 'live');
  await expect(page.getByTestId('table-bar')).toBeVisible();
}

/** Adds one of a dish from the menu, with the table sheet closed. */
async function addDish(page: Page, dish: { en: string; ar: string }) {
  await closeTableSheet(page);
  await page.getByRole('link', { name: pick(dish), exact: true }).click();
  const sheet = page.getByRole('dialog', { name: pick(dish) });
  await expect(sheet).toBeVisible();
  await sheet.getByTestId('dish-add').click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('draft-notice')).toHaveText(
    dinerText('table.drafts.added', { name: pick(dish) }),
  );
}

/**
 * Compares what the phone's screen shows with its reference picture. References are made on CI's
 * Linux machine only: where one is missing, the picture goes to `test-results/new-references/`
 * for CI to print (HANDOFF §6), and the comparison is skipped.
 */
async function matchesReference(page: Page, name: string, testInfo: TestInfo): Promise<void> {
  const options = {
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

/** The table as a phone's Table tab shows it: each person, ready or not, and their lines. */
async function tableView(page: Page) {
  await openTableSheet(page, 'table');
  const views = await page
    .getByTestId('table-sheet')
    .getByTestId('person-group')
    .evaluateAll((groups) =>
      groups.map((group) => ({
        id: group.dataset.personId ?? '',
        ready: group.dataset.ready ?? '',
        lines: Array.from(group.querySelectorAll<HTMLElement>('[data-testid="order-line"]'))
          .map((line) => `${line.dataset.itemId ?? ''}:${line.dataset.status ?? ''}`)
          .sort(),
      })),
    );
  return views.sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** A small seeded random number generator (mulberry32), so a failing run can be repeated. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

test.describe.serial('the table bar and the Table sheet @smoke', () => {
  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(120_000);
    const locale = localeOf();
    const owner = await browser.newContext({ baseURL: CONSOLE_URL, locale: 'en-US' });
    const ownerPage = await owner.newPage();
    const stamp = `${locale}-${String(Date.now())}`;
    await signUpOwner(ownerPage, `E2E Table ${stamp}`);
    world = { owner, api: owner.request } as World;

    const { id: rid } = await write<{ id: string }>('post', '/v1/restaurants', {
      name: NAME,
      slug: `e2e-table-${stamp}`,
    });
    await write('patch', `/v1/restaurants/${rid}`, {
      defaultLocale: 'en',
      enabledLocales: ['en', 'ar'],
    });
    await write('patch', `/v1/restaurants/${rid}`, {
      orderingMode: 'diner_with_approval',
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
    const falafel = await write<{ id: string }>('post', `/v1/restaurants/${rid}/items`, {
      categoryId,
      name: FALAFEL,
      basePriceMinor: 450,
    });
    world.rid = rid;
    world.falafelId = falafel.id;
    await write('post', `/v1/restaurants/${rid}/menu/publish`, {});
    const table = async (label: string): Promise<Table> => {
      const { qrToken } = await write<{ qrToken: string }>(
        'post',
        `/v1/restaurants/${rid}/tables`,
        { label },
      );
      return { label, qrToken };
    };
    world.tables = {
      two: await table('12'),
      fuzz: await table('14'),
      send: await table('15'),
      solo: await table('16'),
    };
  });

  test.afterAll(async () => {
    await world.owner.close();
  });

  test('the bar, Mine and Table, "I’m ready" heard on another phone, the host’s lock', async ({
    page,
    browser,
    baseURL,
    locale,
    expectAccessible,
  }, testInfo) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 360, height: 780 });
    const rami = pick(PEOPLE.rami);
    const nour = pick(PEOPLE.nour);
    const table = world.tables.two;
    await joinTable(page, table, rami);
    const second = await phone(browser, baseURL ?? '', locale ?? 'en-US');
    try {
      await joinTable(second.page, table, nour);

      // The bar: the people, "Table 12", nothing on the order yet.
      const bar = page.getByTestId('table-bar-button');
      await expect(bar).toHaveAttribute('data-count', '0');
      await expect(bar).toContainText(dinerText('table.bar.table', { label: table.label }));
      const nothing = await page.getByTestId('table-bar-total').textContent();

      // The bar reads in the page's direction: the avatars come first, at the start side.
      const avatars = await bar.locator('span').first().boundingBox();
      const total = await page.getByTestId('table-bar-total').boundingBox();
      expect(avatars && total).toBeTruthy();
      if (avatars && total) {
        if (localeOf() === 'ar') expect(avatars.x).toBeGreaterThan(total.x);
        else expect(avatars.x).toBeLessThan(total.x);
      }

      // Rami adds hummus: the bar counts it and adds it up.
      await addDish(page, HUMMUS);
      await expect(bar).toHaveAttribute('data-count', '1');
      await expect(page.getByTestId('table-bar-total')).not.toHaveText(nothing ?? '');
      // The bar's name is its own words (WCAG 2.5.3): checked with the sheet closed.
      await expect(page).toHaveTitle(new RegExp(pick(NAME)));
      await expectAccessible();

      // Mine: the draft with its chip, and "I'm ready".
      const sheet = await openTableSheet(page);
      await expect(sheet.getByRole('heading', { level: 2 })).toHaveText(
        dinerText('table.order.title', { label: table.label }),
      );
      const line = sheet.getByTestId('draft-line');
      await expect(line).toHaveCount(1);
      await expect(line.getByTestId('line-status')).toHaveAttribute('data-chip', 'draft');
      await expect(line.getByTestId('line-status')).toHaveText(dinerText('table.status.draft'));
      const ready = sheet.getByTestId('ready-switch');
      await expect(ready).toHaveAttribute('aria-checked', 'false');
      await expect(page).toHaveTitle(new RegExp(pick(NAME)));
      await matchesReference(page, 'table-mine.png', testInfo);
      await expectAccessible();

      // The tabs follow the reading direction: Mine is at the start side.
      const mine = await sheet.getByTestId('tab-mine').boundingBox();
      const tableTab = await sheet.getByTestId('tab-table').boundingBox();
      if (mine && tableTab) {
        if (localeOf() === 'ar') expect(mine.x).toBeGreaterThan(tableTab.x);
        else expect(mine.x).toBeLessThan(tableTab.x);
      }

      await ready.click();
      await expect(ready).toHaveAttribute('aria-checked', 'true');

      // Nour's phone says so, and its Table tab shows it.
      await expect(second.page.getByTestId('table-notice')).toHaveText(
        dinerText('table.said.ready', { name: rami }),
        { timeout: LIVE_WITHIN_MS },
      );
      const other = await openTableSheet(second.page, 'table');
      await expect(other.getByTestId('ready-count')).toHaveText(
        dinerText('table.order.readyCount', { ready: '1', of: '2' }),
      );
      const groups = other.getByTestId('person-group');
      await expect(groups).toHaveCount(2);
      await expect(groups.first().getByTestId('person-name')).toHaveText(
        dinerText('table.order.you', { name: nour }),
      );
      const ramis = groups.nth(1);
      await expect(ramis.getByTestId('person-name')).toHaveText(rami);
      await expect(ramis).toHaveAttribute('data-ready', 'true');
      await expect(ramis.getByTestId('order-line')).toHaveCount(1);
      await expect(ramis.getByTestId('order-line-name')).toHaveText(pick(HUMMUS));
      await expect(ramis.getByTestId('line-status')).toHaveAttribute('data-chip', 'draft');
      // Only the host can lock the table.
      await expect(other.getByTestId('lock-switch')).toHaveCount(0);

      // Rami's Table tab: the host's lock, kept after a reload.
      const own = await openTableSheet(page, 'table');
      await expect(own.getByTestId('ready-count')).toHaveText(
        dinerText('table.order.readyCount', { ready: '1', of: '2' }),
      );
      await expect(own.getByTestId('person-group').first().getByTestId('person-name')).toHaveText(
        dinerText('table.order.you', { name: rami }),
      );
      await matchesReference(page, 'table-table.png', testInfo);
      await expectAccessible();
      const lock = own.getByTestId('lock-switch');
      await expect(lock).toHaveAttribute('aria-checked', 'false');
      await lock.click();
      await expect(lock).toHaveAttribute('aria-checked', 'true');
      await page.reload();
      await expect(page.getByTestId('joined-table')).toHaveAttribute('data-live', 'live');
      await expect(
        (await openTableSheet(page, 'table')).getByTestId('lock-switch'),
      ).toHaveAttribute('aria-checked', 'true');

      // Nour says they're ready too: Rami's phone hears it.
      await closeTableSheet(page);
      const theirs = await openTableSheet(second.page, 'mine');
      await theirs.getByTestId('ready-switch').click();
      await expect(page.getByTestId('table-notice')).toHaveText(
        dinerText('table.said.ready', { name: nour }),
        { timeout: LIVE_WITHIN_MS },
      );
      expect(second.errors).toEqual([]);
    } finally {
      await second.context.close();
    }
  });

  test('three phones making random changes end with the same table everywhere', async ({
    page,
    browser,
    baseURL,
    locale,
  }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width: 360, height: 780 });
    const table = world.tables.fuzz;
    const others = [
      await phone(browser, baseURL ?? '', locale ?? 'en-US'),
      await phone(browser, baseURL ?? '', locale ?? 'en-US'),
    ];
    const phones = [page, ...others.map((other) => other.page)];
    const names = [pick(PEOPLE.rami), pick(PEOPLE.nour), pick(PEOPLE.lina)];
    const seed = Date.now() % 1_000_000;
    test.info().annotations.push({ type: 'fuzz seed', description: String(seed) });
    const random = seeded(seed);
    const drafts = [0, 0, 0];
    const ready = [false, false, false];
    try {
      for (const [index, phonePage] of phones.entries()) {
        await joinTable(phonePage, table, names[index] ?? '');
      }
      for (let step = 0; step < 9; step += 1) {
        const who = Math.floor(random() * phones.length);
        const at = phones[who];
        if (!at) continue;
        const roll = random();
        if (roll < 0.5 || drafts[who] === 0) {
          await addDish(at, random() < 0.5 ? HUMMUS : FALAFEL);
          drafts[who] = (drafts[who] ?? 0) + 1;
        } else if (roll < 0.75) {
          const sheet = await openTableSheet(at, 'mine');
          const lines = sheet.getByTestId('my-drafts').getByTestId('draft-line');
          await expect(lines).toHaveCount(drafts[who] ?? 0);
          await lines.first().getByTestId('draft-remove').click();
          drafts[who] = (drafts[who] ?? 0) - 1;
          await expect(lines).toHaveCount(drafts[who] ?? 0);
        } else {
          const sheet = await openTableSheet(at, 'mine');
          await sheet.getByTestId('ready-switch').click();
          ready[who] = !ready[who];
          await expect(sheet.getByTestId('ready-switch')).toHaveAttribute(
            'aria-checked',
            String(ready[who]),
          );
        }
      }

      // Every phone ends with the same table, and it is what the changes add up to.
      const views = () => Promise.all(phones.map((phonePage) => tableView(phonePage)));
      await expect
        .poll(async () => new Set((await views()).map((view) => JSON.stringify(view))).size, {
          timeout: LIVE_WITHIN_MS,
        })
        .toBe(1);
      const [view] = await views();
      expect(view?.map((group) => group.lines.length).sort()).toEqual([...drafts].sort());
      expect(view?.filter((group) => group.ready === 'true')).toHaveLength(
        ready.filter(Boolean).length,
      );
      for (const other of others) expect(other.errors).toEqual([]);
    } finally {
      for (const other of others) await other.context.close();
    }
  });

  test('sending: my order, a price change seen first, the host sends the ready ones @group', async ({
    page,
    browser,
    baseURL,
    locale,
    expectAccessible,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 360, height: 780 });
    const rami = pick(PEOPLE.rami);
    const nour = pick(PEOPLE.nour);
    const table = world.tables.send;
    await joinTable(page, table, rami);
    // Nour's first send is turned back on purpose: `409 PRICE_CHANGED`.
    const second = await phone(browser, baseURL ?? '', locale ?? 'en-US', [409]);
    try {
      await joinTable(second.page, table, nour);

      // Rami sends his hummus from Mine, through the send confirmation.
      await addDish(page, HUMMUS);
      let sheet = await openTableSheet(page, 'mine');
      await sheet.getByTestId('send-mine').click();
      const confirm = page.getByTestId('send-sheet');
      await expect(confirm).toBeVisible();
      await expect(confirm.getByRole('heading', { level: 2 })).toHaveText(
        dinerText('table.send.mine'),
      );
      await expect(confirm.getByTestId('send-line')).toHaveCount(1);
      await expect(confirm.getByTestId('send-line-name')).toHaveText(pick(HUMMUS));
      await expect(confirm.getByTestId('send-total')).toBeVisible();
      await expectAccessible();
      await confirm
        .getByRole('button', { name: dinerText('table.send.toStaff'), exact: true })
        .click();
      const ramiSentAt = Date.now();
      await expect(confirm).toBeHidden();
      await expect(sheet.getByTestId('my-drafts')).toBeHidden();
      const sent = sheet.getByTestId('my-sent').getByTestId('order-line');
      await expect(sent).toHaveCount(1);
      await expect(sent.getByTestId('line-status')).toHaveAttribute('data-chip', 'waiting');
      await expect(page.getByTestId('table-notice')).toHaveText(
        dinerText('table.said.line', {
          name: pick(HUMMUS),
          status: dinerText('table.status.waiting'),
        }),
      );
      // Nothing left to send: the button is gone.
      await expect(sheet.getByTestId('send-mine')).toHaveCount(0);

      // Nour's phone sees Rami's dish waiting for approval.
      const theirTable = await openTableSheet(second.page, 'table');
      const ramis = theirTable.getByTestId('person-group').nth(1);
      await expect(ramis.getByTestId('line-status')).toHaveAttribute('data-chip', 'waiting', {
        timeout: LIVE_WITHIN_MS,
      });
      // Only the host sends everyone's.
      await expect(theirTable.getByTestId('send-all-ready')).toHaveCount(0);

      // Nour adds falafel; the restaurant then raises its price. The first send shows the new
      // price and sends nothing; the second, once seen, goes.
      await addDish(second.page, FALAFEL);
      await write('patch', `/v1/restaurants/${world.rid}/items/${world.falafelId}`, {
        basePriceMinor: 500,
      });
      await write('post', `/v1/restaurants/${world.rid}/menu/publish`, {});
      const theirs = await openTableSheet(second.page, 'mine');
      await theirs.getByTestId('send-mine').click();
      const theirConfirm = second.page.getByTestId('send-sheet');
      await expect(theirConfirm.getByTestId('send-line-price')).toHaveCount(0);
      await theirConfirm.getByTestId('send-confirm').click();
      await expect(theirConfirm.getByTestId('send-problem')).toHaveAttribute(
        'data-problem',
        'PRICE_CHANGED',
      );
      await expect(theirConfirm.getByTestId('send-line-price')).toBeVisible();
      await expect(theirConfirm.getByTestId('send-price-note')).toHaveText(
        dinerText('table.send.priceNote'),
      );
      await expect(theirs.getByTestId('draft-line')).toHaveCount(1);
      await theirConfirm.getByTestId('send-confirm').click();
      await expect(theirConfirm).toBeHidden();
      await expect(
        theirs.getByTestId('my-sent').getByTestId('line-status').first(),
      ).toHaveAttribute('data-chip', 'waiting');

      // Nour adds hummus and says they're ready; Rami, the host, sends the ready ones.
      await addDish(second.page, HUMMUS);
      await (await openTableSheet(second.page, 'mine')).getByTestId('ready-switch').click();
      sheet = await openTableSheet(page, 'table');
      await expect(sheet.getByTestId('ready-count')).toHaveText(
        dinerText('table.order.readyCount', { ready: '1', of: '2' }),
        { timeout: LIVE_WITHIN_MS },
      );
      const sendReady = sheet.getByTestId('send-all-ready');
      await expect(sendReady).toBeEnabled();
      // One send a person in 10 seconds (API §8): Rami sent his own a moment ago.
      await page.waitForTimeout(Math.max(0, ramiSentAt + 10_500 - Date.now()));
      await sendReady.click();
      const all = page.getByTestId('send-sheet');
      await expect(all).toHaveAttribute('data-mode', 'all_ready');
      await expect(all.getByTestId('send-group')).toHaveCount(1);
      await expect(all.getByTestId('send-line-name')).toHaveText(pick(HUMMUS));
      await all.getByTestId('send-confirm').click();
      await expect(all).toBeHidden();

      // Nour's phone hears it, and Nour is no longer marked ready.
      await expect(second.page.getByTestId('table-notice')).toContainText(
        dinerText('table.status.waiting'),
        { timeout: LIVE_WITHIN_MS },
      );
      const nours = await openTableSheet(second.page, 'mine');
      await expect(nours.getByTestId('ready-switch')).toHaveAttribute('aria-checked', 'false');
      await expect(nours.getByTestId('my-drafts')).toBeHidden();
      await expect(nours.getByTestId('my-sent').getByTestId('order-line')).toHaveCount(2);
      expect(second.errors).toEqual([]);
    } finally {
      await second.context.close();
    }
  });

  // Last in the file: it turns group ordering off for the restaurant (the earlier tables' sessions
  // keep theirs, as a live session does).
  test('each phone on its own: neither sees the other’s dish, each sends its own', async ({
    page,
    browser,
    baseURL,
    locale,
    expectAccessible,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 360, height: 780 });
    await write('patch', `/v1/restaurants/${world.rid}`, { groupOrderingEnabled: false });
    const table = world.tables.solo;
    await joinTable(page, table, pick(PEOPLE.rami));
    const second = await phone(browser, baseURL ?? '', locale ?? 'en-US');
    try {
      await joinTable(second.page, table, pick(PEOPLE.lina));

      await addDish(page, HUMMUS);
      await addDish(second.page, FALAFEL);

      // Rami's order: his hummus only, and none of the group's controls.
      const mine = await openTableSheet(page, 'mine');
      await expect(mine.getByTestId('mine-tab')).toHaveAttribute('data-solo', 'true');
      // Mine and Bill (P5-T02.b), no Table.
      await expect(mine.getByRole('tab')).toHaveCount(2);
      await expect(mine.getByTestId('tab-table')).toHaveCount(0);
      await expect(mine.getByTestId('ready-switch')).toHaveCount(0);
      await expect(mine.getByTestId('draft-share')).toHaveCount(0);
      await expect(mine.getByTestId('send-all-ready')).toHaveCount(0);
      await expect(mine).toContainText(dinerText('table.order.soloDescription'));
      await expect(mine.getByTestId('draft-name')).toHaveText([pick(HUMMUS)]);
      await expect(page.getByTestId('table-bar-button')).toHaveAttribute('data-count', '1');
      await expectAccessible();

      // Rami sends his own; Lina's phone shows nothing of it.
      await mine.getByTestId('send-mine').click();
      const confirm = page.getByTestId('send-sheet');
      await expect(confirm.getByTestId('send-line-name')).toHaveText([pick(HUMMUS)]);
      await confirm.getByTestId('send-confirm').click();
      await expect(confirm).toBeHidden();
      await expect(mine.getByTestId('my-sent').getByTestId('line-status')).toHaveAttribute(
        'data-chip',
        'waiting',
      );

      const theirs = await openTableSheet(second.page, 'mine');
      await expect(theirs.getByTestId('draft-name')).toHaveText([pick(FALAFEL)]);
      await expect(theirs.getByTestId('my-sent')).toBeHidden();
      await expect(second.page.getByTestId('table-bar-button')).toHaveAttribute('data-count', '1');
      // Lina sends hers too: a second, separate order for the same table.
      await theirs.getByTestId('send-mine').click();
      const theirConfirm = second.page.getByTestId('send-sheet');
      await expect(theirConfirm.getByTestId('send-line-name')).toHaveText([pick(FALAFEL)]);
      await theirConfirm.getByTestId('send-confirm').click();
      await expect(theirConfirm).toBeHidden();
      await expect(theirs.getByTestId('my-sent').getByTestId('order-line')).toHaveCount(1);

      // After both sends and a reload, each phone still holds only its own dish.
      await page.reload();
      await expect(page.getByTestId('joined-table')).toHaveAttribute('data-live', 'live');
      const again = await openTableSheet(page, 'mine');
      await expect(again.getByTestId('my-sent').getByTestId('order-line')).toHaveCount(1);
      await expect(again).not.toContainText(pick(FALAFEL));
      await expect(theirs).not.toContainText(pick(HUMMUS));
      expect(second.errors).toEqual([]);
    } finally {
      await second.context.close();
    }
  });
});
