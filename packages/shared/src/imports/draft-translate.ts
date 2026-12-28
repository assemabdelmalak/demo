import {
  CATEGORY_NAME_MAX,
  INGREDIENT_NAME_MAX,
  ITEM_DESCRIPTION_MAX,
  ITEM_NAME_MAX,
  MODIFIER_OPTION_NAME_MAX,
  VARIANT_NAME_MAX,
} from '../dto/menu.js';
import { type Locale } from '../i18n.js';
import { type LocalizedText } from '../localized-text.js';
import { type TranslatedField, withMachine } from '../translation/meta.js';
import {
  fillTexts,
  sameText,
  type TextToTranslate,
  textToTranslate,
  type TranslatedText,
} from '../translation/texts.js';
import { type ImportDraft, type ImportDraftDish } from './draft.js';

/** The languages an import's draft misses, and putting translations in it (P6-T04.a, ADR-079). */

export interface DraftTextPlace {
  /** The category or the dish. */
  id: string;
  field: TranslatedField;
  /** The place in the field's list; 0 for a name or a description. */
  index: number;
}

/**
 * The texts of the draft that miss a language. A dish that is left out needs none. By itself the import
 * translates only what nobody touched; `asked` takes the dishes the owner changed or accepted too.
 */
export function draftTexts(
  draft: ImportDraft,
  targets: readonly Locale[],
  { asked }: { asked: boolean },
): TextToTranslate<DraftTextPlace>[] {
  return draft.categories.flatMap((category) => {
    const dishes = category.dishes.filter(
      ({ decision, edited }) =>
        decision !== 'left_out' && (asked || (decision === 'pending' && !edited)),
    );
    if (dishes.length === 0) return [];
    return [
      ...textToTranslate<DraftTextPlace>(
        { id: category.id, field: 'name', index: 0 },
        { kind: 'category', text: category.name, max: CATEGORY_NAME_MAX },
        { meta: category.translationMeta, field: 'name' },
        targets,
      ),
      ...dishes.flatMap((dish) => dishTexts(dish, targets)),
    ];
  });
}

function dishTexts(
  { id, name, description, prices, options, ingredients, translationMeta: meta }: ImportDraftDish,
  targets: readonly Locale[],
): TextToTranslate<DraftTextPlace>[] {
  const list = (
    field: TranslatedField,
    kind: TextToTranslate['kind'],
    texts: readonly LocalizedText[],
    max: number,
  ) =>
    texts.flatMap((text, index) =>
      textToTranslate<DraftTextPlace>(
        { id, field, index },
        { kind, text, max, about: field === 'name' ? null : name },
        { meta, field },
        targets,
      ),
    );
  return [
    ...list('name', 'dish', [name], ITEM_NAME_MAX),
    ...list('description', 'description', [description], ITEM_DESCRIPTION_MAX),
    ...list(
      'variants',
      'size',
      prices.map(({ label }) => label),
      VARIANT_NAME_MAX,
    ),
    ...list(
      'options',
      'option',
      options.map((option) => option.name),
      MODIFIER_OPTION_NAME_MAX,
    ),
    ...list('ingredients', 'ingredient', ingredients, INGREDIENT_NAME_MAX),
  ];
}

/** The draft with these translations where the text is still as it was read, each marked as the machine's. */
export function withTranslations(
  draft: ImportDraft,
  translated: readonly TranslatedText<DraftTextPlace>[],
): ImportDraft {
  const byId = new Map<string, TranslatedText<DraftTextPlace>[]>();
  for (const one of translated) {
    const { id } = one.entry.place;
    byId.set(id, [...(byId.get(id) ?? []), one]);
  }
  const filler = (id: string) => (field: TranslatedField, texts: readonly LocalizedText[]) =>
    fillTexts(
      texts,
      texts.map((text, index) => {
        const one = byId
          .get(id)
          ?.find(({ entry: { place } }) => place.field === field && place.index === index);
        return one && sameText(one.entry.text, text) ? one.found : undefined;
      }),
    );
  return {
    ...draft,
    categories: draft.categories.map((category) => {
      const { texts, filled } = filler(category.id)('name', [category.name]);
      return {
        ...category,
        name: texts[0] ?? category.name,
        translationMeta: withMachine(category.translationMeta, 'name', filled),
        dishes: category.dishes.map((dish) =>
          byId.has(dish.id) ? filledDish(dish, filler(dish.id)) : dish,
        ),
      };
    }),
  };
}

function filledDish(
  dish: ImportDraftDish,
  fill: (
    field: TranslatedField,
    texts: readonly LocalizedText[],
  ) => { texts: LocalizedText[]; filled: Locale[] },
): ImportDraftDish {
  let translationMeta = dish.translationMeta;
  const filled = (field: TranslatedField, texts: readonly LocalizedText[]) => {
    const result = fill(field, texts);
    translationMeta = withMachine(translationMeta, field, result.filled);
    return (index: number): LocalizedText => result.texts[index] ?? texts[index] ?? {};
  };
  const name = filled('name', [dish.name])(0);
  const description = filled('description', [dish.description])(0);
  const label = filled(
    'variants',
    dish.prices.map((price) => price.label),
  );
  const option = filled(
    'options',
    dish.options.map((one) => one.name),
  );
  const ingredient = filled('ingredients', dish.ingredients);
  return {
    ...dish,
    name,
    description,
    prices: dish.prices.map((price, index) => ({ ...price, label: label(index) })),
    options: dish.options.map((one, index) => ({ ...one, name: option(index) })),
    ingredients: dish.ingredients.map((_, index) => ingredient(index)),
    translationMeta,
  };
}
