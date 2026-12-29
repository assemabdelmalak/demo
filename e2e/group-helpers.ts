import { randomUUID } from 'node:crypto';

import { type Browser, type BrowserContext, type Page } from '@playwright/test';

import {
  API_URL,
  field,
  format,
  latestCode,
  latestMail,
  localeOf,
  PASSWORD,
  submitPastRateLimit,
  text,
  uniqueEmail,
} from './console-helpers';
import { closeTableSheet, dinerText, openTableSheet } from './diner-helpers';
import { expect, test } from './fixtures';

/**
 * Shared by the group ordering suite's specs (`console.group.spec.ts` and `console.group-bill.spec.ts`): the restaurant's owner
 * through the API, its staff, phones at 360 px, what a diner taps, and the waiter's floor.
 */

const DINER_URL = process.env.E2E_DINER_URL ?? 'http://localhost:3000';
const CONSOLE_URL = process.env.E2E_CONSOLE_URL ?? 'http://localhost:3001';
export const PEOPLE = {
  rami: { en: 'Rami', ar: 'رامي' },
  nour: { en: 'Nour', ar: 'نور' },
  lina: { en: 'Lina', ar: 'لينا' },
  karim: { en: 'Karim', ar: 'كريم' },
} as const;
/** How long a phone may take to hear another phone's or staff's change. */
export const LIVE_WITHIN_MS = 10_000;

export const pick = (value: { en: string; ar: string }) => value[localeOf()];

export type Cookies = Awaited<ReturnType<BrowserContext['storageState']>>['cookies'];

/** One of the owner's changes, through the API; fails the test when it is refused. */
export async function ownerWrites<T>(
  owner: BrowserContext,
  method: 'post' | 'patch' | 'put',
  path: string,
  data?: unknown,
): Promise<T> {
  const response = await owner.request[method](`${API_URL}${path}`, {
    headers: { origin: new URL(CONSOLE_URL).origin, 'idempotency-key': randomUUID() },
    ...(data === undefined ? {} : { data }),
  });
  expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}

/**
 * A member of the owner's organisation: the owner invites them with `role`, and they sign up in a
 * browser of their own from the invitation's link. Returns their sign-in. The new browser takes
 * the project's settings, its language cookie included, so the pages are in the test's language.
 */
export async function newMember(
  browser: Browser,
  owner: BrowserContext,
  role: 'staff' | 'kitchen',
  name: string,
): Promise<Cookies> {
  const email = uniqueEmail(`${localeOf()}-${role}`);
  await ownerWrites(owner, 'post', '/v1/invitations', { email, role });
  const context = await browser.newContext({ baseURL: CONSOLE_URL, locale: 'en-US' });
  try {
    const page = await context.newPage();
    const mail = await latestMail(page, email, (body) => body.includes('/accept-invitation/'));
    const link = /\/accept-invitation\/[0-9a-f-]{36}/.exec(mail)?.[0] ?? '';
    expect(link).not.toBe('');
    await page.goto(link);
    await page.getByRole('link', { name: text('auth.invitation.signUp') }).click();
    await expect(page).toHaveURL(/\/sign-up\?/);
    await field(page, text('auth.common.name')).fill(name);
    await field(page, text('auth.common.email')).fill(email);
    await field(page, text('auth.common.password')).fill(PASSWORD);
    await submitPastRateLimit(page, text('auth.signUp.submit'));
    await expect(page).toHaveURL(/\/verify-email\?/);
    await field(page, text('auth.common.code')).fill(await latestCode(page, email));
    await submitPastRateLimit(page, text('auth.verifyEmail.submit'));
    await expect(page).toHaveURL(/\/accept-invitation\//);
    await page.getByRole('button', { name: text('auth.invitation.accept') }).click();
    await expect(page).toHaveURL(role === 'staff' ? /\/floor$/ : /\/kitchen$/);
    const { cookies } = await context.storageState();
    return cookies.filter((cookie) => cookie.name !== 'NEXT_LOCALE');
  } finally {
    await context.close();
  }
}

export interface Phone {
  page: Page;
  context: BrowserContext;
  errors: string[];
}

/**
 * A phone: its own browser context at 360 px in the test's language. Its console errors fail the
 * test, except the statuses it provokes on purpose and, once `offline` is set, the requests the
 * browser could not send while offline.
 */
export async function phone(
  browser: Browser,
  options: { allowed?: number[]; offline?: boolean } = {},
): Promise<Phone> {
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
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const status = /Failed to load resource: .*status of (\d{3})/.exec(message.text())?.[1];
    if (status && options.allowed?.includes(Number(status))) return;
    if (options.offline && /ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED/.test(message.text())) {
      return;
    }
    errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return { page, context, errors };
}

export async function phones(browser: Browser, count: number): Promise<Phone[]> {
  const made: Phone[] = [];
  for (let index = 0; index < count; index += 1) made.push(await phone(browser));
  return made;
}

/** Adds a dish from the menu, one of it or `quantity`, with the table sheet closed. */
export async function addDish(page: Page, dish: { en: string; ar: string }, quantity = 1) {
  await closeTableSheet(page);
  await page.getByRole('link', { name: pick(dish), exact: true }).click();
  const sheet = page.getByRole('dialog', { name: pick(dish) });
  await expect(sheet).toBeVisible();
  for (let count = 1; count < quantity; count += 1) {
    await sheet.getByTestId('dish-quantity').getByRole('button').last().click();
    await expect(sheet.getByTestId('dish-quantity-value')).toHaveText(String(count + 1));
  }
  await sheet.getByTestId('dish-add').click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('draft-notice')).toHaveText(
    dinerText('table.drafts.added', { name: pick(dish) }),
  );
}

/** The phone's draft line for a dish, in **Mine**. */
export function draftLine(page: Page, dish: { en: string; ar: string }) {
  return page
    .getByTestId('table-sheet')
    .getByTestId('my-drafts')
    .getByTestId('draft-line')
    .filter({ hasText: pick(dish) });
}

/** Shares the phone's draft of a dish with the people named, in equal parts. */
export async function shareWith(page: Page, dish: { en: string; ar: string }, names: string[]) {
  await openTableSheet(page, 'mine');
  await draftLine(page, dish)
    .getByRole('button', { name: dinerText('table.drafts.shareLabel', { name: pick(dish) }) })
    .click();
  const sheet = page.getByTestId('share-sheet');
  await expect(sheet).toBeVisible();
  for (const name of names) {
    await sheet.getByTestId('share-person').filter({ hasText: name }).getByRole('checkbox').check();
  }
  await sheet.getByTestId('share-save').click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('draft-notice')).toHaveText(
    dinerText('table.drafts.shared', { name: pick(dish) }),
  );
}

/** Turns the phone's "I'm ready" on. */
export async function getReady(page: Page) {
  const sheet = await openTableSheet(page, 'mine');
  const ready = sheet.getByTestId('ready-switch');
  await ready.click();
  await expect(ready).toHaveAttribute('aria-checked', 'true');
}

/** Confirms the open send sheet and waits for the API's 201. */
export async function confirmSend(page: Page) {
  const confirm = page.getByTestId('send-sheet');
  await expect(confirm).toBeVisible();
  const answered = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && /\/rounds$/.test(new URL(response.url()).pathname),
  );
  await confirm.getByTestId('send-confirm').click();
  expect((await answered).status()).toBe(201);
  await expect(confirm).toBeHidden();
}

export async function sendMine(page: Page) {
  const sheet = await openTableSheet(page, 'mine');
  await sheet.getByTestId('send-mine').click();
  await confirmSend(page);
}

/**
 * Review pictures for a phase's demo checkpoint (CLAUDE §2.5), not a check of behaviour: a
 * scenario saves its screens at each step under `demo-screens/<phase>/<project>/` (outside `test-results/`, which the next Playwright run in the
 * same CI job empties). CI uploads that folder with its job's `demo-screens-…` artifact on pull requests.
 * A picture that cannot be taken is noted on the test and skipped, never a failure.
 */
let demoShots = 0;
export async function demoShot(
  page: Page,
  phase: string,
  name: string,
  options: { fullPage?: boolean } = {},
): Promise<void> {
  try {
    await page.evaluate(() => document.fonts.ready);
    // Let a sheet's slide finish so the picture shows where it stops.
    await page.waitForTimeout(400);
    demoShots += 1;
    const folder = `demo-screens/${phase}/${test.info().project.name}`;
    await page.screenshot({
      ...options,
      path: `${folder}/${String(demoShots).padStart(2, '0')}-${name}.png`,
    });
  } catch (error) {
    test
      .info()
      .annotations.push({ type: 'demo picture skipped', description: `${name}: ${String(error)}` });
  }
}

/** The waiter's floor in the test's page, live. */
export async function openFloor(page: Page, rid: string) {
  await page.goto(`/floor?r=${rid}`);
  const live = page.getByTestId('live-floor');
  await expect(live).toHaveAttribute('data-live', 'live');
}

/** Opens a table's detail from its tile on the floor. */
export async function openTableDetail(page: Page, label: string) {
  await page
    .getByTestId('floor-table-link')
    .filter({ has: page.locator(`[data-testid="floor-table"][data-table="${label}"]`) })
    .click();
  await expect(page.getByTestId('table-detail')).toHaveAttribute('data-live', 'live');
}

/** Closes the table whose detail is open, with nothing left to pay: back to the floor. */
export async function closeTable(page: Page) {
  await page.getByTestId('close-table').click();
  await page.getByTestId('close-table-confirm').click();
  await expect(page).toHaveURL(/\/floor\?r=/);
}

/** The waiting order a person sent, on the floor. */
export function roundFrom(page: Page, label: string, name: string) {
  return page
    .locator(`[data-testid="floor-round"][data-table="${label}"]`)
    .filter({ hasText: format('floor.round.from', { name }) });
}
