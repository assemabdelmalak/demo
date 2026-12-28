import { z } from 'zod';

import {
  CURRENCIES,
  IMPORT_FAILURES,
  IMPORT_PAGE_FAILURES,
  IMPORT_PAGE_STATUSES,
  IMPORT_STAGES,
  IMPORT_STATUSES,
  type ImportStatus,
  LOCALE_VALUES,
} from '../enums.js';
import { nullableInt, nullableText } from './view.js';

/**
 * Importing a paper menu (P6-T02, ADR-076), owners and managers (`import.run`): the pages are
 * uploaded first (`POST /v1/assets/presign`, kind `menu_page`, or `spreadsheet` for a CSV file),
 * then one import reads them.
 */

/** Pages of one import: photos, pages of a PDF, and parts of a CSV file together. */
export const IMPORT_MAX_PAGES = 30;
/** Pages an organisation may import in any 24 hours, cancelled imports included. */
export const IMPORT_DAILY_PAGES = 60;
/** Days the pages and the draft are kept after the import was applied, cancelled or last touched. */
export const IMPORT_KEEP_DAYS = 30;
/** Days an uploaded menu file is kept when no import ever used it. */
export const UNUSED_MENU_FILE_DAYS = 7;
/** How long a link to a page's picture works. */
export const IMPORT_PAGE_LINK_TTL_SECONDS = 600;

/** Statuses of an import that is not over: a restaurant has one of these at a time. */
export const OPEN_IMPORT_STATUSES = [
  'queued',
  'processing',
  'needs_review',
  'applying',
] as const satisfies readonly ImportStatus[];

/** Statuses an import can be cancelled in. While it is being applied it is too late. */
export const CANCELLABLE_IMPORT_STATUSES = [
  'queued',
  'processing',
  'needs_review',
] as const satisfies readonly ImportStatus[];

const localesSchema = z
  .array(z.enum(LOCALE_VALUES))
  .min(1)
  .refine((locales) => new Set(locales).size === locales.length, 'Name each language once');

export const importOptionsSchema = z.strictObject({
  /** Languages printed on the menu, when the owner knows them. */
  sourceLocales: localesSchema.optional(),
  /** Languages the imported dishes should have. */
  targetLocales: localesSchema.default(['ar', 'en']),
  currencyHint: z.enum(CURRENCIES).optional(),
});
export type ImportOptions = z.infer<typeof importOptionsSchema>;

/** `POST /v1/restaurants/{rid}/imports`. The files in the order of the menu's pages. */
export const createImportSchema = z.strictObject({
  assetIds: z
    .array(z.uuid())
    .min(1)
    .max(IMPORT_MAX_PAGES)
    .refine((ids) => new Set(ids).size === ids.length, 'Name each file once'),
  options: importOptionsSchema.default({ targetLocales: ['ar', 'en'] }),
});
export type CreateImportInput = z.infer<typeof createImportSchema>;

export const importProgressSchema = z.object({
  pagesTotal: z.int(),
  /** Pages read or given up on. */
  pagesDone: z.int(),
});

/** What an import is busy with; null before it starts and once it is over. */
const stageSchema = z.enum(IMPORT_STAGES).nullable();

export const importPageSchema = z.object({
  id: z.uuid(),
  /** Place in the import, from 1. */
  number: z.int(),
  status: z.enum(IMPORT_PAGE_STATUSES),
  /** `photo` has a picture to show (`…/pages/{pageId}/link`); `table` is a part of a CSV file. */
  source: z.enum(['photo', 'table']),
  /** Why it was given up; null unless `status` is `failed`. */
  failure: z.enum(IMPORT_PAGE_FAILURES).nullable(),
  filename: nullableText('The name of the uploaded file, until the files are deleted'),
  width: nullableInt('Width of the picture in pixels'),
  height: nullableInt('Height of the picture in pixels'),
});
export type ImportPageView = z.infer<typeof importPageSchema>;

/** `GET /v1/restaurants/{rid}/imports/{id}`. */
export const importSchema = z.object({
  id: z.uuid(),
  status: z.enum(IMPORT_STATUSES),
  options: importOptionsSchema,
  progress: importProgressSchema,
  stage: stageSchema,
  /** Why the import ended; null unless `status` is `failed`. */
  failure: z.enum(IMPORT_FAILURES).nullable(),
  pages: z.array(importPageSchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** When the pictures and the draft are deleted, unless the import is touched before. */
  deleteFilesAt: z.iso.datetime(),
  /** Whether they are gone already. */
  filesDeleted: z.boolean(),
});
export type ImportView = z.infer<typeof importSchema>;

export const importParamsSchema = z.strictObject({ rid: z.uuid(), id: z.uuid() });
export const importPageParamsSchema = z.strictObject({
  rid: z.uuid(),
  id: z.uuid(),
  pageId: z.uuid(),
});

/** `GET …/imports/{id}/pages/{pageId}/link`: whoever has the link sees the page until it expires. */
export const importPageLinkSchema = z.object({ url: z.url(), expiresAt: z.iso.datetime() });
export type ImportPageLink = z.infer<typeof importPageLinkSchema>;
