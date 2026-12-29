import { z } from 'zod';

import { nullableText } from '../dto/view.js';
import { ALLERGEN_CODES, CURRENCIES, DIET_TAGS, ITEM_TAGS, SUGGESTED_STATUSES } from '../enums.js';
import { LOCALES } from '../i18n.js';

/**
 * What was read from one page of a paper menu (P6-T02.b, ADR-077), as `import_job_pages.result`
 * keeps it until the import's files are deleted. It is a proposal and nothing else: no reader of it
 * may treat a price, a diet or an allergen here as confirmed.
 */

/**
 * Why a person must look at a dish before accepting it. A closed list: the console has words for
 * each (`imports.flags.dish`), and code decides them; the model can only add `unsure`.
 */
export const IMPORT_DISH_FLAGS = [
  /** No price is printed, or it was not seen. */
  'price_missing',
  /** What is printed cannot be read as a price for sure. */
  'price_unclear',
  'price_zero',
  /** A thousand dollars or more. */
  'price_too_high',
  /** Under a thousand pounds. */
  'price_too_low',
  /** Far from the other prices of its category. */
  'price_unusual',
  /** More than one price, and nothing says what each is for. */
  'several_prices',
  /** Prices in both currencies. */
  'mixed_currency',
  /** The second reader read another price. */
  'readers_disagree',
  /** The second reader did not see this dish. */
  'seen_once',
  /** The second reader could not be asked. */
  'not_double_checked',
  'handwritten',
  /** The page is blurred, dark or cut off. */
  'hard_to_read',
  /** The model itself was not sure; `unsure` says of what. */
  'unsure',
  /** An option costs more than the dish. */
  'option_price_high',
  'option_price_unclear',
  /** The menu claims something is safe or free of an allergen. */
  'allergen_claim',
  /** A printed diet label, such as "vegan". */
  'diet_label',
  /** The text was longer than a menu can hold. */
  'text_cut',
  /** Another dish of its category has this name, with another price or description (ADR-078). */
  'same_name',
] as const;
export type ImportDishFlag = (typeof IMPORT_DISH_FLAGS)[number];

export const IMPORT_PAGE_FLAGS = [
  'no_dishes',
  'handwritten',
  'hard_to_read',
  /** Prices without a currency anywhere on the page. */
  'currency_unknown',
  'mixed_currency',
  /** Most prices in pounds are under a thousand: they may be printed in thousands. */
  'maybe_thousands',
  /** The second reader saw dishes that are not here; `missed` has them. */
  'dish_missed',
  'not_double_checked',
] as const;
export type ImportPageFlag = (typeof IMPORT_PAGE_FLAGS)[number];

/** What the model can say it is unsure of. */
export const IMPORT_UNSURE_FIELDS = ['name', 'price', 'description', 'options'] as const;

/** A photo's legibility as the model saw it. */
export const IMPORT_LEGIBILITY = ['clear', 'partly', 'poor'] as const;

/** Text in the languages it is printed in. */
export const importTextsSchema = z.partialRecord(z.enum(LOCALES), z.string());

export const importedPriceSchema = z.object({
  label: nullableText('The size or portion, as printed'),
  /** As printed; kept so that a person can compare. */
  text: z.string(),
  /** From `parseMenuPrice`. */
  amount: nullableText('The number in plain digits; null when the text is unclear'),
  /** From the menu, never guessed: null when no currency is printed. */
  currency: z.enum(CURRENCIES).nullable(),
  /** In minor units of `currency`; null while either is unknown. */
  minor: z.int().nonnegative().nullable(),
});
export type ImportedPrice = z.infer<typeof importedPriceSchema>;

export const importedDishSchema = z.object({
  names: importTextsSchema,
  descriptions: importTextsSchema,
  prices: z.array(importedPriceSchema),
  options: z.array(z.object({ name: z.string(), price: importedPriceSchema.nullable() })),
  /** Only the ones printed. */
  ingredients: z.array(z.string()),
  /** Printed labels, with the words that say so. */
  diets: z.array(z.object({ tag: z.enum(DIET_TAGS), words: z.string() })),
  tags: z.array(z.enum(ITEM_TAGS)),
  spicy: z.boolean(),
  /** Printed mentions ("contains nuts"): suggestions, never a status (ALLERGEN_SAFETY §3). */
  allergens: z.array(
    z.object({
      allergen: z.enum(ALLERGEN_CODES),
      status: z.enum(SUGGESTED_STATUSES),
      words: z.string(),
    }),
  ),
  /** Printed claims such as "nut-free", taken out of the description. */
  claims: z.array(z.string()),
  flags: z.array(z.enum(IMPORT_DISH_FLAGS)),
  unsure: z.array(z.enum(IMPORT_UNSURE_FIELDS)),
  /** The prices the second reader read, when they differ. */
  secondReading: z.array(z.string()).nullable(),
});
export type ImportedDish = z.infer<typeof importedDishSchema>;

export const importedPageSchema = z.object({
  /** Goes up when the shape changes, so that an older result is recognised. */
  format: z.literal(1),
  handwritten: z.boolean(),
  legibility: z.enum(IMPORT_LEGIBILITY),
  /** Printed for the whole page, e.g. "all prices in USD". */
  currency: z.enum(CURRENCIES).nullable(),
  /** Printed lines about prices ("in thousands of pounds", "VAT not included"). */
  priceNotes: z.array(z.string()),
  categories: z.array(z.object({ names: importTextsSchema, dishes: z.array(importedDishSchema) })),
  /** Dishes only the second reader saw. */
  missed: z.array(z.object({ name: z.string(), price: z.string() })),
  /** Lines the model saw and could not place. */
  unreadLines: z.array(z.string()),
  flags: z.array(z.enum(IMPORT_PAGE_FLAGS)),
});
export type ImportedPage = z.infer<typeof importedPageSchema>;
