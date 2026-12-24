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
import { closeTableSheet, dinerText, openTableSheet, watchMenuEvents } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * The phone's Bill tab (P5-T02.b, ADR-070, ADR-071, UX §6.6), in English and Arabic at phone
 * width. One owner per project builds a small restaurant through the API: hummus at $6.01 (so half
 * of it is an odd cent), falafel at $4.50, orders going straight to the kitchen, 10 % service and
 * 11 % VAT inside the prices.
 *
 * - Two phones at one table: a shared hummus shows each person's exact part on the table bar and
 *   on the bill; the host splits the bill equally and back, which the other phone follows; Nour
 *   says they will pay for both, which Rami's phone and staff's bill show; "Request the bill" in
 *   the call sheet opens the Bill tab, and asking there locks the rate and stops both phones from
 *   adding dishes until staff open the table again. A reference picture of the tab in en and ar.
 *   Staff record Nour's payment for both (P5-T03.a): both phones say who is paid and by whom, and
 *   that more came on Rami's bill when staff add a dish for them after it.
 * - Each phone on its own (ADR-067): a phone sees its own part alone, with no split, no table
 *   total and nobody to pay for; asking stops that phone alone while the other goes on ordering,
 *   and staff let it order again from the table's Bill tab.
 *
 * Staff's own bill screen comes with P5-T03.b; until then staff's side is read from the API.
 */

const CONSOLE_URL = process.env.E2E_CONSOLE_URL ?? 'http://localhost:3001';
const NAME = { en: 'Bill Kitchen', ar: 'مطبخ الحساب' } as const;
const HUMMUS = { en: 'Hummus', ar: 'حمص' } as const;
const FALAFEL = { en: 'Falafel', ar: 'فلافل' } as const;
const PEOPLE = {
  rami: { en: 'Rami', ar: 'رامي' },
  nour: { en: 'Nour', ar: 'نور' },
} as const;
/** How long a phone may take to hear another phone's or staff's change and read the bill again. */
const LIVE_WITHIN_MS = 10_000;

const pick = (text: { en: string; ar: string }) => text[localeOf()];

interface Table {
  label: string;
  qrToken: string;
}

interface World {
  owner: BrowserContext;
  api: APIRequestContext;
  rid: string;
  falafelId: string;
  tables: { group: Table; solo: Table };
}

/** What the test reads of staff's bill. */
interface StaffBill {
  session: { status: string };
  money: { rateLocked: boolean };
  people: { participantId: string; totalMinor: number }[];
  totals: { totalMinor: number };
  notes: { payerParticipantId: string; forParticipantIds: string[]; methodHint: string | null }[];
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

/** Another phone: its own browser context with the test's size and language. */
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
}

/** Opens a dish from the menu, with the table sheet closed. */
async function openDish(page: Page, dish: { en: string; ar: string }) {
  await closeTableSheet(page);
  await page.getByRole('link', { name: pick(dish), exact: true }).click();
  const sheet = page.getByRole('dialog', { name: pick(dish) });
  await expect(sheet).toBeVisible();
  return sheet;
}

async function addDish(page: Page, dish: { en: string; ar: string }) {
  const sheet = await openDish(page, dish);
  await sheet.getByTestId('dish-add').click();
  await expect(sheet).toBeHidden();
}

/** Sends the phone's own drafts from **Mine**. */
async function sendMine(page: Page) {
  const sheet = await openTableSheet(page, 'mine');
  await sheet.getByTestId('send-mine').click();
  const confirm = page.getByTestId('send-sheet');
  await expect(confirm).toBeVisible();
  await confirm.getByTestId('send-confirm').click();
  await expect(confirm).toBeHidden();
}

/** The session a phone joined, as it keeps it. */
async function sessionOf(page: Page, table: Table): Promise<string> {
  const ticket = await page.evaluate(
    (key) => window.localStorage.getItem(key),
    `radd.table.${table.qrToken}`,
  );
  return (JSON.parse(ticket ?? '{}') as { sessionId: string }).sessionId;
}

async function staffBill(sid: string): Promise<StaffBill> {
  const response = await world.api.get(
    `${API_URL}/v1/restaurants/${world.rid}/sessions/${sid}/bill`,
  );
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as StaffBill;
}

/** The person cards of the open Bill tab: whose, and the total asked of them. */
const totals = (page: Page) =>
  page
    .getByTestId('bill-card')
    .evaluateAll((cards) =>
      cards.map((card) => [
        card.dataset.me ?? '',
        card.querySelector('[data-testid="bill-card-total"] bdi')?.textContent ?? '',
      ]),
    );

/**
 * Compares the screen with its reference picture, made on CI's Linux machine only: where one is
 * missing, CI prints the new picture (HANDOFF §6) and the comparison is skipped.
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

test.describe.serial('the bill on the phone @smoke', () => {
  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(120_000);
    const locale = localeOf();
    const owner = await browser.newContext({ baseURL: CONSOLE_URL, locale: 'en-US' });
    const ownerPage = await owner.newPage();
    const stamp = `${locale}-${String(Date.now())}`;
    await signUpOwner(ownerPage, `E2E Bill ${stamp}`);
    world = { owner, api: owner.request } as World;

    const { id: rid } = await write<{ id: string }>('post', '/v1/restaurants', {
      name: NAME,
      slug: `e2e-bill-${stamp}`,
    });
    world.rid = rid;
    await write('patch', `/v1/restaurants/${rid}`, {
      defaultLocale: 'en',
      enabledLocales: ['en', 'ar'],
    });
    await write('patch', `/v1/restaurants/${rid}`, {
      orderingMode: 'diner_direct',
      groupOrderingEnabled: true,
      lockNewJoinersDefault: false,
    });
    await write('patch', `/v1/restaurants/${rid}`, {
      serviceChargeBps: 1_000,
      taxRateBps: 1_100,
      taxInclusive: true,
    });
    const { id: categoryId } = await write<{ id: string }>(
      'post',
      `/v1/restaurants/${rid}/categories`,
      { name: { en: 'Starters', ar: 'مقبلات' } },
    );
    await write('post', `/v1/restaurants/${rid}/items`, {
      categoryId,
      name: HUMMUS,
      basePriceMinor: 601,
    });
    const { id: falafelId } = await write<{ id: string }>('post', `/v1/restaurants/${rid}/items`, {
      categoryId,
      name: FALAFEL,
      basePriceMinor: 450,
    });
    world.falafelId = falafelId;
    await write('post', `/v1/restaurants/${rid}/menu/publish`, {});
    const table = async (label: string): Promise<Table> => {
      const { qrToken } = await write<{ qrToken: string }>(
        'post',
        `/v1/restaurants/${rid}/tables`,
        { label },
      );
      return { label, qrToken };
    };
    world.tables = { group: await table('21'), solo: await table('22') };
  });

  test.afterAll(async () => {
    await world.owner.close();
  });

  test('exact parts, the split, “I’ll pay for…”, asking and reopening', async ({
    page,
    browser,
    baseURL,
    locale,
    expectAccessible,
  }, testInfo) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width: 360, height: 780 });
    const table = world.tables.group;
    const rami = pick(PEOPLE.rami);
    const nour = pick(PEOPLE.nour);
    const events = watchMenuEvents(page);
    await joinTable(page, table, rami);
    const second = await phone(browser, baseURL ?? '', locale ?? 'en-US');
    const other = second.page;
    try {
      await joinTable(other, table, nour);
      await expect(page.getByTestId('table-pill')).toHaveAttribute('data-count', '2', {
        timeout: LIVE_WITHIN_MS,
      });

      await test.step('a shared hummus counts for each by their exact part', async () => {
        await addDish(page, HUMMUS);
        const sheet = await openTableSheet(page, 'mine');
        await sheet.getByTestId('draft-share').click();
        const share = page.getByTestId('share-sheet');
        await share
          .getByTestId('share-person')
          .filter({ hasText: nour })
          .getByRole('checkbox')
          .check();
        await share.getByTestId('share-save').click();
        await expect(share).toBeHidden();
        await expect(page.getByTestId('table-bar-total')).toHaveText('$3.01');
        await expect(other.getByTestId('table-bar-total')).toHaveText('$3.00', {
          timeout: LIVE_WITHIN_MS,
        });
      });

      await test.step('nothing sent yet: nothing on the bill, nothing to ask for', async () => {
        const sheet = await openTableSheet(other, 'bill');
        await expect(sheet.getByTestId('bill')).toBeVisible();
        await expect(sheet.getByTestId('bill-card')).toHaveCount(1);
        await expect(sheet.getByTestId('bill-card')).toContainText(
          dinerText('table.bill.nothingYet'),
        );
        await expect(sheet.getByTestId('bill-ask')).toBeDisabled();
        await expect(sheet.getByTestId('pay-for')).toHaveCount(0);
      });

      await test.step('both send: the bill shows each person’s part, mine first', async () => {
        await sendMine(page);
        await addDish(other, FALAFEL);
        await sendMine(other);
        await openTableSheet(page, 'bill');
        await openTableSheet(other, 'bill');
        // $6.01 and $4.50 with 10 % service: $3.31 and $8.25 are exactly the table's $11.56.
        await expect
          .poll(() => totals(page), { timeout: LIVE_WITHIN_MS })
          .toEqual([
            ['true', '$3.31'],
            ['false', '$8.25'],
          ]);
        await expect
          .poll(() => totals(other), { timeout: LIVE_WITHIN_MS })
          .toEqual([
            ['true', '$8.25'],
            ['false', '$3.31'],
          ]);
        const mine = page.getByTestId('bill-card').first();
        await expect(mine.getByTestId('bill-card-name')).toHaveText(
          dinerText('table.bill.you', { name: rami }),
        );
        await expect(mine.getByTestId('bill-line')).toHaveAttribute('data-part', '½');
        await expect(mine.getByTestId('bill-line-amount')).toHaveText('$3.01');
        await expect(mine).toContainText(dinerText('table.bill.service', { percent: '10%' }));
        await expect(mine).toContainText(dinerText('table.bill.taxIncluded'));
        await expect(mine.getByTestId('bill-card-status')).toHaveText(
          dinerText('table.bill.status.unpaid'),
        );
        await expect(page.getByTestId('bill-table-total')).toContainText('$11.56');
        await expect(page).toHaveTitle(new RegExp(pick(NAME)));
        await matchesReference(page, 'table-bill.png', testInfo);
        await expectAccessible();
      });

      await test.step('the host splits it equally, then by person again', async () => {
        await page.getByTestId('split-equal').click();
        for (const each of [page, other]) {
          await expect
            .poll(() => totals(each), { timeout: LIVE_WITHIN_MS })
            .toEqual([
              ['true', '$5.78'],
              ['false', '$5.78'],
            ]);
        }
        // Only the host switches; the others read how it is split.
        await expect(other.getByTestId('split-equal')).toHaveCount(0);
        await expect(other.getByTestId('split-now')).toHaveText(
          dinerText('table.bill.split.equal'),
        );
        await page.getByTestId('split-by-person').click();
        await expect
          .poll(() => totals(other), { timeout: LIVE_WITHIN_MS })
          .toEqual([
            ['true', '$8.25'],
            ['false', '$3.31'],
          ]);
      });

      const sid = await sessionOf(page, table);

      await test.step('Nour will pay for both: Rami’s phone and staff see it', async () => {
        await other.getByTestId('pay-for').click();
        const sheet = other.getByTestId('pay-for-sheet');
        await expect(sheet).toBeVisible();
        const people = sheet.getByTestId('pay-for-person');
        await expect(people).toHaveCount(2);
        await expect(people.first().getByRole('checkbox')).toBeChecked();
        await expect(sheet.getByTestId('pay-for-total')).toContainText('$8.25');
        await people.nth(1).getByRole('checkbox').check();
        await expect(sheet.getByTestId('pay-for-total')).toContainText('$11.56');
        await sheet
          .getByRole('radio', { name: dinerText('table.bill.payFor.method.whish') })
          .check();
        await sheet.getByTestId('pay-for-save').click();
        await expect(sheet).toBeHidden();
        await expect(other.getByTestId('bill-note')).toHaveCount(1);
        await expect(page.getByTestId('bill-note')).toContainText(nour, {
          timeout: LIVE_WITHIN_MS,
        });
        await expect(page.getByTestId('bill-note')).toContainText(
          dinerText('table.bill.payFor.method.whish'),
        );
        const bill = await staffBill(sid);
        expect(bill.notes).toHaveLength(1);
        expect(bill.notes[0]?.methodHint).toBe('whish');
        expect([...(bill.notes[0]?.forParticipantIds ?? [])].sort()).toEqual(
          bill.people.map((person) => person.participantId).sort(),
        );
        // It is a word to staff, not a payment: everyone's part is still to pay.
        expect(bill.totals.totalMinor).toBe(1156);
        await expect(page.getByTestId('bill-card-status').first()).toHaveText(
          dinerText('table.bill.status.unpaid'),
        );
      });

      await test.step('“Request the bill” in the call sheet opens the tab, where Nour asks', async () => {
        await closeTableSheet(other);
        await other.getByTestId('call-staff').click();
        await other.getByTestId('call-request_bill').click();
        await expect(other.getByTestId('call-sheet')).toBeHidden();
        await expect(other.getByTestId('table-sheet')).toHaveAttribute('data-tab', 'bill');
        await other.getByTestId('bill-ask').click();
        const confirm = other.getByTestId('bill-ask-confirm');
        await expect(confirm).toContainText(dinerText('table.bill.ask.body'));
        await confirm
          .getByRole('button', { name: dinerText('table.bill.ask.confirm'), exact: true })
          .click();
        await expect(other.getByTestId('bill-asked')).toBeVisible();
        await expect(other.getByTestId('bill-rate')).toBeVisible();
        await expect(other.getByTestId('bill-ask')).toHaveCount(0);
        await expect(page.getByTestId('bill-asked')).toBeVisible({ timeout: LIVE_WITHIN_MS });
        await expect(page.getByTestId('table-notice')).toHaveText(
          dinerText('table.said.billAsked'),
        );
        await expectAccessible();
        const bill = await staffBill(sid);
        expect(bill.session.status).toBe('bill_requested');
        expect(bill.money.rateLocked).toBe(true);
      });

      await test.step('staff record Nour’s payment for both: each phone says who paid', async () => {
        const { people } = await staffBill(sid);
        const payer = people.find((person) => person.totalMinor === 825)?.participantId;
        await write('post', `/v1/restaurants/${world.rid}/sessions/${sid}/payments`, {
          method: 'whish',
          allocations: people.map(({ participantId, totalMinor }) => ({
            participantId,
            amountMinor: totalMinor,
          })),
          payerParticipantId: payer,
        });
        const covered = page.getByTestId('bill-card').first().getByTestId('bill-card-status');
        await expect(covered).toHaveText(
          dinerText('table.bill.status.coveredBy', { names: nour }),
          { timeout: LIVE_WITHIN_MS },
        );
        await expect(
          other.getByTestId('bill-card').first().getByTestId('bill-card-status'),
        ).toHaveText(dinerText('table.bill.status.paid'), { timeout: LIVE_WITHIN_MS });
        await expect(page.getByTestId('bill-table-total')).toContainText(
          dinerText('table.bill.paidAndLeft', { paid: '$11.56', left: '$0.00' }),
        );
        // Nobody changes the split once somebody paid.
        await expect(page.getByTestId('split-equal')).toBeDisabled();
        await expect(page.getByTestId('bill-added-since')).toHaveCount(0);
        await expectAccessible();
      });

      await test.step('no phone adds a dish until staff open the table again', async () => {
        const sheet = await openTableSheet(page, 'mine');
        await expect(sheet.getByTestId('mine-bill-asked')).toBeVisible();
        await expect(sheet.getByTestId('ready-switch')).toHaveCount(0);
        const dish = await openDish(page, FALAFEL);
        await expect(dish.getByTestId('dish-bill-asked')).toHaveText(
          dinerText('menu.order.problem.SESSION_NOT_OPEN'),
        );
        await expect(dish.getByTestId('dish-add')).toHaveCount(0);

        await write('post', `/v1/restaurants/${world.rid}/sessions/${sid}/reopen`, {});
        await expect(dish.getByTestId('dish-add')).toBeVisible({ timeout: LIVE_WITHIN_MS });
        await dish.getByTestId('dish-add').click();
        await expect(dish).toBeHidden();
        await expect(page.getByTestId('table-bar-button')).toHaveAttribute('data-count', '2');
      });

      await test.step('more on Rami’s bill after the payment: the phone says so', async () => {
        // Added by staff: a phone sends at most once in 10 seconds, and Rami just did.
        const { people } = await staffBill(sid);
        await write('post', `/v1/restaurants/${world.rid}/sessions/${sid}/items`, {
          participantId: people.find((person) => person.totalMinor === 331)?.participantId,
          menuItemId: world.falafelId,
          quantity: 1,
        });
        const sheet = await openTableSheet(page, 'bill');
        const mine = sheet.getByTestId('bill-card').first();
        await expect(mine.getByTestId('bill-added-since')).toBeVisible({
          timeout: LIVE_WITHIN_MS,
        });
        // $3.31 is paid; falafel at $4.50 with 10 % service is $4.95.
        await expect(mine.getByTestId('bill-card-left')).toHaveText(
          dinerText('table.bill.paidAndLeft', { paid: '$3.31', left: '$4.95' }),
        );
        await expect(other.getByTestId('bill-added-since')).toHaveCount(0);
      });

      await test.step('the menu’s analytics hear that the bill was opened', async () => {
        await events.send();
        await expect.poll(() => events.types()).toContain('bill_view');
      });
      expect(second.errors).toEqual([]);
    } finally {
      await second.context.close();
    }
  });

  // Last in the file: it turns group ordering off for the restaurant.
  test('each phone on its own: only my part, and asking stops my phone alone', async ({
    page,
    browser,
    baseURL,
    locale,
    expectAccessible,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 360, height: 780 });
    await write('patch', `/v1/restaurants/${world.rid}`, { groupOrderingEnabled: false });
    const table = world.tables.solo;
    await joinTable(page, table, pick(PEOPLE.rami));
    const second = await phone(browser, baseURL ?? '', locale ?? 'en-US');
    const other = second.page;
    try {
      await joinTable(other, table, pick(PEOPLE.nour));
      await addDish(page, HUMMUS);
      await sendMine(page);
      await addDish(other, FALAFEL);
      await sendMine(other);

      const sheet = await openTableSheet(page, 'bill');
      await expect(sheet.getByRole('tab')).toHaveCount(2);
      // $6.01 and its own part of the service; nothing says what the others had.
      await expect
        .poll(async () => (await totals(page)).map(([me]) => me), { timeout: LIVE_WITHIN_MS })
        .toEqual(['true']);
      await expect(sheet.getByTestId('bill-line')).toHaveCount(1);
      await expect(sheet.getByTestId('bill-line-amount')).toHaveText('$6.01');
      await expect(sheet).not.toContainText(pick(FALAFEL));
      await expect(sheet.getByTestId('bill-split')).toHaveCount(0);
      await expect(sheet.getByTestId('bill-table-total')).toHaveCount(0);
      await expect(sheet.getByTestId('pay-for')).toHaveCount(0);
      await expectAccessible();

      await sheet.getByTestId('bill-ask').click();
      const confirm = sheet.getByTestId('bill-ask-confirm');
      await expect(confirm).toContainText(dinerText('table.bill.ask.bodyAlone'));
      await confirm
        .getByRole('button', { name: dinerText('table.bill.ask.confirm'), exact: true })
        .click();
      await expect(sheet.getByTestId('bill-asked')).toBeVisible();

      await expect(sheet.getByTestId('bill-asked')).toContainText(
        dinerText('table.bill.asked.bodyAlone'),
      );

      const staff = await world.owner.newPage();
      await staff.goto(
        `${CONSOLE_URL}/r/${world.rid}/floor/sessions/${await sessionOf(page, table)}`,
      );
      // The table is still open, and somebody waits for their bill: it opens on the Bill tab.
      const asked = staff.getByTestId('bill-asked-alone');
      await expect(asked).toHaveCount(1);
      await expect(asked).toHaveAttribute('data-person', pick(PEOPLE.rami));
      await expect(staff.getByTestId('ask-for-bill')).toBeVisible();

      // Nour's phone hears nothing of it and goes on ordering.
      await addDish(other, HUMMUS);
      const theirs = await openTableSheet(other, 'mine');
      await expect(theirs.getByTestId('mine-bill-asked')).toHaveCount(0);

      const dish = await openDish(page, FALAFEL);
      await expect(dish.getByTestId('dish-bill-asked')).toBeVisible();
      await expect(dish.getByTestId('dish-add')).toHaveCount(0);
      await asked.getByTestId('reopen-person').click();
      await expect(asked).toHaveCount(0);
      await expect(dish.getByTestId('dish-add')).toBeVisible({ timeout: LIVE_WITHIN_MS });
      expect(second.errors).toEqual([]);
    } finally {
      await second.context.close();
    }
  });
});
