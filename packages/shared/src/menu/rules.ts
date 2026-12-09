import { type Currency, type ItemTag } from '../enums.js';
import { type Locale, LOCALES } from '../i18n.js';
import { type LocalizedText } from '../localized-text.js';
import { MAX_PRICE_MINOR } from '../money/money.js';

/**
 * Menu editing rules (ADR-038): pure functions the API enforces and the console uses for instant
 * feedback.
 */

export interface MenuRuleIssue {
  path: string[];
  /** A stable reason the console can translate; absent for the name rule. */
  code?: string;
  message: string;
}

/**
 * A name must exist in the restaurant's default language, the one diners fall back to when
 * their own language is missing.
 */
export function defaultLanguageNameIssues(
  name: LocalizedText,
  defaultLocale: Locale,
  field = 'name',
): MenuRuleIssue[] {
  return name[defaultLocale]?.trim()
    ? []
    : [{ path: [field, defaultLocale], message: "Required in the restaurant's default language" }];
}

// ── Dishes (P2-T04) ─────────────────────────────────────────────────────────────────────────

/** Sizes and portions a dish may have; a diner must pick one of them. */
export const MAX_VARIANTS = 20;

/**
 * Why a dish's price or sizes are refused. The console shows `validation.<field>.<code>`; the
 * API sends the message.
 */
export type DishRuleCode =
  /** Not free, and no price above 0. */
  | 'price_required'
  /** Tagged free, yet priced. */
  | 'free_priced'
  /** Above `MAX_PRICE_MINOR` for the restaurant's currency. */
  | 'too_large'
  /** Not exactly one size is the default. */
  | 'default_count'
  /** Two sizes share a name in one language. */
  | 'duplicate_name';

export interface DishRuleIssue extends MenuRuleIssue {
  code: DishRuleCode;
}

export interface DishVariantInput {
  name: LocalizedText;
  priceMinor: number;
  isDefault: boolean;
}

export interface DishPriceInput {
  basePriceMinor: number;
  itemTags: readonly ItemTag[];
  /** Empty when the dish has one price. With sizes, the base price is not shown or charged. */
  variants: readonly DishVariantInput[];
}

/**
 * Every price a diner can be charged must be above 0, unless the dish is tagged `free` (tap
 * water, bread), when every price must be exactly 0: a "Free" badge on a charged dish would
 * mislead diners (ADR-038). With sizes, each size's price is checked and the base price is not.
 */
export function dishPriceIssues(dish: DishPriceInput, currency: Currency): DishRuleIssue[] {
  const free = dish.itemTags.includes('free');
  const check = (minor: number, path: string[]): DishRuleIssue[] => {
    if (minor > MAX_PRICE_MINOR[currency]) {
      return [{ path, code: 'too_large', message: 'This price is too large' }];
    }
    if (free && minor !== 0) {
      return [{ path, code: 'free_priced', message: 'A dish tagged free has a price of 0' }];
    }
    if (!free && minor <= 0) {
      return [
        { path, code: 'price_required', message: 'Enter a price above 0, or tag the dish free' },
      ];
    }
    return [];
  };
  if (dish.variants.length === 0) return check(dish.basePriceMinor, ['basePriceMinor']);
  return dish.variants.flatMap((variant, index) =>
    check(variant.priceMinor, ['variants', String(index), 'priceMinor']),
  );
}

/**
 * A list of named things (sizes, options, ingredients) under `field`: each needs a name in the
 * restaurant's default language and a different name from the others in every language, case
 * and surrounding spaces ignored.
 */
function namedListIssues(
  list: readonly { name: LocalizedText }[],
  field: string,
  defaultLocale: Locale,
  duplicateMessage: string,
): MenuRuleIssue[] {
  const issues: MenuRuleIssue[] = list.flatMap((entry, index) =>
    defaultLanguageNameIssues(entry.name, defaultLocale).map((issue) => ({
      ...issue,
      path: [field, String(index), ...issue.path],
    })),
  );
  for (const locale of LOCALES) {
    const seen = new Set<string>();
    list.forEach((entry, index) => {
      const name = entry.name[locale]?.trim().toLocaleLowerCase(locale);
      if (!name) return;
      if (seen.has(name)) {
        issues.push({
          path: [field, String(index), 'name', locale],
          code: 'duplicate_name',
          message: duplicateMessage,
        });
      }
      seen.add(name);
    });
  }
  return issues;
}

/**
 * Sizes need a name in the restaurant's default language, a different name from each other in
 * every language, and exactly one default (the one preselected for a diner).
 */
export function dishVariantIssues(
  variants: readonly DishVariantInput[],
  defaultLocale: Locale,
): MenuRuleIssue[] {
  if (variants.length === 0) return [];
  const issues = namedListIssues(
    variants,
    'variants',
    defaultLocale,
    'Each size needs a different name',
  );
  if (variants.filter((variant) => variant.isDefault).length !== 1) {
    issues.push({
      path: ['variants'],
      code: 'default_count',
      message: 'Choose exactly one default size',
    });
  }
  return issues;
}
