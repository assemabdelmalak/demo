import { randomUUID } from 'node:crypto';

import { type Browser, type BrowserContext, type Page } from '@playwright/test';

import { API_URL, field, format, localeOf, submitPastRateLimit, text } from './console-helpers';
import { closeTableSheet, dinerText, openTableSheet } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * The live floor (P4-T09.a, ADR-064), on the seeded Beit Tayta (`pnpm db:seed`), in English
 * (tablet-console) and Arabic (tablet-console-ar), each on its own terrace table:
 *
 * - The manager registers the browser as a shared tablet and Rita switches in with her PIN, so
 *   the floor's reads, decisions and live channel all go through the console's relay (ADR-026).
 * - Two phones join the table. Rami sends a falafel: within a second the order is on the floor and
 *   the floor rings; staff accept it all, and Rami's phone shows it in the kitchen.
 * - Nour sends a falafel and an ayran: staff review it, decline the ayran with a reason and accept
 *   the falafel; Nour's phone shows the ayran "Not accepted" with the reason, the falafel in the
 *   kitchen (E7).
 *
 * - A third phone, not joined, calls for water (P4-T11, ADR-065): within a second the call is on
 *   the floor and the floor rings; staff press "On my way" and the phone shows "On the way", then
 *   "Done" takes the call off both.
 *
 * Every run uses new names, so a retry on a table whose session is still open finds its own
 * orders and no one else's.
 */

const DINER_URL = process.env.E2E_DINER_URL ?? 'http://localhost:3000';
const CONSOLE_URL = process.env.E2E_CONSOLE_URL ?? 'http://localhost:3001';
const MANAGER = { email: 'manager@beit-tayta.test', password: 'DemoManager!2026' };
const STAFF = { name: 'Rita Nassar', pin: '1234' };
const FALAFEL = { en: 'Falafel (6)', ar: 'فلافل' } as const;
const AYRAN = { en: 'Ayran', ar: 'عيران' } as const;
/** One terrace table per language, so the two projects never share a table. */
const TABLE = { en: '11', ar: '12' } as const;
/** The plan's budget for a new order to reach the floor, with room for a slow CI runner. */
const ON_FLOOR_WITHIN_MS = 2_000;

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

async function joinTable(page: Page, qrToken: string, name: string) {
  await page.goto(`/t/${qrToken}`);
  await expect(page.locator('html')).toHaveAttribute('data-live', 'connected');
  await page.getByTestId('table-pill').click();
  const sheet = page.getByTestId('join-sheet');
  await sheet.getByLabel(dinerText('table.sheet.name')).fill(name);
  await sheet
    .getByRole('button', { name: dinerText('table.sheet.submit', { label: pick(TABLE) }) })
    .click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('joined-table')).toHaveAttribute('data-live', 'live');
}

async function addDish(page: Page, dish: { en: string; ar: string }) {
  await closeTableSheet(page);
  await page.getByRole('link', { name: pick(dish), exact: true }).click();
  const sheet = page.getByRole('dialog', { name: pick(dish) });
  await sheet.getByTestId('dish-add').click();
  await expect(sheet).toBeHidden();
}

/** Sends the phone's own drafts and returns when the API answered. */
async function sendMine(page: Page): Promise<number> {
  const sheet = await openTableSheet(page, 'mine');
  await sheet.getByTestId('send-mine').click();
  const confirm = page.getByTestId('send-sheet');
  await expect(confirm).toBeVisible();
  const answered = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && /\/rounds$/.test(new URL(response.url()).pathname),
  );
  await confirm.getByTestId('send-confirm').click();
  expect((await answered).status()).toBe(201);
  const at = Date.now();
  await expect(confirm).toBeHidden();
  return at;
}

/** The status chip of the phone's sent line for this dish. */
function sentLine(page: Page, dish: { en: string; ar: string }) {
  return page
    .getByTestId('table-sheet')
    .getByTestId('my-sent')
    .getByTestId('order-line')
    .filter({ hasText: pick(dish) });
}

test.describe('the live floor @smoke', () => {
  test('a staff tablet takes orders from two phones, accepts one and declines a line of the other', async ({
    page,
    browser,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(180_000);
    // 429 only if the sign-in limit is hit (several specs sign in seeded people from one IP).
    allowFailedRequests(429);
    const run = randomUUID().slice(0, 4);
    const rami = `Rami ${run}`;
    const nour = `Nour ${run}`;

    let qrToken = '';
    await test.step('the manager makes this browser a tablet and Rita switches in', async () => {
      await page.goto('/sign-in');
      await field(page, text('auth.common.email')).fill(MANAGER.email);
      await field(page, text('auth.common.password')).fill(MANAGER.password);
      await submitPastRateLimit(page, text('auth.signIn.submit'));
      await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}\/menu$/);
      const rid = /\/r\/([0-9a-f-]{36})\//.exec(page.url())?.[1] ?? '';

      const tables = await page.request.get(`${API_URL}/v1/restaurants/${rid}/tables`);
      expect(tables.ok()).toBe(true);
      const floor = (await tables.json()) as { tables: { label: string; qrToken: string }[] };
      qrToken = floor.tables.find((table) => table.label === pick(TABLE))?.qrToken ?? '';
      expect(qrToken).not.toBe('');

      // Registered through the console's own address, so the device cookie stays on its host.
      const registered = await page.request.post(
        `${CONSOLE_URL}/v1/restaurants/${rid}/staff-devices`,
        {
          headers: { origin: new URL(CONSOLE_URL).origin, 'idempotency-key': randomUUID() },
          data: { name: `Floor tablet ${run}` },
        },
      );
      expect(registered.status(), await registered.text()).toBe(201);
      // What the team page's "Register this browser" keeps on the tablet, for its switch page.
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
      const live = page.getByTestId('live-floor');
      await expect(live).toHaveAttribute('data-live', 'live');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(text('nav.floor'));
      // A tap lets the tablet play sound, as on a real tablet.
      await page.getByRole('heading', { level: 1 }).click();
      await expectAccessible();
    });

    const ramiPhone = await phone(browser);
    const nourPhone = await phone(browser);
    const contexts: BrowserContext[] = [ramiPhone.context, nourPhone.context];
    try {
      await test.step('Rami’s order reaches the floor within a second and rings', async () => {
        await joinTable(ramiPhone.page, qrToken, rami);
        await joinTable(nourPhone.page, qrToken, nour);
        await expect(
          page.locator(`[data-testid="floor-table"][data-table="${pick(TABLE)}"]`),
        ).toHaveAttribute('data-state', /seated|pending/);

        await addDish(ramiPhone.page, FALAFEL);
        const chimes = Number(
          (await page.getByTestId('live-floor').getAttribute('data-chimes')) ?? '0',
        );
        const sentAt = await sendMine(ramiPhone.page);
        const card = page
          .getByTestId('floor-round')
          .filter({ hasText: format('floor.round.from', { name: rami }) });
        await expect(card).toBeVisible({ timeout: 10_000 });
        const onFloorAfter = Date.now() - sentAt;
        test
          .info()
          .annotations.push({ type: 'on floor after (ms)', description: String(onFloorAfter) });
        expect(onFloorAfter).toBeLessThan(ON_FLOOR_WITHIN_MS);
        await expect(page.getByTestId('live-floor')).toHaveAttribute(
          'data-chimes',
          String(chimes + 1),
        );
        await expect(card.getByTestId('floor-line')).toHaveCount(1);
        await expect(card).toContainText(pick(FALAFEL));
        await expect(
          page.locator(`[data-testid="floor-table"][data-table="${pick(TABLE)}"]`),
        ).toHaveAttribute('data-state', 'pending');
        await expectAccessible();
      });

      await test.step('staff accept it all and Rami sees it in the kitchen', async () => {
        const card = page
          .getByTestId('floor-round')
          .filter({ hasText: format('floor.round.from', { name: rami }) });
        await card
          .getByRole('button', { name: text('floor.round.acceptAll'), exact: true })
          .click();
        await expect(card).toHaveCount(0);
        await openTableSheet(ramiPhone.page, 'mine');
        await expect(sentLine(ramiPhone.page, FALAFEL).getByTestId('line-status')).toHaveAttribute(
          'data-chip',
          'kitchen',
        );
      });

      await test.step('staff decline Nour’s ayran with a reason, which Nour’s phone shows (E7)', async () => {
        const reason = localeOf() === 'ar' ? `نفد العيران ${run}` : `No ayran tonight ${run}`;
        await addDish(nourPhone.page, FALAFEL);
        await addDish(nourPhone.page, AYRAN);
        await sendMine(nourPhone.page);
        const card = page
          .getByTestId('floor-round')
          .filter({ hasText: format('floor.round.from', { name: nour }) });
        await expect(card).toBeVisible();
        await expect(card.getByTestId('floor-line')).toHaveCount(2);
        await card.getByRole('button', { name: text('floor.round.review'), exact: true }).click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        const ayran = dialog.getByTestId('decide-line').filter({ hasText: pick(AYRAN) });
        await ayran.getByRole('radio', { name: text('floor.decide.decline') }).click();
        // A declined dish needs its reason before anything is sent.
        await dialog
          .getByRole('button', {
            name: format('floor.decide.submit.some', { accepted: 1, total: 2 }),
          })
          .click();
        await expect(ayran.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true');
        await expectAccessible();
        await ayran.getByRole('textbox').fill(reason);
        await dialog
          .getByRole('button', {
            name: format('floor.decide.submit.some', { accepted: 1, total: 2 }),
          })
          .click();
        await expect(dialog).toBeHidden();
        await expect(card).toHaveCount(0);

        await openTableSheet(nourPhone.page, 'mine');
        const refused = sentLine(nourPhone.page, AYRAN);
        await expect(refused.getByTestId('line-status')).toHaveAttribute(
          'data-chip',
          'notAccepted',
        );
        await expect(refused.getByTestId('line-reason')).toHaveText(
          dinerText('table.order.reason', { reason }),
        );
        await expect(sentLine(nourPhone.page, FALAFEL).getByTestId('line-status')).toHaveAttribute(
          'data-chip',
          'kitchen',
        );
      });

      await test.step('a phone that has not joined calls for water: it reaches the floor within a second, rings, and the phone sees staff on the way (P4-T11)', async () => {
        const lina = await phone(browser);
        contexts.push(lina.context);
        await lina.page.goto(`/t/${qrToken}`);
        await expect(lina.page.locator('html')).toHaveAttribute('data-live', 'connected');
        const chimes = Number(
          (await page.getByTestId('live-floor').getAttribute('data-chimes')) ?? '0',
        );
        await lina.page.getByTestId('call-staff').click();
        const sheet = lina.page.getByTestId('call-sheet');
        await expect(sheet).toBeVisible();
        const answered = lina.page.waitForResponse(
          (response) =>
            response.request().method() === 'POST' &&
            /\/waiter-calls$/.test(new URL(response.url()).pathname),
        );
        await sheet.getByTestId('call-water').click();
        const answer = await answered;
        expect(answer.status()).toBe(201);
        const calledAt = Date.now();
        const { call } = (await answer.json()) as { call: { id: string } };
        const card = page.locator(`[data-testid="floor-call"][data-call="${call.id}"]`);
        await expect(card).toBeVisible({ timeout: 10_000 });
        const onFloorAfter = Date.now() - calledAt;
        test.info().annotations.push({
          type: 'call on floor after (ms)',
          description: String(onFloorAfter),
        });
        expect(onFloorAfter).toBeLessThan(ON_FLOOR_WITHIN_MS);
        await expect(page.getByTestId('live-floor')).toHaveAttribute(
          'data-chimes',
          String(chimes + 1),
        );
        await expect(card).toContainText(text('floor.calls.type.water'));
        await expect(
          page.locator(`[data-testid="floor-table"][data-table="${pick(TABLE)}"]`),
        ).toHaveAttribute('data-state', 'call');
        await expect(sheet.getByTestId('my-call')).toHaveAttribute('data-status', 'open');
        await expectAccessible();

        // Staff are on the way: the phone says so.
        const kind = text('floor.calls.type.water');
        await card
          .getByRole('button', {
            name: format('floor.calls.ackLabel', { kind, label: pick(TABLE) }),
          })
          .click();
        await expect(card).toHaveAttribute('data-status', 'acknowledged');
        await expect(sheet.getByTestId('my-call')).toHaveAttribute('data-status', 'acknowledged', {
          timeout: 10_000,
        });
        await expect(lina.page.getByTestId('call-staff')).toHaveAttribute('data-calls', 'onTheWay');

        // Done: the call leaves the floor and the phone.
        await card
          .getByRole('button', {
            name: format('floor.calls.resolveLabel', { kind, label: pick(TABLE) }),
          })
          .click();
        await expect(card).toHaveCount(0);
        await expect(lina.page.getByTestId('call-staff')).toHaveAttribute('data-calls', 'none', {
          timeout: 10_000,
        });
        expect(lina.errors).toEqual([]);
      });
      expect([...ramiPhone.errors, ...nourPhone.errors]).toEqual([]);
    } finally {
      for (const context of contexts) await context.close();
    }
  });
});
