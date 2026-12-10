import { ALLERGEN_CODES, type AllergenCode, type AllergenStatus } from './enums.js';
import { type Locale } from './i18n.js';
import { type LocalizedText } from './localized-text.js';

/**
 * The 14 allergens' display names, exactly as ALLERGEN_SAFETY §1 gives them. The console and the
 * diner show these; an LLM never writes them (CLAUDE §3.1). Icons arrive with P2-T07.b.
 */
export const ALLERGEN_NAMES: Readonly<Record<AllergenCode, Readonly<Record<Locale, string>>>> = {
  gluten: {
    en: 'Cereals containing gluten',
    ar: 'الحبوب التي تحتوي على الغلوتين',
    fr: 'Céréales contenant du gluten',
  },
  crustaceans: { en: 'Crustaceans', ar: 'القشريات', fr: 'Crustacés' },
  eggs: { en: 'Eggs', ar: 'البيض', fr: 'Œufs' },
  fish: { en: 'Fish', ar: 'السمك', fr: 'Poissons' },
  peanuts: { en: 'Peanuts', ar: 'الفول السوداني (فستق العبيد)', fr: 'Arachides' },
  soybeans: { en: 'Soy', ar: 'الصويا', fr: 'Soja' },
  milk: { en: 'Milk', ar: 'الحليب ومشتقاته', fr: 'Lait' },
  tree_nuts: { en: 'Tree nuts', ar: 'المكسّرات', fr: 'Fruits à coque' },
  celery: { en: 'Celery', ar: 'الكرفس', fr: 'Céleri' },
  mustard: { en: 'Mustard', ar: 'الخردل', fr: 'Moutarde' },
  sesame: { en: 'Sesame', ar: 'السمسم', fr: 'Sésame' },
  sulphites: { en: 'Sulphites', ar: 'الكبريتيت', fr: 'Sulfites' },
  lupin: { en: 'Lupin', ar: 'الترمس', fr: 'Lupin' },
  molluscs: { en: 'Molluscs', ar: 'الرخويات', fr: 'Mollusques' },
};

export function allergenName(code: AllergenCode, locale: Locale): string {
  return ALLERGEN_NAMES[code][locale];
}

/**
 * Everything an allergen confirmation vouches for (ADR-039, ALLERGEN_SAFETY §3.5): what the
 * dish is said to be made of, and the 14 answers. Names, price, photo, position and
 * availability are deliberately not here (AS §3.6). Leave deleted rows out.
 */
export interface AllergenBasisInput {
  description: LocalizedText | null;
  /** In the dish's ingredient order. */
  ingredients: readonly { name: LocalizedText; isKey: boolean; isRemovable: boolean }[];
  /** The attached modifier groups, in any order, each with its live options in any order. */
  modifierGroups: readonly {
    id: string;
    options: readonly { id: string; addsAllergens: readonly AllergenCode[] }[];
  }[];
  /** The dish's allergen rows, in any order. */
  allergens: readonly {
    allergen: AllergenCode;
    status: AllergenStatus;
    notes: LocalizedText | null;
  }[];
}

/** Bump when the canonical form changes; every stored confirmation is then re-asked for. */
const BASIS_FORMAT = 1;

const byCodePoint = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * JSON with object keys in code-point order, so equal content gives equal text whatever order
 * the keys were written or read back from Postgres in. Arrays keep their order.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => byCodePoint(a, b)))
      : inner,
  );
}

/** Text with no language left empty, so `{ en: 'x' }` and `{ en: 'x', ar: undefined }` agree. */
function text(value: LocalizedText | null): LocalizedText | null {
  if (!value) return null;
  // Read back from JSON, a language can be present with no text; the type does not say so.
  const entries = Object.entries(value as Record<string, string | undefined>).filter(
    ([, entry]) => entry !== undefined && entry !== '',
  );
  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

/**
 * The canonical form `allergenBasisHash` fingerprints: groups, options and allergens sorted, an
 * option's allergens sorted, ingredients in their order. Two bases that mean the same thing give
 * the same text; any change to what a confirmation vouches for gives a different one.
 */
export function allergenBasisCanonical(basis: AllergenBasisInput): string {
  const order = new Map(ALLERGEN_CODES.map((code, index) => [code, index]));
  return canonicalJson({
    format: BASIS_FORMAT,
    description: text(basis.description),
    ingredients: basis.ingredients.map((ingredient) => ({
      name: text(ingredient.name),
      isKey: ingredient.isKey,
      isRemovable: ingredient.isRemovable,
    })),
    modifierGroups: [...basis.modifierGroups]
      .sort((a, b) => byCodePoint(a.id, b.id))
      .map((group) => ({
        id: group.id,
        options: [...group.options]
          .sort((a, b) => byCodePoint(a.id, b.id))
          .map((option) => ({
            id: option.id,
            addsAllergens: [...new Set(option.addsAllergens)].sort(
              (a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0),
            ),
          })),
      })),
    allergens: [...basis.allergens]
      .sort((a, b) => (order.get(a.allergen) ?? 0) - (order.get(b.allergen) ?? 0))
      .map((row) => ({ allergen: row.allergen, status: row.status, notes: text(row.notes) })),
  });
}

/** What a dish's allergen rows tell about its confirmation, read from the database. */
export interface AllergenRowState {
  allergen: AllergenCode;
  /** When the owner explicitly chose the status; null while it has never been chosen. */
  statusSetAt: Date | string | null;
  confirmedAt: Date | string | null;
}

/** Each of the 14 allergens exactly once among `rows`. */
function coversAllAllergens(rows: readonly AllergenRowState[]): boolean {
  const codes = new Set(rows.map((row) => row.allergen));
  return rows.length === ALLERGEN_CODES.length && ALLERGEN_CODES.every((code) => codes.has(code));
}

/**
 * Whether all 14 statuses were chosen explicitly, an explicit `unknown` included: the condition
 * for confirming a dish (ALLERGEN_SAFETY §3.3, ADR-039).
 */
export function allAllergensSet(rows: readonly AllergenRowState[]): boolean {
  return coversAllAllergens(rows) && rows.every((row) => row.statusSetAt !== null);
}

/**
 * Whether a dish's allergen confirmation still stands (ADR-039): it was confirmed, nothing has
 * flagged it for review, all 14 rows carry the confirmation, and the fingerprint stored at
 * confirmation equals the one computed from the dish as it is now. Anything less means diners see
 * "Not confirmed — ask staff" for every allergen, so a write path that forgot
 * `reconcileAllergenConfirmation` still cannot show a stale confirmation. The console shows this
 * and the snapshot builder (P2-T08) publishes statuses only when it is true.
 */
export function allergenConfirmationStands(dish: {
  confirmedAt: Date | string | null;
  needsReview: boolean;
  storedHash: string | null;
  currentHash: string;
  rows: readonly AllergenRowState[];
}): boolean {
  return (
    dish.confirmedAt !== null &&
    !dish.needsReview &&
    dish.storedHash !== null &&
    dish.storedHash === dish.currentHash &&
    coversAllAllergens(dish.rows) &&
    dish.rows.every((row) => row.confirmedAt !== null && row.statusSetAt !== null)
  );
}
