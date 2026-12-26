import { randomUUID } from 'node:crypto';

import { type Browser, type BrowserContext, type Page } from '@playwright/test';

import { API_URL, format, localeOf, signUpOwner, text } from './console-helpers';
import { dinerText, openTableSheet } from './diner-helpers';
import { expect, test } from './fixtures';
import {
  addDish,
  closeTable,
  confirmSend,
  type Cookies,
  demoShot,
  getReady,
  LIVE_WITHIN_MS,
  newMember,
  openFloor,
  openTableDetail,
  ownerWrites,
  PEOPLE,
  type Phone,
  phone,
  pick,
  roundFrom,
  shareWith,
} from './group-helpers';
import { joinTable, sessionOf } from './phone-helpers';

/**
 * The group ordering suite's scenario 6 (P5-T06, TESTING §4), in English (tablet-console) and
 * Arabic (tablet-console-ar): one table's whole evening, from three phones ordering to the owner's
 * daily report. It is GROUP_ORDERING §7.5's worked example, so every amount is known to the cent:
 * 10 % service, 11 % VAT inside the prices, 89,500 LBP to the dollar, pounds to the nearest 5,000.
 *
 * - Rami (host) has a shish taouk ($12.00), Nour a fattoush ($6.50) and two lemonades ($8.00),
 *   Karim a mixed grill ($18.00), and they share a hummus ($5.00). Everyone gets ready, Rami sends
 *   for all and the waiter accepts.
 * - Every phone's Bill tab: Rami $15.04, Nour $17.79, Karim $21.62, the table $54.45, and pounds.
 * - Rami will pay for Nour too and asks for the bill. The rate locks: the owner's new rate a moment
 *   later changes no phone, not even one that loads again (E19).
 * - The waiter records Rami's $30 and 300,000 LBP for both, giving 45,000 LBP back, then Karim's
 *   card with a $2.00 tip. Nothing is left to pay, and the waiter closes the table.
 * - Every phone thanks its person and opens their own receipt, now final, with nobody else's dishes.
 * - The owner's daily report shows the same money: the bill, both ways to pay, the tip and what each
 *   cash drawer gained.
 *
 * The restaurant is the scenario's own, because the report counts every table closed that day. It
 * saves the Phase 5 demo checkpoint's pictures as it goes (`demoShot`).
 */

const CONSOLE_URL = process.env.E2E_CONSOLE_URL ?? 'http://localhost:3001';
const DEMO_PHASE = 'phase-05';
const NAME = { en: 'Sunday Lunch', ar: 'غداء الأحد' } as const;
const TAOUK = { en: 'Shish taouk', ar: 'شيش طاووق' } as const;
const FATTOUSH = { en: 'Fattoush', ar: 'فتوش' } as const;
const LEMONADE = { en: 'Lemonade', ar: 'ليموناضة' } as const;
const GRILL = { en: 'Mixed grill', ar: 'مشاوي مشكلة' } as const;
const HUMMUS = { en: 'Hummus', ar: 'حمص' } as const;
const DISHES = [TAOUK, FATTOUSH, LEMONADE, GRILL, HUMMUS];
/** A new rate the owner sets while the table waits to pay. */
const NEW_RATE = 100_000;

interface World {
  owner: BrowserContext;
  rid: string;
  /** The waiter's sign-in, without a language cookie. */
  waiter: Cookies;
}

let world: World;

interface Report {
  tables: number;
  covers: number;
  dishesSold: number;
  money: {
    itemsMinor: number;
    serviceMinor: number;
    totalMinor: number;
    paidMinor: number;
    unsettledMinor: number;
    tipMinor: number;
  }[];
}

interface StaffBill {
  session: { status: string };
  money: { lbpRate: number; rateLocked: boolean };
  totals: { totalMinor: number; paidMinor: number; dueMinor: number };
}

async function ownerReads<T>(path: string): Promise<T> {
  const response = await world.owner.request.get(`${API_URL}/v1/restaurants/${world.rid}/${path}`);
  expect(response.ok(), `${path}: ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}

/** The person cards of a phone's open Bill tab, its own first: dollars, then pounds. */
const cardsOf = (page: Page) =>
  page
    .getByTestId('bill-card')
    .evaluateAll((cards) =>
      cards.map((card) =>
        [
          card.dataset.me === 'true' ? 'me' : 'other',
          ...Array.from(card.querySelectorAll('[data-testid="bill-card-total"] bdi')).map(
            (amount) => /[\d.,]*\d/.exec(amount.textContent)?.[0] ?? '',
          ),
        ].join(' '),
      ),
    );

/** A phone's own card on its open Bill tab. */
const ownCard = (page: Page) => page.locator('[data-testid="bill-card"][data-me="true"]');

test.describe('group ordering: the bill @group', () => {
  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(240_000);
    const stamp = `${localeOf()}-${String(Date.now())}-${randomUUID().slice(0, 4)}`;
    const owner = await browser.newContext({ baseURL: CONSOLE_URL, locale: 'en-US' });
    await signUpOwner(await owner.newPage(), `E2E Group bill ${stamp}`);
    const { id: rid } = await ownerWrites<{ id: string }>(owner, 'post', '/v1/restaurants', {
      name: NAME,
      slug: `e2e-group-bill-${stamp}`.toLowerCase(),
    });
    const base = `/v1/restaurants/${rid}`;
    await ownerWrites(owner, 'patch', base, { defaultLocale: 'en', enabledLocales: ['en', 'ar'] });
    await ownerWrites(owner, 'patch', base, {
      orderingMode: 'diner_with_approval',
      groupOrderingEnabled: true,
      lockNewJoinersDefault: false,
    });
    await ownerWrites(owner, 'patch', base, {
      serviceChargeBps: 1_000,
      taxRateBps: 1_100,
      taxInclusive: true,
    });
    const { id: categoryId } = await ownerWrites<{ id: string }>(
      owner,
      'post',
      `${base}/categories`,
      { name: { en: 'Lunch', ar: 'الغداء' } },
    );
    const prices = [1_200, 650, 400, 1_800, 500];
    for (const [index, name] of DISHES.entries()) {
      await ownerWrites(owner, 'post', `${base}/items`, {
        categoryId,
        name,
        basePriceMinor: prices[index],
      });
    }
    await ownerWrites(owner, 'post', `${base}/menu/publish`, {});
    const waiter = await newMember(browser, owner, 'staff', 'Rita Waiter');
    world = { owner, rid, waiter };
  });

  test.afterAll(async () => {
    await world.owner.close();
  });

  test('6. three people order, one pays for two, the table closes and the report adds up', async ({
    page,
    browser,
    allowFailedRequests,
  }) => {
    test.setTimeout(300_000);
    // Closing right after a payment can end the table while its bill is being read once more.
    allowFailedRequests(410);
    const label = '7';
    const rami = pick(PEOPLE.rami);
    const nour = pick(PEOPLE.nour);
    const karim = pick(PEOPLE.karim);
    const base = `/v1/restaurants/${world.rid}`;
    const { qrToken } = await ownerWrites<{ qrToken: string }>(
      world.owner,
      'post',
      `${base}/tables`,
      { label },
    );
    await page.context().addCookies(world.waiter);
    const all = await threePhones(browser);
    const [a, b, c] = all;
    let sid = '';
    const card = (name: string) =>
      page.locator(`[data-testid="staff-bill-card"][data-person="${name}"]`);
    const dialog = page.getByTestId('record-payment-dialog');
    const person = (name: string) =>
      dialog.locator(`[data-testid="pay-person"][data-person="${name}"]`);

    try {
      await test.step('Rami, Nour and Karim join and choose, sharing a hummus', async () => {
        await openFloor(page, world.rid);
        await joinTable(a.page, qrToken, label, rami);
        await joinTable(b.page, qrToken, label, nour);
        await joinTable(c.page, qrToken, label, karim);
        sid = await sessionOf(a.page, qrToken);
        await expect(a.page.getByTestId('table-pill')).toHaveAttribute('data-count', '3', {
          timeout: LIVE_WITHIN_MS,
        });
        await addDish(a.page, TAOUK);
        await addDish(a.page, HUMMUS);
        await shareWith(a.page, HUMMUS, [nour, karim]);
        await addDish(b.page, FATTOUSH);
        await addDish(b.page, LEMONADE, 2);
        await addDish(c.page, GRILL);
      });

      await test.step('Rami sends for everyone and the waiter accepts', async () => {
        for (const each of [c, b, a]) await getReady(each.page);
        const sheet = await openTableSheet(a.page, 'table');
        await expect(sheet.getByTestId('ready-count')).toHaveText(
          dinerText('table.order.readyCount', { ready: '3', of: '3' }),
          { timeout: LIVE_WITHIN_MS },
        );
        await sheet.getByTestId('send-all-ready').click();
        await confirmSend(a.page);
        const round = roundFrom(page, label, rami);
        await expect(round).toBeVisible({ timeout: LIVE_WITHIN_MS });
        await expect(round.getByTestId('floor-line')).toHaveCount(5);
        await round
          .getByRole('button', { name: text('floor.round.acceptAll'), exact: true })
          .click();
        await expect(round).toHaveCount(0);
      });

      await test.step('every phone shows the same bill, to the cent, its own part first', async () => {
        const parts = {
          rami: '15.04 1,345,000',
          nour: '17.79 1,590,000',
          karim: '21.62 1,935,000',
        };
        for (const [each, own, ...others] of [
          [a, parts.rami, parts.nour, parts.karim],
          [b, parts.nour, parts.rami, parts.karim],
          [c, parts.karim, parts.rami, parts.nour],
        ] as const) {
          await openTableSheet(each.page, 'bill');
          await expect
            .poll(() => cardsOf(each.page), { timeout: LIVE_WITHIN_MS })
            .toEqual([`me ${own}`, ...others.map((other) => `other ${other}`)]);
          const total = each.page.getByTestId('bill-table-total');
          await expect(total).toContainText('$54.45');
          await expect(total).toContainText('4,875,000');
        }
        // The hummus in three: the odd cents go to who joined first.
        const share = (each: Phone) => ownCard(each.page).locator('[data-part="⅓"]');
        await expect(share(a).getByTestId('bill-line-amount')).toHaveText('$1.67');
        await expect(share(b).getByTestId('bill-line-amount')).toHaveText('$1.67');
        await expect(share(c).getByTestId('bill-line-amount')).toHaveText('$1.66');
        await demoShot(a.page, DEMO_PHASE, 'phone-rami-bill');
      });

      await test.step('Rami will pay for Nour too, which every phone says', async () => {
        await a.page.getByTestId('pay-for').click();
        const sheet = a.page.getByTestId('pay-for-sheet');
        await sheet
          .getByTestId('pay-for-person')
          .filter({ hasText: nour })
          .getByRole('checkbox')
          .check();
        await expect(sheet.getByTestId('pay-for-total')).toContainText('$32.83');
        await demoShot(a.page, DEMO_PHASE, 'phone-rami-pays-for-nour');
        await sheet.getByTestId('pay-for-save').click();
        await expect(sheet).toBeHidden();
        for (const each of [b, c]) {
          const note = each.page.getByTestId('bill-note');
          await expect(note).toHaveCount(1, { timeout: LIVE_WITHIN_MS });
          await expect(note).toContainText(rami);
          await expect(note).toContainText(nour);
        }
      });

      await test.step('he asks for the bill: the rate locks, whatever the owner sets next', async () => {
        const sheet = a.page.getByTestId('table-sheet');
        await sheet.getByTestId('bill-ask').click();
        await sheet
          .getByTestId('bill-ask-confirm')
          .getByRole('button', { name: dinerText('table.bill.ask.confirm'), exact: true })
          .click();
        for (const each of all) {
          await expect(each.page.getByTestId('bill-asked')).toBeVisible({
            timeout: LIVE_WITHIN_MS,
          });
          await expect(each.page.getByTestId('bill-rate')).toHaveText(
            dinerText('table.bill.asked.rate', { rate: '89,500' }),
          );
        }
        await ownerWrites(world.owner, 'put', `${base}/exchange-rate`, { lbpRate: NEW_RATE });
        expect(await ownerReads<StaffBill>(`sessions/${sid}/bill`)).toMatchObject({
          session: { status: 'bill_requested' },
          money: { lbpRate: 89_500, rateLocked: true },
          totals: { totalMinor: 5_445, paidMinor: 0, dueMinor: 5_445 },
        });
        // Karim's phone loads again: the same bill, at the rate it was asked for.
        await c.page.reload();
        await expect(c.page.getByTestId('joined-table')).toHaveAttribute('data-live', 'live');
        await openTableSheet(c.page, 'bill');
        await expect(ownCard(c.page).getByTestId('bill-card-total')).toContainText('1,935,000');
        await expect(c.page.getByTestId('bill-rate')).toContainText('89,500');
      });

      await test.step('the waiter opens the table on its bill, with Rami’s note', async () => {
        const tile = page.locator(`[data-testid="floor-table"][data-table="${label}"]`);
        await expect(tile).toHaveAttribute('data-state', 'bill', { timeout: LIVE_WITHIN_MS });
        await demoShot(page, DEMO_PHASE, 'floor-bill-asked');
        await openTableDetail(page, label);
        await expect(page.getByTestId('tab-bill')).toHaveAttribute('aria-selected', 'true');
        await expect(card(rami).getByTestId('staff-bill-card-total')).toContainText('$15.04');
        await expect(card(nour).getByTestId('staff-bill-card-total')).toContainText('$17.79');
        await expect(card(karim).getByTestId('staff-bill-card-total')).toContainText('$21.62');
        await expect(page.getByTestId('staff-bill-total')).toContainText('4,875,000');
        await expect(page.getByTestId('staff-bill-note')).toContainText(nour);
        await expect(page.getByTestId('staff-bill')).toContainText(
          format('floor.bill.rateLocked', { rate: '89,500' }),
        );
        await demoShot(page, DEMO_PHASE, 'staff-bill', { fullPage: true });
      });

      await test.step('dollars and pounds for Rami and Nour, with pounds back', async () => {
        await card(rami).getByTestId('record-person').click();
        await expect(person(rami).getByRole('checkbox')).toBeChecked();
        await expect(person(nour).getByRole('checkbox')).toBeChecked();
        await expect(person(karim).getByRole('checkbox')).not.toBeChecked();
        await expect(dialog.getByTestId('pay-total')).toContainText('$32.83');
        await dialog.getByTestId('pay-tendered-USD').fill('30');
        await expect(dialog.getByTestId('pay-cash')).toHaveAttribute('data-state', 'missing');
        await expect(dialog.getByTestId('pay-cash')).toContainText('$2.83');
        // $2.83 is 253,285 LBP at the locked rate, so 300,000 gives 45,000 back.
        await dialog.getByTestId('pay-tendered-LBP').fill('300000');
        await expect(dialog.getByTestId('pay-change-LBP')).toHaveValue('45000');
        await expect(dialog.getByTestId('pay-change-USD')).toHaveValue('');
        await expect(dialog.getByTestId('pay-cash')).toHaveAttribute('data-state', 'right');
        await dialog.getByTestId('pay-save').scrollIntoViewIfNeeded();
        await demoShot(page, DEMO_PHASE, 'staff-record-mixed-cash');
        await dialog.getByTestId('pay-save').click();
        await expect(dialog).toBeHidden();
        await expect(card(rami)).toHaveAttribute('data-status', 'paid');
        await expect(card(nour)).toHaveAttribute('data-status', 'covered_by');
        await expect(card(karim)).toHaveAttribute('data-status', 'unpaid');
        const payment = page.getByTestId('staff-payment');
        await expect(payment).toHaveCount(1);
        for (const amount of ['$32.83', '$30.00', '300,000', '45,000']) {
          await expect(payment).toContainText(amount);
        }
        await expect(ownCard(a.page).getByTestId('bill-card-status')).toHaveText(
          dinerText('table.bill.status.paid'),
          { timeout: LIVE_WITHIN_MS },
        );
        await expect(ownCard(b.page).getByTestId('bill-card-status')).toHaveText(
          dinerText('table.bill.status.coveredBy', { names: rami }),
          { timeout: LIVE_WITHIN_MS },
        );
        await expect(ownCard(c.page).getByTestId('bill-card-status')).toHaveText(
          dinerText('table.bill.status.unpaid'),
        );
        await demoShot(b.page, DEMO_PHASE, 'phone-nour-covered-by-rami');
      });

      await test.step('Karim pays by card with a tip: nothing is left', async () => {
        await page.getByTestId('record-payment').click();
        await expect(dialog.getByTestId('pay-person')).toHaveCount(1);
        await dialog.getByTestId('pay-method-card').click();
        await expect(person(karim).getByRole('textbox')).toHaveValue('21.62');
        await dialog.getByTestId('pay-tip').fill('2');
        await expect(dialog.getByTestId('pay-total')).toContainText('$23.62');
        await dialog.getByTestId('pay-save').click();
        await expect(dialog).toBeHidden();
        await expect(page.getByTestId('staff-bill-settled')).toBeVisible();
        for (const each of all) {
          await expect(each.page.getByTestId('bill-table-total')).toContainText(
            dinerText('table.bill.paidAndLeft', { paid: '$54.45', left: '$0.00' }),
            { timeout: LIVE_WITHIN_MS },
          );
        }
        expect((await ownerReads<StaffBill>(`sessions/${sid}/bill`)).totals).toMatchObject({
          totalMinor: 5_445,
          paidMinor: 5_445,
          dueMinor: 0,
        });
        await demoShot(page, DEMO_PHASE, 'staff-bill-settled', { fullPage: true });
      });

      await test.step('the waiter closes the table: each phone has its own final receipt', async () => {
        await closeTable(page);
        for (const [each, who, status, total, pounds, vat, own] of [
          [a, 'rami', 'paid', '$15.04', '1,345,000', '$1.49', [TAOUK, HUMMUS]],
          [b, 'nour', 'covered_by', '$17.79', '1,590,000', '$1.77', [FATTOUSH, LEMONADE, HUMMUS]],
          [c, 'karim', 'paid', '$21.62', '1,935,000', '$2.14', [GRILL, HUMMUS]],
        ] as const) {
          const thanks = each.page.getByTestId('thank-you');
          await expect(thanks).toBeVisible({ timeout: LIVE_WITHIN_MS });
          const [receipt] = await Promise.all([
            each.context.waitForEvent('page'),
            thanks.getByTestId('view-receipt').click(),
          ]);
          await expect(receipt.getByTestId('receipt')).toHaveAttribute('data-final', 'true');
          await expect(receipt.getByTestId('receipt')).toHaveAttribute('data-status', status);
          await expect(receipt.getByTestId('receipt-name')).toHaveText(pick(PEOPLE[who]));
          await expect(receipt.getByTestId('receipt-total')).toContainText(total);
          await expect(receipt.getByTestId('receipt-total')).toContainText(pounds);
          await expect(receipt.getByTestId('receipt-sums')).toContainText(vat);
          await expect(receipt.getByTestId('receipt-line')).toHaveCount(own.length);
          const mine = new Set<string>(own.map(pick));
          for (const dish of DISHES.map(pick)) {
            await expect(receipt.getByTestId('receipt-line').filter({ hasText: dish })).toHaveCount(
              mine.has(dish) ? 1 : 0,
            );
          }
          if (each === b) {
            await expect(receipt.getByTestId('receipt-status')).toHaveText(
              dinerText('receipt.status.coveredBy', { names: rami }),
            );
          }
          await demoShot(receipt, DEMO_PHASE, `receipt-${who}`, { fullPage: true });
          await receipt.close();
        }
        await demoShot(a.page, DEMO_PHASE, 'phone-rami-thank-you');
      });

      await test.step('the owner’s daily report shows the same money', async () => {
        const report = await ownerReads<Report>('reports/daily');
        expect(report).toMatchObject({ tables: 1, covers: 3, dishesSold: 6 });
        expect(report.money).toHaveLength(1);
        expect(report.money[0]).toMatchObject({
          itemsMinor: 4_950,
          serviceMinor: 495,
          totalMinor: 5_445,
          paidMinor: 5_445,
          unsettledMinor: 0,
          tipMinor: 200,
        });

        const owner = await world.owner.newPage();
        await owner.goto(`/r/${world.rid}/reports`);
        for (const [figure, value] of [
          ['tables', '1'],
          ['covers', '3'],
          ['dishes', '6'],
          ['total', '$54.45'],
          ['paid', '$54.45'],
          ['unsettled', '$0.00'],
          ['tips', '$2.00'],
        ] as const) {
          await expect(
            owner.locator(`[data-figure="${figure}"]`).getByTestId('figure-value'),
          ).toHaveText(value);
        }
        const methods = owner.getByTestId('report-methods');
        await expect(methods.locator('[data-row="cash"]')).toContainText('$32.83');
        await expect(methods.locator('[data-row="card"]')).toContainText('$21.62');
        await expect(methods.locator('[data-row="card"]')).toContainText('$2.00');
        // What each drawer gained, in the notes that changed hands.
        const drawer = (currency: string) =>
          owner.getByTestId('report-cash').locator(`[data-currency="${currency}"]`);
        await expect(drawer('USD')).toContainText('$30.00');
        for (const pounds of ['300,000', '45,000', '255,000']) {
          await expect(drawer('LBP')).toContainText(pounds);
        }
        await demoShot(owner, DEMO_PHASE, 'daily-report', { fullPage: true });
        await owner.close();
      });
      for (const each of all) expect(each.errors).toEqual([]);
    } finally {
      for (const each of all) await each.context.close();
    }
  });
});

/** Three phones that may read 410 once the table has closed (E15). */
async function threePhones(browser: Browser): Promise<[Phone, Phone, Phone]> {
  const options = { allowed: [410] };
  return [
    await phone(browser, options),
    await phone(browser, options),
    await phone(browser, options),
  ];
}
