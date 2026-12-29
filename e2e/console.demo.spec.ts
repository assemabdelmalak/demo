import { field, submitPastRateLimit, text } from './console-helpers';
import { expect, test } from './fixtures';

import type { Page } from '@playwright/test';

/**
 * Review screens for a phase's demo checkpoint (CLAUDE §2.5), not a test of behaviour: the seeded
 * owner opens each Phase 2 page of Beit Tayta at 360 px, in English (phone-console) and Arabic
 * (phone-console-ar), and a picture of each is saved under `test-results/demo-screens/<project>/`.
 * It changes nothing in the seed. CI runs it on pull requests only and uploads the pictures
 * (artifact `demo-screens-console-service`); the phase's docs pass copies them to `docs/demo/phase-NN/`.
 * Needs `pnpm db:seed` on the running stack.
 */

const OWNER = { email: 'owner@beit-tayta.test', password: 'DemoOwner!2026' } as const;

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  // Let entrance animations finish so the picture shows the final colours.
  await page.waitForTimeout(400);
}

test.describe('demo screens @demo-screens', () => {
  test('the seeded owner opens each Phase 2 page', async ({ page, allowFailedRequests }, info) => {
    test.setTimeout(180_000);
    allowFailedRequests(429);
    const folder = `test-results/demo-screens/${info.project.name}`;
    let n = 0;
    const shoot = async (name: string) => {
      await settle(page);
      n += 1;
      await page.screenshot({ path: `${folder}/${String(n).padStart(2, '0')}-${name}.png` });
    };

    await page.goto('/sign-in');
    await field(page, text('auth.common.email')).fill(OWNER.email);
    await field(page, text('auth.common.password')).fill(OWNER.password);
    await submitPastRateLimit(page, text('auth.signIn.submit'));
    await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}\/menu$/);
    const base = new URL(page.url()).pathname.replace(/\/menu$/, '');

    await shoot('menu');
    // Hummus's drawer (the first category shows when the page opens). A picture only: if the
    // seed's first dish ever changes, the step is skipped rather than failing the run.
    const hummus = page
      .locator('section#dishes li')
      .getByRole('button', { name: /^(Hummus|حمّص)/ })
      .first();
    if (await hummus.isVisible().catch(() => false)) {
      await hummus.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await shoot('dish-drawer');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();
    }
    for (const section of ['allergens', 'tables', 'team', 'settings'] as const) {
      await page.goto(`${base}/${section}`);
      await expect(page).toHaveURL(new RegExp(`${base}/${section}$`));
      await shoot(section);
    }
  });
});
