import { type Page } from '@playwright/test';

import { format, localeOf, signUpOwner, text } from './console-helpers';
import { expect, test } from './fixtures';

/** Shared by the browser tests of the menu import (P6-T03, ADR-076). */

/** A photo drawn in the page, `left` and `right` in two colours so that a turn shows. */
export async function photo(
  page: Page,
  name: string,
  { width = 1200, height = 900, left = '#c0392b', right = '#2456a6' } = {},
) {
  const base64 = await page.evaluate(
    async ({ width, height, left, right }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('no 2d context');
      context.fillStyle = left;
      context.fillRect(0, 0, width / 2, height);
      context.fillStyle = right;
      context.fillRect(width / 2, 0, width / 2, height);
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, 'image/jpeg', 0.9);
      });
      if (!blob) throw new Error('no JPEG');
      let binary = '';
      for (const byte of new Uint8Array(await blob.arrayBuffer())) {
        binary += String.fromCharCode(byte);
      }
      return btoa(binary);
    },
    { width, height, left, right },
  );
  return { name, mimeType: 'image/jpeg', buffer: Buffer.from(base64, 'base64') };
}

export const csv = (name: string, rows: string[]) => ({
  name,
  mimeType: 'text/csv',
  buffer: Buffer.from(`name,price\n${rows.join('\n')}\n`),
});

/** A new owner with a restaurant, on its import page. */
export async function openImport(page: Page, label: string): Promise<string> {
  const stamp = `${localeOf()}-${test.info().project.name.length}-${String(Date.now())}`;
  await signUpOwner(page, `E2E ${label} ${stamp}`);
  await page.getByLabel(text('createRestaurant.name'), { exact: true }).fill(`${label} ${stamp}`);
  await page
    .getByLabel(text('createRestaurant.slug'), { exact: true })
    .fill(`e2e-${label.toLowerCase()}-${stamp}`);
  await page.getByRole('button', { name: text('createRestaurant.submit') }).click();
  await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}\/settings$/);
  const rid = /\/r\/([0-9a-f-]{36})\//.exec(page.url())?.[1] ?? '';
  await page.goto(`/r/${rid}/menu`);
  await page.getByRole('link', { name: text('imports.link') }).click();
  await expect(page).toHaveURL(new RegExp(`/r/${rid}/menu/import$`));
  await expect(page.getByRole('heading', { name: text('imports.title'), level: 1 })).toBeVisible();
  return rid;
}

export const chooser = (page: Page) => page.locator('input[data-upload="choose"]');
/** The button that starts, whatever number of pages it says. */
export const startButton = (page: Page) =>
  page.getByRole('button', { name: new RegExp(`^${localeOf() === 'ar' ? 'اقرأ' : 'Read'} `) });
/** The draft's review. */
export const read = (page: Page) => page.getByTestId('import-read');

/** "Page 3". */
export const pageName = (number: number) => format('imports.compose.page', { number });
