import { z } from 'zod';

import {
  CURRENCIES,
  DIET_TAGS,
  IMPORT_DISH_DECISIONS,
  IMPORT_FAILURES,
  IMPORT_PAGE_FAILURES,
  IMPORT_PAGE_STATUSES,
  IMPORT_STAGES,
  IMPORT_STATUSES,
  type ImportStatus,
  ITEM_TAGS,
  AI_RUN_FAILURES,
} from '../enums.js';
import { type Locale, LOCALES } from '../i18n.js';
import { importDraftCategorySchema } from '../imports/draft.js';
import { IMPORT_PAGE_FLAGS } from '../imports/page.js';
import { localeListSchema, localizedTextSchema } from '../localized-text.js';
import { MAX_INGREDIENTS, MAX_MODIFIER_OPTIONS, MAX_VARIANTS } from '../menu/rules.js';
import {
  CATEGORY_NAME_MAX,
  INGREDIENT_NAME_MAX,
  ITEM_DESCRIPTION_MAX,
  ITEM_NAME_MAX,
  MODIFIER_OPTION_NAME_MAX,
  priceMinorSchema,
  tagSet,
  VARIANT_NAME_MAX,
} from './menu.js';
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

export const importOptionsSchema = z.strictObject({
  /** Languages printed on the menu, when the owner knows them. */
  sourceLocales: localeListSchema.optional(),
  /** Languages the imported dishes should have. */
  targetLocales: localeListSchema.default(['ar', 'en']),
  currencyHint: z.enum(CURRENCIES).optional(),
});
export type ImportOptions = z.infer<typeof importOptionsSchema>;

/**
 * The languages a draft is completed in: those asked for and the restaurant's first one, without which
 * no dish can be accepted.
 */
export function importLocales({ targetLocales }: ImportOptions, defaultLocale: Locale): Locale[] {
  return LOCALES.filter((locale) => locale === defaultLocale || targetLocales.includes(locale));
}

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

/** What an applied import added to the menu, as it is now; dishes deleted since are not counted. */
export const importedDishesSchema = z.object({
  importId: z.uuid(),
  dishes: z.int(),
  /** Still hidden, as every one is at first: diners cannot see them, published or not. */
  hidden: z.int(),
  /** Whose allergens the owner has not confirmed. */
  unconfirmed: z.int(),
});
export type ImportedDishes = z.infer<typeof importedDishesSchema>;

/** `GET …/imports/current`: what the import page opens with. */
export const currentImportSchema = z.object({
  /** False while AI is switched off, for everyone or for this organisation. */
  aiOn: z.boolean(),
  /** Pages the organisation can still have read before the day's limit. */
  pagesLeft: z.int(),
  /** The newest import, unless it was applied or cancelled or its files are deleted. */
  import: importSchema.nullable(),
  /** What the newest import added, when it was applied; null once its files are deleted. */
  applied: importedDishesSchema.nullable(),
});
export type CurrentImport = z.infer<typeof currentImportSchema>;

export const importParamsSchema = z.strictObject({ rid: z.uuid(), id: z.uuid() });
export const importPageParamsSchema = z.strictObject({
  rid: z.uuid(),
  id: z.uuid(),
  pageId: z.uuid(),
});

/** `GET …/imports/{id}/pages/{pageId}/link`: whoever has the link sees the page until it expires. */
export const importPageLinkSchema = z.object({ url: z.url(), expiresAt: z.iso.datetime() });
export type ImportPageLink = z.infer<typeof importPageLinkSchema>;

// ── The draft (P6-T02.c, ADR-078) ───────────────────────────────────────────────────────────

const question = { prices: z.int().meta({ description: 'How many prices it is about' }) };
const yesOrNo = z.boolean().meta({ description: 'Null until it is answered' }).nullable();
const currencySchema = z.enum(CURRENCIES);

/** What to ask once for the whole menu; each null when there is nothing to ask. */
const questionsSchema = z.object({
  /** Prices without a currency anywhere near them. */
  currency: z
    .object({
      ...question,
      answer: currencySchema.meta({ description: 'Null until it is answered' }).nullable(),
    })
    .nullable(),
  /** Whether low prices in pounds leave three zeros out. */
  thousands: z.object({ ...question, answer: yesOrNo }).nullable(),
  /** Whether to convert the prices in the other currency, and at which rate (pounds per $1). */
  convert: z
    .object({ ...question, from: currencySchema, answer: yesOrNo, lbpPerUsd: z.int() })
    .nullable(),
});

/** A page as the draft was made from it. */
const draftPageSchema = z.object({
  id: z.uuid(),
  number: z.int(),
  flags: z.array(z.enum(IMPORT_PAGE_FLAGS)),
  /** Printed lines about prices. */
  priceNotes: z.array(z.string()),
  /** Dishes only the second reader saw, and that are not in the draft. */
  missed: z.array(z.object({ name: z.string(), price: z.string() })),
  /** Lines that could not be placed. */
  unreadLines: z.array(z.string()),
});

/** `GET …/imports/{id}/draft`, and the answer to every change of it. */
export const importDraftViewSchema = z.object({
  importId: z.uuid(),
  status: z.enum(IMPORT_STATUSES),
  /** Name it with the next change. */
  version: z.int(),
  /** What every `minor` is in: the restaurant's currency. */
  currency: currencySchema,
  questions: questionsSchema,
  summary: z.object({
    dishes: z.int(),
    accepted: z.int(),
    leftOut: z.int(),
    pending: z.int(),
    /** Pending ones a person must look at one by one. */
    flagged: z.int(),
  }),
  translation: z.object({
    /** Texts that still miss one of the import's languages, dishes left out not counted. */
    missing: z.int(),
    /** Why the last translation stopped early or left something out. */
    failure: z.enum(AI_RUN_FAILURES).nullable(),
  }),
  suggestions: z.object({
    /** Dishes AI has not suggested allergens for, those left out not counted (ADR-080). */
    missing: z.int(),
    /** Why it left dishes out the last time. */
    failure: z.enum(AI_RUN_FAILURES).nullable(),
  }),
  pages: z.array(draftPageSchema),
  /** In the menu's order. */
  categories: z.array(importDraftCategorySchema),
});
export type ImportDraftView = z.infer<typeof importDraftViewSchema>;

const typedPricesSchema = z
  .array(
    z.strictObject({
      label: localizedTextSchema(VARIANT_NAME_MAX).nullable(),
      minor: priceMinorSchema,
    }),
  )
  .max(MAX_VARIANTS);

/** Any of the fields; each replaces the whole field. */
export const importDraftDishChangesSchema = z
  .strictObject({
    categoryId: z.uuid(),
    name: localizedTextSchema(ITEM_NAME_MAX),
    description: localizedTextSchema(ITEM_DESCRIPTION_MAX).nullable(),
    prices: typedPricesSchema,
    options: z
      .array(
        z.strictObject({
          name: localizedTextSchema(MODIFIER_OPTION_NAME_MAX),
          minor: priceMinorSchema,
        }),
      )
      .max(MAX_MODIFIER_OPTIONS),
    ingredients: z.array(localizedTextSchema(INGREDIENT_NAME_MAX)).max(MAX_INGREDIENTS),
    dietTags: tagSet(DIET_TAGS),
    tags: tagSet(ITEM_TAGS),
    spicy: z.boolean(),
  })
  .partial()
  .refine((set) => Object.keys(set).length > 0, { error: 'Change at least one field' });
export type ImportDraftDishChanges = z.infer<typeof importDraftDishChangesSchema>;

export const importDraftChangeSchema = z.discriminatedUnion('kind', [
  /** Changes a dish, decides about it, or both. Accepting a flagged one needs `checked`. */
  z
    .strictObject({
      kind: z.literal('dish'),
      dishId: z.uuid(),
      set: importDraftDishChangesSchema.optional(),
      decision: z.enum(IMPORT_DISH_DECISIONS).optional(),
      checked: z.boolean().optional(),
    })
    .refine(({ set, decision }) => set !== undefined || decision !== undefined, {
      error: 'Change something or decide',
    }),
  /** Accepts the dishes of a page that wait, have no flag and lack nothing. */
  z.strictObject({ kind: z.literal('accept_page'), pageId: z.uuid() }),
  z.strictObject({
    kind: z.literal('category'),
    categoryId: z.uuid(),
    name: localizedTextSchema(CATEGORY_NAME_MAX),
  }),
  /** Answers questions about the whole menu; null takes an answer back. */
  z.strictObject({
    kind: z.literal('answers'),
    currency: currencySchema.nullable().optional(),
    thousands: yesOrNo.optional(),
    convert: yesOrNo.optional(),
  }),
  /** A dish the reading missed. */
  z.strictObject({
    kind: z.literal('add_dish'),
    pageId: z.uuid(),
    categoryId: z.uuid(),
    name: localizedTextSchema(ITEM_NAME_MAX),
    prices: typedPricesSchema,
  }),
]);
export type ImportDraftChange = z.infer<typeof importDraftChangeSchema>;

/** `POST …/imports/{id}/draft/translate`: names the version the owner saw. */
export const translateImportDraftSchema = z.strictObject({ version: z.int().min(1) });
export type TranslateImportDraftInput = z.infer<typeof translateImportDraftSchema>;

/**
 * `POST …/imports/{id}/apply`: names the version the owner saw, and how many dishes were accepted in it.
 * The restaurant's currency or menu can change what is accepted without a new version.
 */
export const applyImportSchema = z.strictObject({
  version: z.int().min(1),
  dishes: z.int().min(1),
});
export type ApplyImportInput = z.infer<typeof applyImportSchema>;

/** `PATCH …/imports/{id}/draft`: one change, made to the version the owner saw. */
export const editImportDraftSchema = z.strictObject({
  version: z.int().min(1),
  change: importDraftChangeSchema,
});
export type EditImportDraftInput = z.infer<typeof editImportDraftSchema>;
