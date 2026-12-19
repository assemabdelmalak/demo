import { randomUUID } from 'node:crypto';

import { type Browser, type BrowserContext } from '@playwright/test';

import {
  API_URL,
  field,
  format,
  latestCode,
  latestMail,
  localeOf,
  PASSWORD,
  signUpOwner,
  submitPastRateLimit,
  text,
  uniqueEmail,
} from './console-helpers';
import { dinerText, openTableSheet } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * Staff-entry mode (P4-T13, ADR-065), in English (tablet-console) and Arabic (tablet-console-ar):
 *
 * - A new owner builds a small restaurant through the API whose waiters take the orders
 *   (`staff_entry`), with one dish and one table, and invites a staff member, who signs up in this
 *   browser and lands on the floor. A restaurant of its own, so the seeded Beit Tayta keeps its
 *   mode for every other test running at the same time.
 * - Sami's phone joins the table "to see the order": the dish sheet offers no add button, and the
 *   Table sheet has no "I'm ready" and no send, only the words that the waiter adds the dishes.
 * - On the floor the tile says that staff take the orders; in the table's detail the waiter adds
 *   two hummus for Sami, accepted at once, and Sami's phone shows them in the kitchen.
 */

const DINER_URL = process.env.E2E_DINER_URL ?? 'http://localhost:3000';
const CONSOLE_URL = process.env.E2E_CONSOLE_URL ?? 'http://localhost:3001';
const NAME = { en: 'Waiter House', ar: 'بيت النادل' } as const;
const HUMMUS = { en: 'Hummus', ar: 'حمص' } as const;

const pick = (value: { en: string; ar: string }) => value[localeOf()];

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

/** The owner's writes through the API, from the owner's own browser. */
function writer(owner: BrowserContext) {
  return async <T>(method: 'post' | 'patch', path: string, data?: unknown): Promise<T> => {
    const response = await owner.request[method](`${API_URL}${path}`, {
      headers: { origin: new URL(CONSOLE_URL).origin, 'idempotency-key': randomUUID() },
      ...(data === undefined ? {} : { data }),
    });
    expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
    return (await response.json()) as T;
  };
}

test.describe('staff-entry mode @smoke', () => {
  test('the waiter adds a dish for a diner who joined to follow the order', async ({
    page,
    browser,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(240_000);
    allowFailedRequests(429);
    const locale = localeOf();
    const run = randomUUID().slice(0, 4);
    const stamp = `${locale}-${String(Date.now())}-${run}`;
    const label = `S${run}`;
    const sami = `Sami ${run}`;
    const staffName = `Waiter ${run}`;

    const owner = await browser.newContext({ baseURL: CONSOLE_URL, locale: 'en-US' });
    let rid = '';
    let qrToken = '';
    try {
      await test.step('a new owner builds a staff-entry restaurant and invites a waiter', async () => {
        const ownerPage = await owner.newPage();
        await signUpOwner(ownerPage, `E2E Staff entry ${stamp}`);
        const write = writer(owner);
        ({ id: rid } = await write<{ id: string }>('post', '/v1/restaurants', {
          name: NAME,
          slug: `e2e-entry-${stamp}`.toLowerCase(),
        }));
        await write('patch', `/v1/restaurants/${rid}`, {
          defaultLocale: 'en',
          enabledLocales: ['en', 'ar'],
        });
        await write('patch', `/v1/restaurants/${rid}`, {
          orderingMode: 'staff_entry',
          groupOrderingEnabled: true,
          lockNewJoinersDefault: false,
        });
        const { id: categoryId } = await write<{ id: string }>(
          'post',
          `/v1/restaurants/${rid}/categories`,
          { name: { en: 'Mezze', ar: 'مازة' } },
        );
        await write('post', `/v1/restaurants/${rid}/items`, {
          categoryId,
          name: HUMMUS,
          basePriceMinor: 650,
        });
        await write('post', `/v1/restaurants/${rid}/menu/publish`, {});
        ({ qrToken } = await write<{ qrToken: string }>('post', `/v1/restaurants/${rid}/tables`, {
          label,
        }));

        const invitee = uniqueEmail(`${locale}-waiter`);
        await write('post', '/v1/invitations', { email: invitee, role: 'staff' });
        const mail = await latestMail(page, invitee, (body) =>
          body.includes('/accept-invitation/'),
        );
        const link = /\/accept-invitation\/[0-9a-f-]{36}/.exec(mail)?.[0] ?? '';
        expect(link).not.toBe('');

        await page.goto(link);
        await page.getByRole('link', { name: text('auth.invitation.signUp') }).click();
        await expect(page).toHaveURL(/\/sign-up\?/);
        await field(page, text('auth.common.name')).fill(staffName);
        await field(page, text('auth.common.email')).fill(invitee);
        await field(page, text('auth.common.password')).fill(PASSWORD);
        await submitPastRateLimit(page, text('auth.signUp.submit'));
        await expect(page).toHaveURL(/\/verify-email\?/);
        await field(page, text('auth.common.code')).fill(await latestCode(page, invitee));
        await submitPastRateLimit(page, text('auth.verifyEmail.submit'));
        await expect(page).toHaveURL(/\/accept-invitation\//);
        await page.getByRole('button', { name: text('auth.invitation.accept') }).click();
        await expect(page).toHaveURL(/\/floor$/);
      });
    } finally {
      await owner.close();
    }

    const samiPhone = await phone(browser);
    try {
      await test.step('Sami joins to follow the order: nothing to add, no "ready", no send', async () => {
        const diner = samiPhone.page;
        await diner.goto(`/t/${qrToken}`);
        await expect(diner.locator('html')).toHaveAttribute('data-live', 'connected');
        const pill = diner.getByTestId('table-pill');
        await expect(pill).toContainText(dinerText('table.joinToFollow'));
        await pill.click();
        const sheet = diner.getByTestId('join-sheet');
        await sheet.getByLabel(dinerText('table.sheet.name')).fill(sami);
        await sheet
          .getByRole('button', { name: dinerText('table.sheet.submit', { label }) })
          .click();
        await expect(sheet).toBeHidden();
        await expect(diner.getByTestId('joined-table')).toHaveAttribute('data-live', 'live');

        // The dish sheet has the price and no button to add.
        await diner.getByRole('link', { name: pick(HUMMUS), exact: true }).click();
        const dish = diner.getByRole('dialog', { name: pick(HUMMUS) });
        await expect(dish).toBeVisible();
        await expect(dish.getByTestId('dish-cta')).toHaveAttribute('data-cta', 'none');
        await expect(dish.getByTestId('dish-add')).toHaveCount(0);
        await diner.keyboard.press('Escape');
        await expect(dish).toBeHidden();

        const order = await openTableSheet(diner, 'mine');
        await expect(order).toHaveAttribute('data-staff-orders', 'true');
        await expect(order).toContainText(dinerText('table.order.staffDescription'));
        await expect(order.getByTestId('mine-empty')).toHaveText(
          dinerText('table.order.emptyStaff'),
        );
        await expect(order.getByTestId('ready-switch')).toHaveCount(0);
        await expect(order.getByTestId('send-mine')).toHaveCount(0);
        const table = await openTableSheet(diner, 'table');
        await expect(table.getByTestId('ready-count')).toHaveCount(0);
        await expect(table.getByTestId('person-not-ready')).toHaveCount(0);
        await expect(table.getByTestId('send-all-ready')).toHaveCount(0);
      });

      await test.step('the floor says staff take the orders; the waiter adds two hummus for Sami', async () => {
        await page.goto(`/floor?r=${rid}`);
        await expect(page.getByTestId('live-floor')).toHaveAttribute('data-live', 'live');
        const tile = page.getByTestId('floor-table-link').filter({
          has: page.locator(`[data-testid="floor-table"][data-table="${label}"]`),
        });
        await expect(tile).toBeVisible();
        await expect(tile.getByTestId('tile-staff-entry')).toHaveText(
          text('floor.tables.staffEntry'),
        );
        await tile.click();
        await expect(page).toHaveURL(/\/floor\/sessions\/[0-9a-f-]{36}\?r=/);
        const detail = page.getByTestId('table-detail');
        await expect(detail).toHaveAttribute('data-live', 'live');
        await expect(page.getByTestId('detail-staff-entry')).toHaveText(
          text('floor.detail.staffEntry'),
        );
        await expectAccessible();

        const samis = page.locator(`[data-testid="detail-person"][data-person="${sami}"]`);
        await samis
          .getByRole('button', { name: format('floor.detail.column.addDish', { name: sami }) })
          .click();
        const picker = page.getByRole('dialog');
        await picker
          .getByTestId('picker-dish')
          .filter({ hasText: pick(HUMMUS) })
          .click();
        await field(page, text('floor.detail.add.quantity')).fill('2');
        await picker.getByTestId('picker-submit').click();
        await expect(picker).toBeHidden();
        const line = samis.getByTestId('detail-line').filter({ hasText: pick(HUMMUS) });
        await expect(line).toHaveAttribute('data-status', 'accepted');
      });

      await test.step('Sami’s phone shows the waiter’s hummus in the kitchen', async () => {
        const order = await openTableSheet(samiPhone.page, 'mine');
        const sent = order.getByTestId('my-sent');
        await expect(sent).toBeVisible();
        await expect(sent.getByRole('heading')).toHaveText(dinerText('table.order.staffAdded'));
        const line = sent.getByTestId('order-line').filter({ hasText: pick(HUMMUS) });
        await expect(line.getByTestId('line-status')).toHaveAttribute('data-chip', 'kitchen');
        await expect(order.getByTestId('mine-empty')).toHaveCount(0);
        await expect(samiPhone.page.getByTestId('table-bar-count')).toHaveText('2');
      });
      expect(samiPhone.errors).toEqual([]);
    } finally {
      await samiPhone.context.close();
    }
  });
});
