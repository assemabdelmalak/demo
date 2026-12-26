import { type Browser, type Page } from '@playwright/test';

import { localeOf } from './console-helpers';
import { dinerText } from './diner-helpers';
import { expect } from './fixtures';

/** A diner's phone at a table, for the staff bill's journeys (P5-T03.b, P5-T03.c). */

const DINER_URL = process.env.E2E_DINER_URL ?? 'http://localhost:3000';

/** A phone of its own, in the test's language, at 360 px. */
export async function phone(browser: Browser) {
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

export async function joinTable(page: Page, qrToken: string, label: string, name: string) {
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
export async function sessionOf(page: Page, qrToken: string): Promise<string> {
  const ticket = await page.evaluate(
    (key) => window.localStorage.getItem(key),
    `radd.table.${qrToken}`,
  );
  return (JSON.parse(ticket ?? '{}') as { sessionId: string }).sessionId;
}
