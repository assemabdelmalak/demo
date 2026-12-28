import { describe, expect, it } from 'vitest';

import { IMPORT_STATUSES } from '../enums.js';
import { uuidv7 } from '../ids.js';
import { parseQueuePayload } from '../queues.js';
import { createImportSchema, IMPORT_MAX_PAGES, OPEN_IMPORT_STATUSES } from './imports.js';

const ids = (count: number) => Array.from({ length: count }, () => uuidv7());

describe('createImportSchema (ADR-076)', () => {
  it('asks for Arabic and English unless told otherwise', () => {
    expect(createImportSchema.parse({ assetIds: ids(1) }).options).toEqual({
      targetLocales: ['ar', 'en'],
    });
    expect(
      createImportSchema.parse({ assetIds: ids(1), options: { currencyHint: 'LBP' } }).options,
    ).toEqual({ targetLocales: ['ar', 'en'], currencyHint: 'LBP' });
  });

  it('takes 1 to 30 files, each once', () => {
    expect(createImportSchema.safeParse({ assetIds: ids(IMPORT_MAX_PAGES) }).success).toBe(true);
    const twice = uuidv7();
    for (const assetIds of [[], ids(IMPORT_MAX_PAGES + 1), [twice, twice], ['nope']]) {
      expect(createImportSchema.safeParse({ assetIds }).success).toBe(false);
    }
  });

  it('refuses unknown languages, currencies and fields', () => {
    for (const options of [
      { targetLocales: [] },
      { targetLocales: ['ar', 'ar'] },
      { targetLocales: ['de'] },
      { currencyHint: 'EUR' },
      { model: 'other' },
    ]) {
      expect(createImportSchema.safeParse({ assetIds: ids(1), options }).success).toBe(false);
    }
  });
});

it('counts every status but the three final ones as open', () => {
  const closed = IMPORT_STATUSES.filter(
    (status) => !(OPEN_IMPORT_STATUSES as readonly string[]).includes(status),
  );
  expect(closed).toEqual(['applied', 'failed', 'cancelled']);
});

it('defines the jobs that read a page and that clean up', () => {
  const job = { organizationId: uuidv7(), importId: uuidv7(), pageId: uuidv7() };
  expect(parseQueuePayload('import.extract', job)).toEqual(job);
  expect(() => parseQueuePayload('import.extract', { ...job, text: 'menu' })).toThrow();
  expect(parseQueuePayload('db.maintenance', {})).toEqual({});
});
