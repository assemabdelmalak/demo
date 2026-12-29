import { describe, expect, it } from 'vitest';

import {
  IMPORT_STAGES,
  IMPORT_STATUSES,
  OPEN_IMPORT_STATUSES,
  REALTIME_EVENT_PAYLOADS,
} from '@radd/shared';

import { type Failure } from './auth-errors';
import {
  importRefusal,
  importScreen,
  importStage,
  isAboutImport,
  type MenuImport,
} from './menu-import';

const ID = '0199f2a4-5b6c-7d8e-9f01-23456789abcd';
const code = (name: string, fields?: string[]): Failure => ({
  kind: 'code',
  code: name,
  status: 409,
  ...(fields ? { fields } : {}),
});

describe('what the import page shows', () => {
  it('shows an open import, and the pages to put together otherwise', () => {
    expect(importScreen(null)).toBe('compose');
    for (const status of IMPORT_STATUSES) {
      const open = (OPEN_IMPORT_STATUSES as readonly string[]).includes(status);
      expect(importScreen({ status } as MenuImport) !== 'compose', status).toBe(open);
    }
    expect(importScreen({ status: 'needs_review' } as MenuImport)).toBe('read');
  });

  it('has words for everything an import can be busy with', () => {
    expect(importStage({ status: 'queued', stage: null })).toBe('queued');
    expect(importStage({ status: 'applying', stage: null })).toBe('applying');
    expect(importStage({ status: 'processing', stage: null })).toBe('reading');
    for (const stage of IMPORT_STAGES) {
      expect(importStage({ status: 'processing', stage })).toBe(stage);
    }
  });

  it('listens to every event about this import and to no other', () => {
    for (const type of Object.keys(REALTIME_EVENT_PAYLOADS)) {
      expect(isAboutImport(type, { importId: ID }, ID), type).toBe(type.startsWith('import.'));
    }
    expect(isAboutImport('import.ready', { importId: 'another' }, ID)).toBe(false);
    expect(isAboutImport('import.ready', null, ID)).toBe(false);
  });

  it('says what to do about a refusal', () => {
    expect(importRefusal(code('AI_DISABLED'))).toEqual({ say: 'aiOff' });
    expect(importRefusal(code('IMPORT_DAILY_LIMIT'))).toEqual({ say: 'dailyLimit' });
    expect(importRefusal(code('IMPORT_TOO_MANY_PAGES'))).toEqual({ say: 'tooMany' });
    expect(importRefusal(code('ASSET_NOT_READY'))).toEqual({ say: 'uploadAgain' });
    expect(importRefusal(code('VALIDATION_FAILED', ['assetIds.2']))).toEqual({
      say: 'uploadAgain',
    });
    expect(importRefusal(code('VALIDATION_FAILED', ['options']))).toBeNull();
    expect(importRefusal(code('IMPORT_IN_PROGRESS'))).toEqual({ reread: 'inProgress' });
    expect(importRefusal(code('IMPORT_ENDED'))).toEqual({ reread: 'changed' });
    expect(importRefusal(code('IMPORT_NOT_READY'))).toEqual({ reread: 'changed' });
    expect(importRefusal(code('FORBIDDEN'))).toBeNull();
    expect(importRefusal({ kind: 'network' })).toBeNull();
  });
});
