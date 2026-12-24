import { randomUUID } from 'node:crypto';

import { type Browser, type Page } from '@playwright/test';

import { API_URL, field, format, localeOf, submitPastRateLimit, text } from './console-helpers';
import { dinerText, openTableSheet } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * A table's detail for staff (P4-T09.b, ADR-064), on the seeded Beit Tayta, in English
 * (tablet-console) and Arabic (tablet-console-ar):
 *
 * - The manager adds a table of this run's own, makes the browser a shared tablet, and Rita
 *   switches in with her PIN, so the detail's reads and changes go through the console's relay.
 * - Rami's phone joins. On the floor the table's tile opens its detail; staff add Teta, a guest
 *   without a phone (E16), then a falafel for her, which goes to the kitchen at once.
 * - Staff move the falafel to Rami: it leaves Teta's column for Rami's, and Rami's phone shows it
 *   in the kitchen.
 * - With nothing of hers left, staff remove Teta, then close the table (P4-T12): back on the floor,
 *   and Rami's phone shows the thank-you screen, where he rates the visit.
 */

const DINER_URL = process.env.E2E_DINER_URL ?? 'http://localhost:3000';
const CONSOLE_URL = process.env.E2E_CONSOLE_URL ?? 'http://localhost:3001';
const MANAGER = { email: 'manager@beit-tayta.test', password: 'DemoManager!2026' };
const STAFF = { name: 'Rita Nassar', pin: '1234' };
const FALAFEL = { en: 'Falafel (6)', ar: 'فلافل' } as const;

const pick = (value: { en: string; ar: string }) => value[localeOf()];

/** Temporary: printed in the job's log by "Print new visual references", to look at the screens. */
async function look(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({
    path: `test-results/new-references/e2e/look/${localeOf()}-${name}.png`,
    scale: 'css',
  });
}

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

test.describe('a table’s detail @smoke', () => {
  test('staff add a guest without a phone and a dish for her, then move the dish to Rami @group', async ({
    page,
    browser,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(180_000);
    allowFailedRequests(429);
    const run = randomUUID().slice(0, 4);
    const label = `T${run}`;
    const rami = `Rami ${run}`;
    const teta = `Teta ${run}`;

    let qrToken = '';
    await test.step('the manager adds a table and makes this browser a tablet; Rita switches in', async () => {
      await page.goto('/sign-in');
      await field(page, text('auth.common.email')).fill(MANAGER.email);
      await field(page, text('auth.common.password')).fill(MANAGER.password);
      await submitPastRateLimit(page, text('auth.signIn.submit'));
      await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}\/menu$/);
      const rid = /\/r\/([0-9a-f-]{36})\//.exec(page.url())?.[1] ?? '';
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
          data: { name: `Table tablet ${run}` },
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

    const ramiPhone = await phone(browser);
    try {
      await test.step('Rami joins, and the table’s tile opens its detail', async () => {
        await joinTable(ramiPhone.page, qrToken, label, rami);
        const tile = page.getByTestId('floor-table-link').filter({
          has: page.locator(`[data-testid="floor-table"][data-table="${label}"]`),
        });
        await expect(tile).toBeVisible();
        await tile.click();
        await expect(page).toHaveURL(/\/floor\/sessions\/[0-9a-f-]{36}\?r=/);
        const detail = page.getByTestId('table-detail');
        await expect(detail).toHaveAttribute('data-live', 'live');
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(
          format('floor.detail.title', { label }),
        );
        await expect(page.getByTestId('detail-person')).toHaveCount(1);
        await expect(page.getByTestId('detail-person').first()).toContainText(rami);
        await expectAccessible();
      });

      await test.step('staff add Teta, a guest without a phone, and a falafel for her', async () => {
        await page.getByRole('button', { name: text('floor.detail.addGuest') }).click();
        const guest = page.getByRole('dialog');
        await guest.getByLabel(text('floor.detail.guest.name')).fill(teta);
        await guest.getByRole('button', { name: text('floor.detail.guest.save') }).click();
        await expect(guest).toBeHidden();
        const tetas = page.locator(`[data-testid="detail-person"][data-person="${teta}"]`);
        await expect(tetas).toBeVisible();
        await expect(tetas).toContainText(text('floor.detail.column.addedByStaff'));

        await tetas
          .getByRole('button', { name: format('floor.detail.column.addDish', { name: teta }) })
          .click();
        const picker = page.getByRole('dialog');
        await expect(picker.getByTestId('picker-dish').first()).toBeVisible();
        await expectAccessible();
        await picker
          .getByTestId('picker-dish')
          .filter({ hasText: pick(FALAFEL) })
          .click();
        await picker.getByTestId('picker-submit').click();
        await expect(picker).toBeHidden();
        const line = tetas.getByTestId('detail-line').filter({ hasText: pick(FALAFEL) });
        await expect(line).toHaveAttribute('data-status', 'accepted');
      });

      await test.step('staff move the falafel to Rami, and Rami’s phone shows it in the kitchen', async () => {
        const tetas = page.locator(`[data-testid="detail-person"][data-person="${teta}"]`);
        const line = tetas.getByTestId('detail-line').filter({ hasText: pick(FALAFEL) });
        await line
          .getByRole('button', { name: format('floor.detail.line.menu', { name: pick(FALAFEL) }) })
          .click();
        await page.getByRole('menuitem', { name: text('floor.detail.line.move') }).click();
        const dialog = page.getByRole('dialog');
        await dialog.getByRole('button', { name: rami }).click();
        await expect(dialog).toBeHidden();
        await expect(tetas.getByTestId('detail-line')).toHaveCount(0);
        const ramis = page.locator(`[data-testid="detail-person"][data-person="${rami}"]`);
        await expect(
          ramis.getByTestId('detail-line').filter({ hasText: pick(FALAFEL) }),
        ).toHaveAttribute('data-status', 'accepted');

        await openTableSheet(ramiPhone.page, 'mine');
        const sent = ramiPhone.page
          .getByTestId('table-sheet')
          .getByTestId('my-sent')
          .getByTestId('order-line')
          .filter({ hasText: pick(FALAFEL) });
        await expect(sent.getByTestId('line-status')).toHaveAttribute('data-chip', 'kitchen');
      });

      await test.step('staff remove Teta, take Rami’s payment and close the table; his phone says thank you (P4-T12, P5-T04.a)', async () => {
        const tetas = page.locator(`[data-testid="detail-person"][data-person="${teta}"]`);
        await tetas.getByTestId('remove-person').click();
        await page.getByTestId('remove-person-confirm').click();
        // Someone removed with nothing on the order leaves the detail.
        await expect(tetas).toHaveCount(0);
        // Rami has a dish on the order: staff cannot remove him.
        const ramis = page.locator(`[data-testid="detail-person"][data-person="${rami}"]`);
        await expect(ramis.getByTestId('remove-person')).toHaveCount(0);

        // He still has to pay: Rita is sent to his bill, and cannot close the table (P5-T04.a).
        await page.getByTestId('close-table').click();
        await expect(page.getByTestId('close-table-owing')).toContainText(rami);
        await expect(page.getByTestId('close-table-owing')).toContainText(
          text('floor.detail.close.waiter'),
        );
        await expect(page.getByTestId('close-table-confirm')).toHaveCount(0);
        await expectAccessible();
        await look(page, 'close-waiter');
        await page.getByTestId('close-table-show-bill').click();
        await expect(page.getByTestId('tab-bill')).toHaveAttribute('aria-selected', 'true');
        await page.getByTestId('record-payment').click();
        const payment = page.getByTestId('record-payment-dialog');
        await payment.getByTestId('pay-method-card').click();
        await payment.getByTestId('pay-save').click();
        await expect(payment).toBeHidden();
        await expect(page.getByTestId('staff-bill-settled')).toBeVisible();

        await page.getByTestId('close-table').click();
        await expect(page.getByTestId('close-table-owing')).toHaveCount(0);
        await page.getByTestId('close-table-confirm').click();
        await expect(page).toHaveURL(/\/floor\?r=/);

        const thanks = ramiPhone.page.getByTestId('thank-you');
        await expect(thanks).toBeVisible();
        await expect(thanks).toContainText(dinerText('table.closed.title'));
        await thanks
          .getByRole('button', { name: dinerText('table.closed.rate', { rating: '5' }) })
          .click();
        await expect(ramiPhone.page.getByTestId('rating-status')).toHaveText(
          dinerText('table.closed.thanks'),
        );
      });
      expect(ramiPhone.errors).toEqual([]);
    } finally {
      await ramiPhone.context.close();
    }
  });
});
