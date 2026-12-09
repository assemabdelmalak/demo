import { type Locale } from '../i18n.js';
import { type LocalizedText } from '../localized-text.js';

/**
 * Menu editing rules (ADR-038): pure functions the API enforces and the console uses for instant
 * feedback. P2-T04 adds the dish rules here.
 */

export interface MenuRuleIssue {
  path: string[];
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
