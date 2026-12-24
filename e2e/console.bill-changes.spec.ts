import { randomUUID } from 'node:crypto';

import { type Locator, type Page } from '@playwright/test';

import {
  API_URL,
  expectNoHorizontalScroll,
  field,
  localeOf,
  submitPastRateLimit,
  text,
} from './console-helpers';
import { dinerText, openTableSheet } from './diner-helpers';
import { expect, test } from './fixtures';
import { joinTable, phone, sessionOf } from './phone-helpers';

/**
 * A manager's changes to a bill (P5-T03.c, ADR-072), on the seeded Beit Tayta (falafel $5.50, 10 %
 * service), in English (tablet-console) and Arabic (tablet-console-ar), on a table of this run's
 * own. The manager is signed in and has the live floor in the restaurant's own pages:
 *
 * - Rami and Nour join with phones; each has a falafel. The manager asks for the bill, which stops
 *   the phones, and opens the table again.
 * - 20 % off Rami's falafel, with a reason: both phones' bills change. A discount without a reason
 *   or above 100 % cannot be given.
 * - A custom split that does not come to the bill cannot be saved; one that does is on the phones.
 *   Taking the discount off changes the bill, so it goes by person again.
 * - Rami's payment is recorded, then voided with a reason: Rami owes it again.
 * - At phone width: money off Nour's part, what is already taken off, an equal split, and closing
 *   the table, back to the restaurant's floor.
 *
 * A waiter has neither discounts nor voids: `console.bill.spec.ts`.
 */

const CONSOLE_URL = process.env.E2E_CONSOLE_URL ?? 'http://localhost:3001';
const MANAGER = { email: 'manager@beit-tayta.test', password: 'DemoManager!2026' };
const FALAFEL = 'Falafel (6)';
/** How long a screen may take to hear another's change and read the bill again. */
const LIVE_WITHIN_MS = 10_000;

/** Temporary: printed in the job's log by "Print new visual references", to look at the screens. */
async function look(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({
    path: `test-results/new-references/e2e/look/${localeOf()}-${name}.png`,
    scale: 'css',
  });
}

test.describe('a manager changes the bill @smoke', () => {
  test('a discount, a custom split, a voided payment and an equal split', async ({
    page,
    browser,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(180_000);
    allowFailedRequests(429);
    const run = randomUUID().slice(0, 4);
    const label = `D${run}`;
    const rami = `Rami ${run}`;
    const nour = `Nour ${run}`;
    let rid = '';

    /** One of the manager's calls to the API, as the screen makes them. */
    const staff = async <T>(method: 'get' | 'post', path: string, data?: unknown): Promise<T> => {
      const response = await page.request[method](`${API_URL}/v1/restaurants/${rid}/${path}`, {
        headers: { origin: new URL(CONSOLE_URL).origin, 'idempotency-key': randomUUID() },
        ...(data === undefined ? {} : { data }),
      });
      expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
      return (await response.json()) as T;
    };

    await page.goto('/sign-in');
    await field(page, text('auth.common.email')).fill(MANAGER.email);
    await field(page, text('auth.common.password')).fill(MANAGER.password);
    await submitPastRateLimit(page, text('auth.signIn.submit'));
    // A manager still lands on the menu.
    await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}\/menu$/);
    rid = /\/r\/([0-9a-f-]{36})\//.exec(page.url())?.[1] ?? '';
    const { qrToken } = await staff<{ qrToken: string }>('post', 'tables', { label });

    const ramiPhone = await phone(browser);
    const nourPhone = await phone(browser);
    const bill = page.getByTestId('staff-bill');
    const dialog = page.getByTestId('bill-change-dialog');
    const save = dialog.getByTestId('bill-change-save');
    const card = (name: string): Locator =>
      page.locator(`[data-testid="staff-bill-card"][data-person="${name}"]`);
    const total = (name: string) => card(name).getByTestId('staff-bill-card-total');
    const phoneTotal = ({ page: diner }: typeof ramiPhone) =>
      diner.getByTestId('bill-card').first().getByTestId('bill-card-total');
    const phoneTable = ({ page: diner }: typeof ramiPhone) => diner.getByTestId('bill-table-total');

    try {
      await test.step('Rami and Nour join and each has a falafel', async () => {
        await joinTable(ramiPhone.page, qrToken, label, rami);
        await joinTable(nourPhone.page, qrToken, label, nour);
        const sid = await sessionOf(ramiPhone.page, qrToken);
        const { participants } = await staff<{ participants: { id: string }[] }>(
          'get',
          `sessions/${sid}`,
        );
        expect(participants).toHaveLength(2);
        const { menu } = await staff<{
          menu: { items: Record<string, { id: string; name: { en: string } }> };
        }>('get', 'live/menu');
        const falafel = Object.values(menu.items).find((item) => item.name.en === FALAFEL)?.id;
        for (const { id: participantId } of participants) {
          await staff('post', `sessions/${sid}/items`, {
            participantId,
            menuItemId: falafel,
            quantity: 1,
          });
        }
        for (const diner of [ramiPhone, nourPhone]) {
          await openTableSheet(diner.page, 'bill');
          await expect(phoneTotal(diner)).toContainText('$6.05', { timeout: LIVE_WITHIN_MS });
        }
      });

      await test.step('the manager opens the table from the restaurant’s live floor', async () => {
        await page
          .getByRole('navigation', { name: text('shell.navLabel') })
          .getByRole('link', { name: text('nav.floor'), exact: true })
          .click();
        await expect(page).toHaveURL(new RegExp(`/r/${rid}/floor$`));
        await expect(page.getByTestId('live-floor')).toHaveAttribute('data-live', 'live');
        await expectAccessible();
        const tile = page.locator(`[data-testid="floor-table"][data-table="${label}"]`);
        await page.getByTestId('floor-table-link').filter({ has: tile }).click();
        await expect(page).toHaveURL(new RegExp(`/r/${rid}/floor/sessions/[0-9a-f-]{36}$`));
        await expect(page.getByTestId('table-detail')).toHaveAttribute('data-live', 'live');
        await page.getByTestId('tab-bill').click();
        await expect(page.getByTestId('staff-bill-card')).toHaveCount(2);
      });

      await test.step('asking for the bill stops the phones; opening the table again lets them order', async () => {
        await page.getByTestId('ask-for-bill').click();
        await expect(page.getByTestId('staff-bill-asked')).toBeVisible();
        await expect(ramiPhone.page.getByTestId('bill-asked')).toBeVisible({
          timeout: LIVE_WITHIN_MS,
        });
        await page.getByTestId('reopen-table').click();
        await expect(page.getByTestId('staff-bill-asked')).toHaveCount(0);
        await expect(page.getByTestId('ask-for-bill')).toBeVisible();
        await expect(ramiPhone.page.getByTestId('bill-asked')).toHaveCount(0, {
          timeout: LIVE_WITHIN_MS,
        });
      });

      await test.step('20 % off Rami’s falafel changes every phone’s bill', async () => {
        await page.getByTestId('give-discount').click();
        await dialog.getByTestId('discount-for-item').click();
        await dialog.getByTestId('discount-target').click();
        await page.getByRole('option').filter({ hasText: rami }).click();
        await dialog.getByTestId('discount-value').fill('120');
        await expect(dialog).toContainText(text('floor.discount.problem.overPercent'));
        await dialog.getByTestId('discount-value').fill('20');
        await expect(save).toHaveAttribute('aria-disabled', 'true');
        // Pressed all the same, it says what is missing.
        await save.press('Enter');
        await expect(dialog).toContainText(text('floor.discount.reasonMissing'));
        await dialog.getByTestId('bill-change-reason').fill('A long wait');
        await expect(save).toHaveAttribute('aria-disabled', 'false');
        await expectAccessible();
        await save.click();
        await expect(dialog).toBeHidden();

        await expect(total(rami)).toContainText('$4.84');
        await expect(total(nour)).toContainText('$6.05');
        const discount = page.getByTestId('staff-discount');
        await expect(discount).toContainText('20%');
        await expect(discount).toContainText(rami);
        await expect(discount).toContainText('A long wait');
        await expect(phoneTotal(ramiPhone)).toContainText('$4.84', { timeout: LIVE_WITHIN_MS });
        await expect(phoneTable(ramiPhone)).toContainText('$10.89');
        await expect(phoneTable(nourPhone)).toContainText('$10.89', { timeout: LIVE_WITHIN_MS });
        // Why is the staff's business.
        await expect(ramiPhone.page.getByTestId('bill')).not.toContainText('A long wait');
      });

      const part = (name: string) =>
        dialog.locator(`[data-testid="split-person"][data-person="${name}"]`).getByRole('textbox');
      const left = dialog.getByTestId('split-left');

      await test.step('a custom split is saved only once it comes to the bill', async () => {
        await page.getByTestId('change-split').click();
        await dialog.getByTestId('split-custom').click();
        await expect(part(rami)).toHaveValue('4.84');
        await expect(part(nour)).toHaveValue('6.05');
        await part(rami).fill('5');
        await expect(left).toContainText('$0.16');
        await expect(save).toHaveAttribute('aria-disabled', 'true');
        await part(nour).fill('5');
        await expect(left).toContainText('$0.89');
        await save.press('Enter');
        await expect(dialog).toBeVisible();
        await expect(bill).toHaveAttribute('data-split', 'by_person');
        await part(nour).fill('5.89');
        await expect(left).toHaveAttribute('data-left', '0');
        await expectAccessible();
        await save.click();
        await expect(dialog).toBeHidden();
        await expect(bill).toHaveAttribute('data-split', 'custom');
        await expect(total(rami)).toContainText('$5.00');
        await expect(phoneTotal(nourPhone)).toContainText('$5.89', { timeout: LIVE_WITHIN_MS });
      });

      await test.step('taking the discount off changes the bill, so it goes by person again', async () => {
        await page.getByTestId('remove-discount').click();
        await save.click();
        await expect(dialog).toBeHidden();
        await expect(page.getByTestId('staff-discount')).toHaveCount(0);
        await expect(bill).toHaveAttribute('data-split', 'by_person');
        await expect(bill).toContainText(text('floor.bill.split.lapsed'));
        await expect(total(rami)).toContainText('$6.05');
        await expect(phoneTable(nourPhone)).toContainText('$12.10', { timeout: LIVE_WITHIN_MS });
      });

      await test.step('Rami’s payment is voided with a reason, and Rami owes it again', async () => {
        await card(rami).getByTestId('record-person').click();
        const pay = page.getByTestId('record-payment-dialog');
        await pay.getByTestId('pay-method-card').click();
        await pay.getByTestId('pay-save').click();
        await expect(pay).toBeHidden();
        await expect(card(rami)).toHaveAttribute('data-status', 'paid');
        await expect(page.getByTestId('change-split')).toHaveCount(0);
        await expect(bill).toContainText(text('floor.bill.split.locked'));

        await page.getByTestId('void-payment').click();
        await save.click();
        await expect(dialog).toContainText(text('floor.voidPayment.reasonMissing'));
        await dialog.getByTestId('bill-change-reason').fill('Wrong table');
        await expectAccessible();
        await save.click();
        await expect(dialog).toBeHidden();
        const payment = page.getByTestId('staff-payment');
        await expect(payment).toHaveAttribute('data-voided', 'true');
        await expect(payment).toContainText('Wrong table');
        await expect(payment.getByTestId('void-payment')).toHaveCount(0);
        await expect(card(rami)).toHaveAttribute('data-status', 'unpaid');
        await expect(page.getByTestId('change-split')).toBeVisible();
        await expect(
          ramiPhone.page.getByTestId('bill-card').first().getByTestId('bill-card-status'),
        ).toHaveText(dinerText('table.bill.status.unpaid'), { timeout: LIVE_WITHIN_MS });
      });

      await test.step('at phone width: money off Nour’s part, then an equal split', async () => {
        await page.setViewportSize({ width: 360, height: 780 });
        await expectNoHorizontalScroll(page);
        await expectAccessible();
        await card(nour).getByTestId('discount-person').click();
        await expect(dialog.getByTestId('discount-target')).toContainText(nour);
        await expect(dialog.getByTestId('discount-already')).toHaveCount(0);
        await dialog.getByTestId('discount-amount').click();
        await dialog.getByTestId('discount-value').fill('50');
        await expect(dialog).toContainText('$5.50');
        await dialog.getByTestId('discount-value').fill('1');
        await dialog.getByTestId('bill-change-reason').fill('Birthday');
        await expectNoHorizontalScroll(page);
        await expectAccessible();
        await save.click();
        await expect(dialog).toBeHidden();
        await expect(total(nour)).toContainText('$4.95');

        // Before adding another, it says what is already taken off.
        await card(nour).getByTestId('discount-person').click();
        await expect(dialog.getByTestId('discount-already')).toContainText('$1.00');
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();

        await page.getByTestId('change-split').click();
        await dialog.getByTestId('split-equal').click();
        await expectNoHorizontalScroll(page);
        await expectAccessible();
        await save.click();
        await expect(dialog).toBeHidden();
        await expect(bill).toHaveAttribute('data-split', 'equal');
        await expect(total(rami)).toContainText('$5.50');
        await expect(phoneTotal(nourPhone)).toContainText('$5.50', { timeout: LIVE_WITHIN_MS });
      });

      await test.step('the manager closes the table with money still to pay, says why, and is back on the restaurant’s floor', async () => {
        await page.getByTestId('close-table').click();
        const owing = page.getByTestId('close-table-owing');
        await expect(owing).toContainText(rami);
        await expect(owing).toContainText('$5.50');
        await expect(owing).toContainText(text('floor.detail.close.manager'));
        await expectNoHorizontalScroll(page);
        await expectAccessible();
        // Not without a reason.
        await page.getByTestId('close-table-confirm').click();
        await expect(page.getByRole('dialog')).toContainText(
          text('floor.detail.close.reasonMissing'),
        );
        await look(page, 'close-manager');
        await page.getByTestId('bill-change-reason').fill('They left without paying');
        await page.getByTestId('close-table-confirm').click();
        await expect(page).toHaveURL(new RegExp(`/r/${rid}/floor$`));
        await expect(ramiPhone.page.getByTestId('thank-you')).toBeVisible({
          timeout: LIVE_WITHIN_MS,
        });
      });
      expect([...ramiPhone.errors, ...nourPhone.errors]).toEqual([]);
    } finally {
      await ramiPhone.context.close();
      await nourPhone.context.close();
    }
  });
});
