import { type Page } from '@playwright/test';

import { expectNoHorizontalScroll, localeOf, signUpOwner, text } from './console-helpers';
import { expect, test } from './fixtures';

/**
 * Logo and cover photo (P2-T02.c): a new owner uploads both from the settings page on a 360 px
 * phone, in English (phone-console) and Arabic (phone-console-ar). The file goes from the browser
 * to storage, the worker prepares it, and the console shows the prepared image. Needs the API,
 * the worker, storage (SeaweedFS) with the console allowed by its CORS, and a Mailpit inbox.
 */

/** A JPEG drawn in the page, so the test carries no image file: a plate on a table. */
async function photo(page: Page, width: number, height: number): Promise<Buffer> {
  const base64 = await page.evaluate(
    async ([w, h]) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('no 2d context');
      const table = context.createLinearGradient(0, 0, w, h);
      table.addColorStop(0, '#8a5a3b');
      table.addColorStop(1, '#c48b5c');
      context.fillStyle = table;
      context.fillRect(0, 0, w, h);
      context.fillStyle = '#f4efe6';
      context.beginPath();
      context.arc(w / 2, h / 2, Math.min(w, h) * 0.38, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = '#d9b36c';
      context.beginPath();
      context.arc(w / 2, h / 2, Math.min(w, h) * 0.24, 0, Math.PI * 2);
      context.fill();
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, 'image/jpeg', 0.9);
      });
      if (!blob) throw new Error('no JPEG');
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary);
    },
    [width, height] as const,
  );
  return Buffer.from(base64, 'base64');
}

test.describe('logo and cover photo @smoke', () => {
  test('upload, see the prepared image after a reload, then remove it', async ({
    page,
    expectAccessible,
    allowFailedRequests,
  }) => {
    test.setTimeout(180_000);
    allowFailedRequests(429);
    const locale = localeOf();
    const stamp = `${locale}-${String(Date.now())}`;
    await signUpOwner(page, `E2E Photos ${stamp}`);
    await page.getByLabel(text('createRestaurant.name'), { exact: true }).fill(`Photos ${stamp}`);
    await page
      .getByLabel(text('createRestaurant.slug'), { exact: true })
      .fill(`e2e-photos-${stamp}`);
    await page.getByRole('button', { name: text('createRestaurant.submit') }).click();
    await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}\/settings$/);

    const section = page.locator('section#images');
    const logo = section.getByRole('group', { name: text('settings.images.logo') });
    const cover = section.getByRole('group', { name: text('settings.images.cover') });
    await expect(logo.getByText(text('settings.images.logoEmpty'))).toBeVisible();
    await expect(cover.getByText(text('settings.images.coverEmpty'))).toBeVisible();
    await section.scrollIntoViewIfNeeded();
    await expectAccessible();
    await expectNoHorizontalScroll(page);

    // A HEIC photo is refused in the browser, with what to do instead; nothing is uploaded.
    const chooser = (group: typeof logo) => group.locator('input[data-upload="choose"]');
    await chooser(logo).setInputFiles({
      name: 'IMG_0042.HEIC',
      mimeType: 'image/heic',
      buffer: Buffer.from('not really a photo'),
    });
    await expect(logo.getByText(text('upload.problem.heic'))).toBeVisible();
    await logo.getByRole('button', { name: text('upload.dismiss') }).click();
    await expect(logo.getByText(text('upload.problem.heic'))).toBeHidden();

    // The logo: uploaded, prepared by the worker, attached, and shown from the CDN.
    const logoImage = logo.getByRole('img', { name: text('settings.images.logoAlt') });
    const attached = page.waitForResponse(
      (response) =>
        response.request().method() === 'PATCH' &&
        /\/v1\/restaurants\/[^/]+$/.test(new URL(response.url()).pathname),
    );
    await chooser(logo).setInputFiles({
      name: 'logo.jpg',
      mimeType: 'image/jpeg',
      buffer: await photo(page, 600, 600),
    });
    expect((await attached).status()).toBe(200);
    await expect(logoImage).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(text('settings.saved')).first()).toBeVisible();
    // Loaded from a prepared size: never wider than the 600 px original.
    await expect
      .poll(() => logoImage.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    expect(await logoImage.evaluate((img: HTMLImageElement) => img.currentSrc)).toMatch(
      /\/(320|600)\.(avif|webp)$/,
    );

    // The cover, a wide phone photo.
    const coverImage = cover.getByRole('img', { name: text('settings.images.coverAlt') });
    await chooser(cover).setInputFiles({
      name: 'cover.jpg',
      mimeType: 'image/jpeg',
      buffer: await photo(page, 1600, 900),
    });
    await expect(coverImage).toBeVisible({ timeout: 60_000 });
    // The browser picks a prepared size, never the original.
    const shown = await coverImage.evaluate((img: HTMLImageElement) => img.currentSrc);
    expect(shown).toMatch(/\/(320|640|1280)\.(avif|webp)$/);
    expect(shown).not.toContain('uploads/');

    // Both are stored: a reload shows them.
    await page.reload();
    await expect(logoImage).toBeVisible();
    await expect(coverImage).toBeVisible();
    await expect(logo.getByRole('button', { name: text('upload.replace') })).toBeVisible();
    await section.scrollIntoViewIfNeeded();
    await expectAccessible();
    await expectNoHorizontalScroll(page);

    // Removing the logo takes effect at once.
    await logo.getByRole('button', { name: text('upload.remove') }).click();
    await expect(logo.getByText(text('settings.images.logoEmpty'))).toBeVisible();
    await expect(page.getByText(text('settings.images.removed')).first()).toBeVisible();
    await page.reload();
    await expect(logo.getByText(text('settings.images.logoEmpty'))).toBeVisible();
    await expect(coverImage).toBeVisible();
  });
});
