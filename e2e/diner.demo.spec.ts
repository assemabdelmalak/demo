import { type Page } from '@playwright/test';

import { localeOf } from './console-helpers';
import { expect, test } from './fixtures';

/**
 * Review screens for the Phase 3 demo checkpoint (CLAUDE §2.5), not a test of behaviour: a phone
 * opens Beit Tayta's menu by its link at phone width, in English (mobile-en) and Arabic
 * (mobile-ar), and a picture of each step is saved under `test-results/demo-screens/<project>/`:
 * the menu, a search, Fattoush's sheet with a protein chosen, Muhammara's confirmed allergens,
 * Vine leaves' "not confirmed" line and the tree-nut filter. It only reads the published menu.
 * CI runs it on pull requests only, beside the console's screens (`console.demo.spec.ts`), and
 * uploads the pictures (artifact `demo-screens-diner`). Needs `pnpm db:seed` on the running stack.
 */

const SLUG = 'beit-tayta';
const FATTOUSH = { en: 'Fattoush', ar: 'فتّوش' } as const;
const HALLOUMI = { en: 'Halloumi', ar: 'حلّوم' } as const;
const MUHAMMARA = { en: 'Muhammara', ar: 'محمّرة' } as const;
const VINE_LEAVES = { en: 'Vine leaves', ar: 'ورق عنب' } as const;
const TREE_NUTS = { en: 'Tree nuts', ar: 'المكسّرات' } as const;

const pick = (text: { en: string; ar: string }) => text[localeOf()];

async function settle(page: Page): Promise<void> {
  // Not 'networkidle': the live menu keeps a connection open (ADR-053), so the network never
  // goes quiet. Wait for the fonts and every photo the page has started instead.
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() =>
    Array.from(document.images).every((image) => image.loading === 'lazy' || image.complete),
  );
  // Let the sheet's slide (220 ms) finish so the picture shows where it stops.
  await page.waitForTimeout(400);
}

test.describe('demo screens @demo-screens', () => {
  test('a phone opens the Beit Tayta menu', async ({ page }, info) => {
    test.setTimeout(180_000);
    const folder = `test-results/demo-screens/${info.project.name}`;
    let n = 0;
    const shoot = async (name: string, fullPage = false) => {
      await settle(page);
      n += 1;
      await page.screenshot({
        path: `${folder}/${String(n).padStart(2, '0')}-${name}.png`,
        fullPage,
      });
    };
    const dish = (name: { en: string; ar: string }) =>
      page.getByRole('link', { name: pick(name), exact: true });
    const closeSheet = async () => {
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    };

    await page.goto(`/r/${SLUG}`);
    await expect(page.locator('html')).toHaveAttribute('data-live', 'connected');
    await shoot('menu');
    await shoot('menu-full', true);

    await dish(FATTOUSH).click();
    const fattoush = page.getByRole('dialog', { name: pick(FATTOUSH) });
    await expect(fattoush).toBeVisible();
    await fattoush.getByRole('radio', { name: pick(HALLOUMI) }).check();
    await shoot('fattoush-with-halloumi');
    await closeSheet();

    await dish(MUHAMMARA).click();
    const muhammara = page.getByRole('dialog', { name: pick(MUHAMMARA) });
    await expect(muhammara).toBeVisible();
    await muhammara.getByTestId('dish-allergens').scrollIntoViewIfNeeded();
    await shoot('muhammara-allergens');
    await closeSheet();

    await dish(VINE_LEAVES).click();
    const vineLeaves = page.getByRole('dialog', { name: pick(VINE_LEAVES) });
    await expect(vineLeaves).toBeVisible();
    await vineLeaves.getByTestId('dish-allergens').scrollIntoViewIfNeeded();
    await shoot('vine-leaves-not-confirmed');
    await closeSheet();

    await page.getByTestId('menu-search').locator('summary').click();
    const field = page.getByRole('searchbox');
    await field.fill('fatoush');
    await expect(page.getByTestId('search-result').first()).toBeVisible();
    await shoot('search-fatoush');

    await field.fill('');
    await page.getByTestId('filter-allergens').locator('summary').click();
    await page.getByRole('checkbox', { name: pick(TREE_NUTS), exact: true }).check();
    await expect(page.getByTestId('search-results')).toBeVisible();
    await shoot('without-tree-nuts', true);
  });
});
