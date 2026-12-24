import { randomUUID } from 'node:crypto';

import { type Browser, type Locator, type Page } from '@playwright/test';

import {
  API_URL,
  expectNoHorizontalScroll,
  field,
  format,
  localeOf,
  submitPastRateLimit,
  text,
} from './console-helpers';
import { dinerText, openTableSheet } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * The staff bill screen and recording payments (P5-T03.b, ADR-072), on the seeded Beit Tayta
 * (falafel $5.50, 10 % service, 89,500 LBP to the dollar, pounds to the nearest 5,000), in English
 * (tablet-console) and Arabic (tablet-console-ar), on a table of this run's own:
 *
 * - The manager makes the browser a shared tablet and Rita switches in with her PIN, so the bill
 *   and the payments go through the console's relay (ADR-026).
 * - Rami joins with a phone; Nour and Karim are guests without one. Each has falafel.
 * - Rami's phone says he will pay for Nour too and asks for the bill: the floor rings, the tile
 *   says so, and the table opens on its Bill tab with the note.
 * - Rita records Rami's $20 for both, with the change in pounds: Rami is paid, Nour is covered by
 *   Rami, and Rami's phone says so.
 * - At phone width, Karim pays by card with a tip: more than is owed is refused, the reference
 *   shows only its end, and everything is paid. Rita closes the table.
 */

const DINER_URL = process.env.E2E_DINER_URL ?? 'http://localhost:3000';
const CONSOLE_URL = process.env.E2E_CONSOLE_URL ?? 'http://localhost:3001';
const MANAGER = { email: 'manager@beit-tayta.test', password: 'DemoManager!2026' };
const STAFF = { name: 'Rita Nassar', pin: '1234' };
const FALAFEL = 'Falafel (6)';
/** How long a screen may take to hear another's change and read the bill again. */
const LIVE_WITHIN_MS = 10_000;

async function phone(browser: Browser) {
  const context = await browser.newContext({
    baseURL: DINER_URL,
    locale: localeOf() === 'ar' ? 'ar-LB' : 'en-US',
    viewport: { width: 360, height: 780 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
    storageState: {
      cookies: [
        {
          name: 'NEXT_LOCALE',
          value: localeOf(),
          domain: new URL(DINER_URL).hostname,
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
  page.on('pageerror', (error) => errors.push(error.message));
  return { page, context, errors };
}

async function joinTable(page: Page, qrToken: string, label: string, name: string) {
  await page.goto(`/t/${qrToken}`);
  await expect(page.locator('html')).toHaveAttribute('data-live', 'connected');
  await page.getByTestId('table-pill').click();
  const sheet = page.getByTestId('join-sheet');
  await sheet.getByLabel(dinerText('table.sheet.name')).fill(name);
  await sheet.getByRole('button', { name: dinerText('table.sheet.submit', { label }) }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('joined-table')).toHaveAttribute('data-live', 'live');
}

/** The session a phone joined, as it keeps it. */
async function sessionOf(page: Page, qrToken: string): Promise<string> {
  const ticket = await page.evaluate(
    (key) => window.localStorage.getItem(key),
    `radd.table.${qrToken}`,
  );
  return (JSON.parse(ticket ?? '{}') as { sessionId: string }).sessionId;
}

/** Temporary: printed in the job's log by "Print new visual references", to look at the screens. */
async function look(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({
    path: `test-results/new-references/e2e/look/${localeOf()}-${name}.png`,
    fullPage: !name.startsWith('dialog'),
    scale: 'css',
  });
}

test.describe('the staff bill screen @smoke', () => {
  test('cash in dollars with change in pounds for two people, then a card for the third', async ({
    page,
    browser,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(180_000);
    allowFailedRequests(429);
    const run = randomUUID().slice(0, 4);
    const label = `B${run}`;
    const rami = `Rami ${run}`;
    const nour = `Nour ${run}`;
    const karim = `Karim ${run}`;

    let qrToken = '';
    let rid = '';
    await test.step('the manager adds a table and makes this browser a tablet; Rita switches in', async () => {
      await page.goto('/sign-in');
      await field(page, text('auth.common.email')).fill(MANAGER.email);
      await field(page, text('auth.common.password')).fill(MANAGER.password);
      await submitPastRateLimit(page, text('auth.signIn.submit'));
      await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}\/menu$/);
      rid = /\/r\/([0-9a-f-]{36})\//.exec(page.url())?.[1] ?? '';
      const headers = { origin: new URL(CONSOLE_URL).origin, 'idempotency-key': randomUUID() };

      const made = await page.request.post(`${API_URL}/v1/restaurants/${rid}/tables`, {
        headers,
        data: { label },
      });
      expect(made.status(), await made.text()).toBe(201);
      qrToken = ((await made.json()) as { qrToken: string }).qrToken;

      const registered = await page.request.post(
        `${CONSOLE_URL}/v1/restaurants/${rid}/staff-devices`,
        {
          headers: { ...headers, 'idempotency-key': randomUUID() },
          data: { name: `Bill tablet ${run}` },
        },
      );
      expect(registered.status(), await registered.text()).toBe(201);
      const device = (await registered.json()) as {
        id: string;
        name: string;
        restaurantId: string;
      };
      await page.evaluate((value) => {
        window.localStorage.setItem('radd.staffDevice', JSON.stringify(value));
      }, device);
      await page.goto('/switch');
      await page.getByTestId('switch-member').filter({ hasText: STAFF.name }).click();
      await field(page, text('switch.pin')).fill(STAFF.pin);
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/floor$/);
      await expect(page.getByTestId('live-floor')).toHaveAttribute('data-live', 'live');
    });

    /** One of Rita's calls, through the console's relay as her screen makes them. */
    const staff = async <T>(method: 'get' | 'post', path: string, data?: unknown): Promise<T> => {
      const response = await page.request[method](`${CONSOLE_URL}/v1/restaurants/${rid}/${path}`, {
        headers: { origin: new URL(CONSOLE_URL).origin, 'idempotency-key': randomUUID() },
        ...(data === undefined ? {} : { data }),
      });
      expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
      return (await response.json()) as T;
    };
    const card = (name: string): Locator =>
      page.locator(`[data-testid="staff-bill-card"][data-person="${name}"]`);

    const ramiPhone = await phone(browser);
    try {
      await test.step('Rami joins, two guests without a phone join him, and each has falafel', async () => {
        await joinTable(ramiPhone.page, qrToken, label, rami);
        const sid = await sessionOf(ramiPhone.page, qrToken);
        const { participants } = await staff<{ participants: { id: string }[] }>(
          'get',
          `sessions/${sid}`,
        );
        const guest = async (displayName: string) =>
          (
            await staff<{ participant: { id: string } }>('post', `sessions/${sid}/guests`, {
              displayName,
            })
          ).participant.id;
        const { menu } = await staff<{
          menu: { items: Record<string, { id: string; name: { en: string } }> };
        }>('get', 'live/menu');
        const falafel = Object.values(menu.items).find((item) => item.name.en === FALAFEL)?.id;
        const portions = [
          [participants[0]?.id, 1],
          [await guest(nour), 1],
          [await guest(karim), 2],
        ] as const;
        for (const [participantId, quantity] of portions) {
          await staff('post', `sessions/${sid}/items`, {
            participantId,
            menuItemId: falafel,
            quantity,
          });
        }
      });

      await test.step('Rami will pay for Nour too and asks for the bill: the floor rings and says so', async () => {
        const chimes = Number(
          (await page.getByTestId('live-floor').getAttribute('data-chimes')) ?? '0',
        );
        const sheet = await openTableSheet(ramiPhone.page, 'bill');
        await expect(sheet.getByTestId('bill-card')).toHaveCount(3, { timeout: LIVE_WITHIN_MS });
        await sheet.getByTestId('pay-for').click();
        const payFor = ramiPhone.page.getByTestId('pay-for-sheet');
        await payFor
          .getByTestId('pay-for-person')
          .filter({ hasText: nour })
          .getByRole('checkbox')
          .check();
        await payFor.getByTestId('pay-for-save').click();
        await expect(payFor).toBeHidden();
        await sheet.getByTestId('bill-ask').click();
        await sheet
          .getByTestId('bill-ask-confirm')
          .getByRole('button', { name: dinerText('table.bill.ask.confirm'), exact: true })
          .click();
        await expect(sheet.getByTestId('bill-asked')).toBeVisible();

        const tile = page.locator(`[data-testid="floor-table"][data-table="${label}"]`);
        await expect(tile).toHaveAttribute('data-state', 'bill', { timeout: LIVE_WITHIN_MS });
        await expect
          .poll(async () =>
            Number(await page.getByTestId('live-floor').getAttribute('data-chimes')),
          )
          .toBeGreaterThan(chimes);
        await page.getByTestId('floor-table-link').filter({ has: tile }).click();
      });

      await test.step('the table opens on its bill: three cards, the total and Rami’s note', async () => {
        await expect(page.getByTestId('table-detail')).toHaveAttribute('data-live', 'live');
        await expect(page.getByTestId('tab-bill')).toHaveAttribute('aria-selected', 'true');
        await expect(page.getByTestId('staff-bill-asked')).toBeVisible();
        await expect(page.getByTestId('staff-bill-card')).toHaveCount(3);
        await expect(card(rami).getByTestId('staff-bill-card-total')).toContainText('$6.05');
        await expect(card(karim).getByTestId('staff-bill-card-total')).toContainText('$12.10');
        await expect(page.getByTestId('staff-bill-total')).toContainText('$24.20');
        await expect(page.getByTestId('staff-bill-note')).toContainText(
          format('floor.bill.notes.pays', { name: rami, people: '' }).trim(),
        );
        await expect(page.getByTestId('staff-bill-note')).toContainText(nour);
        await expectAccessible();
        await look(page, '1-bill');
        // The order is one tap away, and the bill too.
        await page.getByTestId('tab-order').click();
        await expect(page.getByTestId('detail-person')).toHaveCount(3);
        await page.getByTestId('tab-bill').click();
        await expect(page.getByTestId('staff-bill-card')).toHaveCount(3);
      });

      const dialog = page.getByTestId('record-payment-dialog');
      const person = (name: string) =>
        dialog.locator(`[data-testid="pay-person"][data-person="${name}"]`);

      await test.step('$20 for Rami and Nour, with the change in pounds', async () => {
        await card(rami).getByTestId('record-person').click();
        // His note chose them both, and says that he pays.
        await expect(person(rami).getByRole('checkbox')).toBeChecked();
        await expect(person(nour).getByRole('checkbox')).toBeChecked();
        await expect(person(karim).getByRole('checkbox')).not.toBeChecked();
        await expect(dialog.getByTestId('pay-payer')).toContainText(rami);
        await expect(dialog.getByTestId('pay-total')).toContainText('$12.10');
        await expect(dialog.getByTestId('pay-cash')).toHaveAttribute('data-state', 'none');
        await expect(dialog.getByTestId('pay-save')).toHaveAttribute('aria-disabled', 'true');

        await dialog.getByTestId('pay-tendered-USD').fill('10');
        await expect(dialog.getByTestId('pay-cash')).toHaveAttribute('data-state', 'missing');
        await expect(dialog.getByTestId('pay-cash')).toContainText('$2.10');
        await dialog.getByTestId('pay-tendered-USD').fill('20');
        // $7.90 back: $7 and 80,000 LBP, or 705,000 LBP.
        await expect(dialog.getByTestId('pay-change-USD')).toHaveValue('7.00');
        await expect(dialog.getByTestId('pay-change-LBP')).toHaveValue('80000');
        await expect(dialog.getByTestId('pay-cash')).toHaveAttribute('data-state', 'right');
        await expectAccessible();

        await look(page, 'dialog-2-cash');
        // Too little back is change to give or a tip.
        await dialog.getByTestId('pay-change-LBP').fill('');
        await expect(dialog.getByTestId('pay-cash')).toHaveAttribute('data-state', 'kept_too_much');
        await expect(dialog.getByTestId('pay-keep-tip')).toBeVisible();
        await dialog.getByTestId('pay-change-option').last().click();
        await expect(dialog.getByTestId('pay-change-USD')).toHaveValue('');
        await expect(dialog.getByTestId('pay-change-LBP')).toHaveValue('705000');
        await dialog.getByTestId('pay-save').click();
        await expect(dialog).toBeHidden();

        await expect(card(rami)).toHaveAttribute('data-status', 'paid');
        await expect(card(nour)).toHaveAttribute('data-status', 'covered_by');
        await expect(card(nour)).toContainText(
          format('floor.bill.status.coveredBy', { names: rami }),
        );
        await expect(card(rami).getByTestId('record-person')).toHaveCount(0);
        await expect(card(karim)).toHaveAttribute('data-status', 'unpaid');
        const payment = page.getByTestId('staff-payment');
        await expect(payment).toHaveCount(1);
        await expect(payment).toContainText('$12.10');
        await expect(payment).toContainText('$20.00');
        await expect(payment).toContainText('705,000');
        await expect(
          ramiPhone.page.getByTestId('bill-card').first().getByTestId('bill-card-status'),
        ).toHaveText(dinerText('table.bill.status.paid'), { timeout: LIVE_WITHIN_MS });
      });

      await test.step('at phone width, Karim pays by card with a tip, and nothing is left', async () => {
        await page.setViewportSize({ width: 360, height: 780 });
        await expectNoHorizontalScroll(page);
        await expectAccessible();
        await look(page, '3-phone');
        await page.getByTestId('record-payment').click();
        await expect(dialog.getByTestId('pay-person')).toHaveCount(1);
        await dialog.getByTestId('pay-method-card').click();
        await expect(dialog.getByTestId('pay-tendered-USD')).toHaveCount(0);
        const amount = person(karim).getByRole('textbox');
        await expect(amount).toHaveValue('12.10');
        await amount.fill('13');
        await expect(person(karim).getByTestId('pay-person-problem')).toContainText('$12.10');
        await expect(dialog.getByTestId('pay-save')).toHaveAttribute('aria-disabled', 'true');
        await amount.fill('12.10');
        await dialog.getByTestId('pay-tip').fill('2');
        await dialog.getByTestId('pay-reference').fill('SLIP-774821');
        await look(page, 'dialog-4-card');
        await expect(dialog.getByTestId('pay-total')).toContainText('$14.10');
        await expectAccessible();
        await dialog.getByTestId('pay-save').click();
        await expect(dialog).toBeHidden();

        await expect(card(karim)).toHaveAttribute('data-status', 'paid');
        await expect(page.getByTestId('staff-bill-settled')).toBeVisible();
        await expect(page.getByTestId('record-payment')).toBeDisabled();
        const payment = page.getByTestId('staff-payment').last();
        await expect(payment).toContainText('4821');
        await expect(payment).toContainText(format('floor.bill.payments.tip', { amount: '$2.00' }));
        await expect(page.getByTestId('staff-bill')).not.toContainText('SLIP');
        await expect(ramiPhone.page.getByTestId('bill-table-total')).toContainText(
          dinerText('table.bill.paidAndLeft', { paid: '$24.20', left: '$0.00' }),
          { timeout: LIVE_WITHIN_MS },
        );
        await expectNoHorizontalScroll(page);
        await look(page, '5-settled');
      });

      await test.step('Rita closes the table', async () => {
        await page.getByTestId('close-table').click();
        await page.getByTestId('close-table-confirm').click();
        await expect(page).toHaveURL(/\/floor\?r=/);
        await expect(ramiPhone.page.getByTestId('thank-you')).toBeVisible({
          timeout: LIVE_WITHIN_MS,
        });
      });
      expect(ramiPhone.errors).toEqual([]);
    } finally {
      await ramiPhone.context.close();
    }
  });
});
