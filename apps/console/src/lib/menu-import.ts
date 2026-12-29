import { type components } from '@radd/api-client';

import { type Failure } from './auth-errors';

/** An import that was started, as the import page shows it (P6-T03.a, ADR-077). Pure. */

export type CurrentImport = components['schemas']['CurrentImportDto'];
export type MenuImport = components['schemas']['ImportDto'];
/** What an applied import added to the menu (P6-T03.c). */
export type ImportedDishes = components['schemas']['ImportedDishesDto'];
export type ImportPage = MenuImport['pages'][number];

/** Events of the `/staff` channel about an import. */
const IMPORT_EVENTS: ReadonlySet<string> = new Set([
  'import.progress',
  'import.failed',
  'import.ready',
]);

/** Whether an event says that this import moved on. */
export function isAboutImport(type: string, payload: unknown, importId: string): boolean {
  return (
    IMPORT_EVENTS.has(type) &&
    payload !== null &&
    typeof payload === 'object' &&
    (payload as Record<string, unknown>).importId === importId
  );
}

/** What the page shows: the pages to put together, or the import that has them. */
export type ImportScreen = 'compose' | 'working' | 'read';

export function importScreen(current: MenuImport | null): ImportScreen {
  switch (current?.status) {
    case 'queued':
    case 'processing':
    case 'applying':
      return 'working';
    case 'needs_review':
      return 'read';
    default:
      return 'compose';
  }
}

/** What is going on, as a message key under `imports.stage`. */
export function importStage({ status, stage }: Pick<MenuImport, 'status' | 'stage'>) {
  if (status === 'queued') return 'queued' as const;
  if (status === 'applying') return 'applying' as const;
  return stage ?? ('reading' as const);
}

/** What to do when an import could not be started, cancelled or have a page read again. */
export type ImportRefusal =
  /** A message key under `imports.refused`. */
  | { say: 'aiOff' | 'dailyLimit' | 'tooMany' | 'uploadAgain' }
  /** The import is not what the page shows: read it again. */
  | { reread: 'inProgress' | 'changed' }
  | null;

export function importRefusal(failure: Failure): ImportRefusal {
  if (failure.kind !== 'code') return null;
  switch (failure.code) {
    case 'AI_DISABLED':
      return { say: 'aiOff' };
    case 'IMPORT_DAILY_LIMIT':
      return { say: 'dailyLimit' };
    case 'IMPORT_TOO_MANY_PAGES':
      return { say: 'tooMany' };
    // A file is in another import, was deleted or is not ready: only new uploads help.
    case 'ASSET_NOT_READY':
      return { say: 'uploadAgain' };
    case 'VALIDATION_FAILED':
      return failure.fields?.some((field) => field.startsWith('assetIds'))
        ? { say: 'uploadAgain' }
        : null;
    case 'IMPORT_IN_PROGRESS':
      return { reread: 'inProgress' };
    case 'IMPORT_NOT_READY':
    case 'IMPORT_ENDED':
      return { reread: 'changed' };
    default:
      return null;
  }
}
