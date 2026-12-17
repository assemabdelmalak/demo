import { LOCALES, type MenuSnapshotContent } from '@radd/shared';
import { type FilterFacts, filterFacts, type SearchField } from '@radd/shared/search';

import { type MenuImage, menuImage } from './images';
import { dishState, type DishState, type MenuAvailability } from './menu-availability';
import { type DishTags, type PreviewMenu } from './preview';

/**
 * What the phone needs to search the menu and show the results (ADR-054, P3-T05.a): every dish
 * of every category, whatever the layout shows, with its texts in each of the menu's languages
 * and what its row shows. Pure, for unit tests; the page builds it on the server.
 *
 * Field keys: `name` and `description` are the texts the row shows (so their highlights land on
 * the words the diner reads); `name:<locale>`, `description:<locale>` and `category:<locale>` are
 * the menu's other languages, searched too. A dish found only by its name in another language
 * shows that name under its own.
 *
 * `filter` carries what the menu filters read (P3-T05.b), taken from the published dish only.
 */
export interface SearchDish {
  id: string;
  fields: SearchField[];
  tags: DishTags;
  prices: { label: string | null; primary: string; secondary: string | null }[];
  image: MenuImage | null;
  state: DishState;
  /** The dish's own page, or null in the owner's preview. */
  href: string | null;
  /** What the filters read (P3-T05.b): diets, spice, cheapest price, published allergens. */
  filter: FilterFacts;
}

/** The field key of the row's own name and description. */
export const SHOWN_NAME = 'name';
export const SHOWN_DESCRIPTION = 'description';

export function menuSearchDishes({
  snapshot,
  menu,
  locale,
  availability,
  cdnUrl,
  preview,
}: {
  snapshot: MenuSnapshotContent;
  /** The menu as the page shows it (`previewMenu`): names, descriptions and prices. */
  menu: PreviewMenu;
  locale: string;
  availability: MenuAvailability;
  cdnUrl: string;
  /** The owner's preview: no dish links (a draft dish has no page). */
  preview: boolean;
}): SearchDish[] {
  const { restaurant } = snapshot;
  const otherLocales = LOCALES.filter((code) => code !== locale);
  const seen = new Set<string>();
  const categories = new Map(snapshot.categories.map((category) => [category.id, category]));

  return menu.sections.flatMap((section) => {
    const category = categories.get(section.id);
    const closed = availability.closedCategoryIds.has(section.id);
    return section.dishes.flatMap((dish) => {
      const item = snapshot.items[dish.id];
      if (!item || seen.has(dish.id)) return [];
      seen.add(dish.id);
      const fields: SearchField[] = [{ key: SHOWN_NAME, kind: 'name', text: dish.name }];
      if (dish.description) {
        fields.push({ key: SHOWN_DESCRIPTION, kind: 'description', text: dish.description });
      }
      fields.push({ key: `category:${locale}`, kind: 'category', text: section.name });
      for (const code of otherLocales) {
        const name = item.name[code]?.trim();
        if (name && name !== dish.name)
          fields.push({ key: `name:${code}`, kind: 'name', text: name });
        const description = item.description?.[code]?.trim();
        if (description && description !== dish.description) {
          fields.push({ key: `description:${code}`, kind: 'description', text: description });
        }
        const categoryName = category?.name[code]?.trim();
        if (categoryName && categoryName !== section.name) {
          fields.push({ key: `category:${code}`, kind: 'category', text: categoryName });
        }
      }
      return [
        {
          id: dish.id,
          fields,
          tags: dish.tags,
          prices: dish.prices,
          image: menuImage(dish.image, cdnUrl),
          // A dish in a category served at other hours cannot be ordered now either.
          state: closed ? 'closed' : dishState(dish.id, availability),
          href: preview ? null : `/r/${restaurant.slug}/d/${dish.id}`,
          filter: filterFacts(item, snapshot.modifierGroups),
        },
      ];
    });
  });
}
