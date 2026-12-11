import { type DietTag, type ItemTag, type OrderingMode } from '../enums.js';
import { type LocalizedText } from '../localized-text.js';
import { formatMoney } from '../money/money.js';
import { type MenuSnapshotContent, snapshotItemsInOrder } from './snapshot.js';

/**
 * The compact menu text the diner assistant reads (AI_ARCHITECTURE §B4), built at publish and
 * stored with the version. **It never holds an allergen fact:** no statuses, no owner notes, no
 * descriptions (owner prose such as "gluten-free" would read as a claim). The assistant answers
 * allergen questions only through its tool, which renders the Allergen Card from the snapshot
 * (ALLERGEN_SAFETY §4). Moves to `packages/ai` in P6-T01.
 */

/** Diet tags as plain words; `contains_pork` is not an allergen status and must not read like one. */
const DIET_WORDS: Record<DietTag, string> = {
  vegetarian: 'vegetarian',
  vegan: 'vegan',
  pescatarian: 'pescatarian',
  halal: 'halal',
  alcohol: 'alcohol',
  contains_pork: 'pork',
};

/** `free` is the price tag (no charge), never "free from" anything. */
const TAG_WORDS: Record<ItemTag, string> = {
  new: 'new',
  chef_pick: "chef's pick",
  popular: 'popular',
  signature: 'signature',
  seasonal: 'seasonal',
  free: 'no charge',
};

const ORDERING_WORDS: Record<OrderingMode, string> = {
  browse_only: 'menu only; diners order with staff',
  staff_entry: 'staff take orders at the table',
  diner_with_approval: 'diners can order from their phones (staff approve)',
  diner_direct: 'diners can order from their phones',
};

/** Characters that would break a line or a column of the context. */
const clean = (value: string) =>
  value
    .replace(/[\r\n|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** "Hummus · حمّص": the names in every language the menu has, English first if present. */
function names(value: LocalizedText, locales: readonly string[]): string {
  const ordered = [...new Set(['en', ...locales])];
  const parts = ordered
    .map((locale) => value[locale as keyof LocalizedText])
    .filter((part): part is string => typeof part === 'string' && part.trim() !== '')
    .map(clean);
  return [...new Set(parts)].join(' · ') || '—';
}

/** One language for short lists (ingredients, options): English, else the menu's default. */
function oneName(value: LocalizedText, fallback: string): string {
  const chosen = value.en ?? value[fallback as keyof LocalizedText] ?? Object.values(value)[0];
  return chosen ? clean(chosen) : '—';
}

export function buildAiContext(snapshot: MenuSnapshotContent): string {
  const { restaurant } = snapshot;
  const locales = restaurant.locales;
  const fallback = restaurant.defaultLocale;
  const currency = restaurant.currency.base;
  const money = (minor: number) => formatMoney(minor, currency, 'en');
  const delta = (minor: number) => (minor === 0 ? '' : ` +${money(minor)}`);

  const categoryToken = new Map(
    snapshot.categories.map((category, index) => [category.id, `C${String(index + 1)}`]),
  );
  const groups = Object.values(snapshot.modifierGroups).sort(
    (a, b) => Number(a.token.slice(1)) - Number(b.token.slice(1)),
  );

  const lines: string[] = [];
  const place = [restaurant.city].filter(Boolean).map((part) => clean(String(part)));
  const secondary =
    restaurant.currency.showSecondary && currency === 'USD' ? ' (diner app also shows LBP)' : '';
  lines.push(
    `RESTAURANT: ${names(restaurant.name, locales)}${place.length > 0 ? ` · ${place.join(', ')}` : ''} · currency ${currency}${secondary}`,
  );
  lines.push(
    `ORDERING: ${ORDERING_WORDS[restaurant.orderingMode]}${restaurant.groupOrdering ? '; group ordering on' : ''}`,
  );
  lines.push(
    `CATEGORIES: ${snapshot.categories
      .map((category) => `${categoryToken.get(category.id) ?? ''} ${names(category.name, locales)}`)
      .join(' | ')}`,
  );
  lines.push(
    'DISHES (token | names | category | price | tags | spice | key ingredients | options | allergen info):',
  );
  for (const item of snapshotItemsInOrder(snapshot)) {
    const price =
      item.variants.length > 0
        ? item.variants
            .map((variant) => `${oneName(variant.name, fallback)} ${money(variant.price)}`)
            .join(' / ')
        : money(item.price);
    const tags = [
      ...item.diets.map((diet) => DIET_WORDS[diet]),
      ...item.tags.map((tag) => TAG_WORDS[tag]),
    ];
    const key = item.ingredients
      .filter((ingredient) => ingredient.key)
      .map((ingredient) => oneName(ingredient.name, fallback));
    const removable = item.ingredients
      .filter((ingredient) => ingredient.removable)
      .map((ingredient) => oneName(ingredient.name, fallback));
    const options = [
      ...item.modifierGroupIds.map((id) => {
        const group = snapshot.modifierGroups[id];
        return group ? `${group.token} ${oneName(group.name, fallback)}` : '';
      }),
      ...(removable.length > 0 ? [`removable: ${removable.join(', ')}`] : []),
    ].filter(Boolean);
    lines.push(
      [
        item.token,
        names(item.name, locales),
        categoryToken.get(item.categoryId) ?? '—',
        price,
        tags.length > 0 ? tags.join(', ') : '—',
        item.spice === null ? '—' : String(item.spice),
        key.length > 0 ? key.join(', ') : '—',
        options.length > 0 ? options.join('; ') : '—',
        'via tool',
      ].join(' | '),
    );
  }
  if (groups.length > 0) {
    lines.push(
      `OPTION GROUPS: ${groups
        .map((group) => {
          const rule =
            group.min === 0
              ? `choose ≤${String(group.max)}`
              : group.min === group.max
                ? `choose ${String(group.min)}`
                : `choose ${String(group.min)}–${String(group.max)}`;
          const options = group.options
            .map((option) => `${oneName(option.name, fallback)}${delta(option.delta)}`)
            .join(', ');
          return `${group.token} ${oneName(group.name, fallback)} (${rule}): ${options}`;
        })
        .join(' | ')}`,
    );
  }
  if (snapshot.faq.length > 0) {
    lines.push(
      `FAQ (owner-provided facts): ${snapshot.faq
        .map((entry) => `${oneName(entry.q, fallback)}: ${oneName(entry.a, fallback)}`)
        .join(' | ')}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

/**
 * A rough token count until P6 measures with the token-counting endpoint (AI §B4): about four
 * characters a token for English, fewer for Arabic, so this errs high.
 */
export function estimateAiContextTokens(context: string): number {
  return Math.ceil(context.length / 3);
}
