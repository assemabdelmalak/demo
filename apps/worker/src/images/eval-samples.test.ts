import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MENU_PAGE_MAX_EDGE } from '@radd/shared';

import { processMenuPage } from './menu-page';

const samples = resolve(__dirname, '../../../../packages/ai/evals/import/menus');
const pictures = readdirSync(samples, { recursive: true, encoding: 'utf8' }).filter((file) =>
  file.endsWith('.webp'),
);

describe('the pictures of the accuracy tests (ADR-081)', () => {
  it('are 17', () => {
    expect(pictures).toHaveLength(17);
  });

  it.each(pictures)('%s is taken like an upload, at its full size', async (file) => {
    const page = await processMenuPage(readFileSync(join(samples, file)), 'image/webp');
    expect(page).toMatchObject({ width: 1654, height: 2339 });
    expect(page.height).toBeLessThanOrEqual(MENU_PAGE_MAX_EDGE);
  });
});
