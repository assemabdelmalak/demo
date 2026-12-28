import {
  CATEGORY_NAME_MAX,
  INGREDIENT_NAME_MAX,
  ITEM_DESCRIPTION_MAX,
  ITEM_NAME_MAX,
  MODIFIER_GROUP_NAME_MAX,
  MODIFIER_OPTION_NAME_MAX,
  VARIANT_NAME_MAX,
} from '../dto/menu.js';
import { type Locale } from '../i18n.js';
import { type LocalizedText } from '../localized-text.js';
import { type TranslationMeta } from './meta.js';
import { type TextToTranslate, textToTranslate } from './texts.js';

/** Where a text of the menu is kept. `parentId` is the dish or the group a listed name belongs to. */
export type MenuTextPlace =
  | { table: 'category' | 'group'; id: string }
  | { table: 'item'; id: string; field: 'name' | 'description' }
  | { table: 'variant' | 'ingredient' | 'option'; id: string; parentId: string };

interface Named {
  id: string;
  name: LocalizedText;
}

export interface MenuTexts {
  categories: readonly (Named & { translationMeta: TranslationMeta })[];
  items: readonly (Named & {
    description: LocalizedText | null;
    translationMeta: TranslationMeta;
    allergensConfirmedAt: Date | null;
    variants: readonly Named[];
    ingredients: readonly Named[];
  })[];
  groups: readonly (Named & { translationMeta: TranslationMeta; options: readonly Named[] })[];
}

/**
 * Every text of the menu that misses one of the languages. A description and ingredients are part of
 * what an allergen confirmation vouches for (ADR-039), so those of a confirmed dish wait, unless the
 * owner agreed to confirm it again. Allergen notes are never here: they are the owner's own promise.
 */
export function menuTexts(
  { categories, items, groups }: MenuTexts,
  targets: readonly Locale[],
  { clearConfirmations }: { clearConfirmations: boolean },
): { texts: TextToTranslate<MenuTextPlace>[]; confirmedDishes: number } {
  let confirmedDishes = 0;
  const texts = [
    ...categories.flatMap(({ id, name, translationMeta: meta }) =>
      textToTranslate<MenuTextPlace>(
        { table: 'category', id },
        { kind: 'category', text: name, max: CATEGORY_NAME_MAX },
        { meta, field: 'name' },
        targets,
      ),
    ),
    ...items.flatMap((item) => {
      const { id, name, description, variants, ingredients, translationMeta: meta } = item;
      const vouchedFor = [
        ...textToTranslate<MenuTextPlace>(
          { table: 'item', id, field: 'description' },
          { kind: 'description', text: description ?? {}, max: ITEM_DESCRIPTION_MAX, about: name },
          { meta, field: 'description' },
          targets,
        ),
        ...ingredients.flatMap((ingredient) =>
          textToTranslate<MenuTextPlace>(
            { table: 'ingredient', id: ingredient.id, parentId: id },
            { kind: 'ingredient', text: ingredient.name, max: INGREDIENT_NAME_MAX, about: name },
            { meta, field: 'ingredients' },
            targets,
          ),
        ),
      ];
      const waits = item.allergensConfirmedAt !== null && !clearConfirmations;
      if (waits && vouchedFor.length > 0) confirmedDishes += 1;
      return [
        ...textToTranslate<MenuTextPlace>(
          { table: 'item', id, field: 'name' },
          { kind: 'dish', text: name, max: ITEM_NAME_MAX },
          { meta, field: 'name' },
          targets,
        ),
        ...variants.flatMap((variant) =>
          textToTranslate<MenuTextPlace>(
            { table: 'variant', id: variant.id, parentId: id },
            { kind: 'size', text: variant.name, max: VARIANT_NAME_MAX, about: name },
            { meta, field: 'variants' },
            targets,
          ),
        ),
        ...(waits ? [] : vouchedFor),
      ];
    }),
    ...groups.flatMap(({ id, name, options, translationMeta: meta }) => [
      ...textToTranslate<MenuTextPlace>(
        { table: 'group', id },
        { kind: 'option_group', text: name, max: MODIFIER_GROUP_NAME_MAX },
        { meta, field: 'name' },
        targets,
      ),
      ...options.flatMap((option) =>
        textToTranslate<MenuTextPlace>(
          { table: 'option', id: option.id, parentId: id },
          { kind: 'option', text: option.name, max: MODIFIER_OPTION_NAME_MAX, about: name },
          { meta, field: 'options' },
          targets,
        ),
      ),
    ]),
  ];
  return { texts, confirmedDishes };
}
