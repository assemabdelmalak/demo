import { type LocalizedText } from '../localized-text.js';
import { allergensPublishedConfirmed, type MenuSnapshotContent } from './snapshot.js';

/** `menu_versions.stats` (DATA_MODEL §5) and the publish dialog's warnings (AS §3.9). */
export interface SnapshotStats {
  /** Published dishes. */
  items: number;
  /** Published categories. */
  categories: number;
  /** Published dishes whose diners will read "Not confirmed — ask staff" (AS §3.9). */
  unconfirmedAllergenItems: number;
  /** Published dishes and categories with no name in one of the menu's languages. */
  missingTranslations: number;
}

function missesALanguage(value: LocalizedText, locales: readonly string[]): boolean {
  return locales.some((locale) => {
    const entry = value[locale as keyof LocalizedText];
    return typeof entry !== 'string' || entry.trim() === '';
  });
}

export function snapshotStats(snapshot: MenuSnapshotContent): SnapshotStats {
  const locales = snapshot.restaurant.locales;
  const items = Object.values(snapshot.items);
  return {
    items: items.length,
    categories: snapshot.categories.length,
    unconfirmedAllergenItems: items.filter((item) => !allergensPublishedConfirmed(item)).length,
    missingTranslations:
      items.filter((item) => missesALanguage(item.name, locales)).length +
      snapshot.categories.filter((category) => missesALanguage(category.name, locales)).length,
  };
}
