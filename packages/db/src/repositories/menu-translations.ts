import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';

import {
  fillTexts,
  type Locale,
  type LocalizedText,
  type MenuPart,
  menuPart,
  type MenuTextPlace,
  type MenuTexts,
  sameText,
  type TranslatedEntityKind,
  type TranslatedField,
  type TranslatedText,
  type TranslationMeta,
  withMachine,
} from '@radd/shared';

import {
  menuCategories,
  menuItemIngredients,
  menuItems,
  menuItemVariants,
  modifierGroups,
  modifierOptions,
} from '../schema/menu.js';
import { BaseTenantRepository } from '../tenant.js';
import { reconcileAllergenConfirmation } from './menu-allergens.js';
import { MenuCategoriesRepository } from './menu-categories.js';
import { MenuItemsRepository } from './menu-items.js';
import { ModifierGroupsRepository } from './modifier-groups.js';

/** One category, dish or group of options as it was and is, for the audit log. */
export interface TranslatedEntity {
  entityType: 'menu_category' | 'menu_item' | 'modifier_group';
  id: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

export interface MenuTranslationsWritten {
  /** Texts filled; one in two languages counts twice. */
  written: number;
  entities: TranslatedEntity[];
  /** Dishes whose allergens have to be confirmed again. */
  invalidated: { id: string; confirmedAt: Date }[];
}

type Translated = TranslatedText<MenuTextPlace>;
interface Named {
  id: string;
  name: LocalizedText;
}

const byParent = (translated: readonly Translated[], tables: readonly MenuTextPlace['table'][]) => {
  const groups = new Map<string, Translated[]>();
  for (const one of translated) {
    const { place } = one.entry;
    if (!tables.includes(place.table)) continue;
    const id = 'parentId' in place ? place.parentId : place.id;
    groups.set(id, [...(groups.get(id) ?? []), one]);
  }
  return groups;
};

const languages = (before: LocalizedText, after: LocalizedText) =>
  Object.keys(after).filter((locale) => after[locale as Locale] !== before[locale as Locale])
    .length;

/** Fills the texts of one dish, category or group, and keeps count of what changed. */
class Filler {
  readonly before: Record<string, unknown> = {};
  readonly after: Record<string, unknown> = {};
  written = 0;

  constructor(
    private readonly translated: readonly Translated[],
    public meta: TranslationMeta,
  ) {}

  /** The texts with what was found for each, where it is still as it was read; null when none changed. */
  fill(
    field: TranslatedField,
    texts: readonly LocalizedText[],
    isOf: (place: MenuTextPlace, index: number) => boolean,
  ): LocalizedText[] | null {
    const { texts: next, filled } = fillTexts(
      texts,
      texts.map((text, index) => {
        const one = this.translated.find(({ entry }) => isOf(entry.place, index));
        return one && sameText(one.entry.text, text) ? one.found : undefined;
      }),
    );
    if (filled.length === 0) return null;
    this.meta = withMachine(this.meta, field, filled);
    this.written += next.reduce((sum, text, index) => sum + languages(texts[index] ?? {}, text), 0);
    return next;
  }

  one(field: 'name' | 'description', text: LocalizedText, isOf: (place: MenuTextPlace) => boolean) {
    const next = this.fill(field, [text], isOf)?.[0];
    if (next) this.note(field, text, next);
    return next;
  }

  /** The names that changed, by ID. */
  list(field: TranslatedField, table: MenuTextPlace['table'], named: readonly Named[]): Named[] {
    const names = named.map(({ name }) => name);
    const next = this.fill(
      field,
      names,
      (place, index) => place.table === table && place.id === named[index]?.id,
    );
    if (!next) return [];
    this.note(field, names, next);
    return named.flatMap(({ id, name }, index) => {
      const now = next[index];
      return now && !sameText(now, name) ? [{ id, name: now }] : [];
    });
  }

  private note(field: string, before: unknown, after: unknown) {
    this.before[field] = before;
    this.after[field] = after;
  }

  get changed(): boolean {
    return this.written > 0;
  }
}

/**
 * Reads the texts of a menu for translation, and writes translations where a language is still empty
 * (P6-T04.a, ADR-079). Every query also names the organisation; RLS is the backstop.
 */
export class MenuTranslationsRepository extends BaseTenantRepository {
  private readonly categories = new MenuCategoriesRepository();
  private readonly items = new MenuItemsRepository();
  private readonly groups = new ModifierGroupsRepository();

  /**
   * The live menu, or the part that was named: dishes, categories with their dishes, and the groups
   * of options those dishes use.
   */
  async read(restaurantId: string, part: MenuPart): Promise<MenuTexts> {
    const [categories, items, groups] = [
      await this.categories.list(restaurantId),
      await this.items.list(restaurantId),
      await this.groups.list(restaurantId),
    ];
    return menuPart({ categories, items, groups }, part);
  }

  /**
   * Writes the translations. The restaurant is locked, and so is every row that is read again: a text
   * anyone changed since it was sent to be translated is left as it is, and so are the description and
   * ingredients of a dish whose allergens were confirmed meanwhile, unless the owner agreed to that.
   */
  async write(
    restaurantId: string,
    translated: readonly Translated[],
    { clearConfirmations }: { clearConfirmations: boolean },
  ): Promise<MenuTranslationsWritten> {
    const result: MenuTranslationsWritten = { written: 0, entities: [], invalidated: [] };
    if (!(await this.categories.lockRestaurant(restaurantId))) return result;
    await this.writeCategories(restaurantId, byParent(translated, ['category']), result);
    await this.writeItems(
      restaurantId,
      byParent(translated, ['item', 'variant', 'ingredient']),
      clearConfirmations,
      result,
    );
    await this.writeGroups(restaurantId, byParent(translated, ['group', 'option']), result);
    return result;
  }

  /**
   * Takes this language's marks off these fields: a person vouches for the words (P6-T04.b). It takes only
   * those off, whatever else is written meanwhile, and changes nothing a diner sees.
   */
  async dropMarks(
    of: TranslatedEntityKind,
    restaurantId: string,
    id: string,
    fields: readonly TranslatedField[],
    locale: Locale,
  ): Promise<void> {
    const table = { category: menuCategories, item: menuItems, group: modifierGroups }[of];
    const marks = fields.reduce(
      (meta, field) => sql`${meta} #- array[${field}, ${locale}]::text[]`,
      sql`${table.translationMeta}`,
    );
    await this.tx
      .update(table)
      .set({ translationMeta: marks })
      .where(
        and(
          eq(table.organizationId, this.organizationId),
          eq(table.restaurantId, restaurantId),
          eq(table.id, id),
        ),
      );
  }

  private async writeCategories(
    restaurantId: string,
    translated: ReadonlyMap<string, Translated[]>,
    result: MenuTranslationsWritten,
  ): Promise<void> {
    if (translated.size === 0) return;
    const rows = await this.tx
      .select({
        id: menuCategories.id,
        name: menuCategories.name,
        meta: menuCategories.translationMeta,
      })
      .from(menuCategories)
      .where(
        and(
          eq(menuCategories.organizationId, this.organizationId),
          eq(menuCategories.restaurantId, restaurantId),
          inArray(menuCategories.id, [...translated.keys()]),
          isNull(menuCategories.deletedAt),
        ),
      )
      .orderBy(asc(menuCategories.id))
      .for('update');
    for (const { id, name, meta } of rows) {
      const filler = new Filler(translated.get(id) ?? [], meta);
      const next = filler.one('name', name, () => true);
      if (!next) continue;
      await this.tx
        .update(menuCategories)
        .set({ name: next, translationMeta: filler.meta })
        .where(
          and(eq(menuCategories.organizationId, this.organizationId), eq(menuCategories.id, id)),
        );
      this.keep(result, 'menu_category', id, filler);
    }
  }

  private async writeItems(
    restaurantId: string,
    translated: ReadonlyMap<string, Translated[]>,
    clearConfirmations: boolean,
    result: MenuTranslationsWritten,
  ): Promise<void> {
    if (translated.size === 0) return;
    const ids = [...translated.keys()];
    await this.tx
      .select({ id: menuItems.id })
      .from(menuItems)
      .where(and(eq(menuItems.organizationId, this.organizationId), inArray(menuItems.id, ids)))
      .orderBy(asc(menuItems.id))
      .for('update');
    const rows = await this.items.findMany(restaurantId, ids);
    for (const row of rows) {
      const { id, name, description, variants, ingredients, allergensConfirmedAt } = row;
      const filler = new Filler(translated.get(id) ?? [], row.translationMeta);
      const mayTouch = allergensConfirmedAt === null || clearConfirmations;
      const is = (field: 'name' | 'description') => (place: MenuTextPlace) =>
        place.table === 'item' && place.field === field;
      const nextName = filler.one('name', name, is('name'));
      const nextDescription =
        mayTouch && description
          ? filler.one('description', description, is('description'))
          : undefined;
      for (const size of filler.list('variants', 'variant', variants)) {
        await this.tx
          .update(menuItemVariants)
          .set({ name: size.name })
          .where(
            and(
              eq(menuItemVariants.organizationId, this.organizationId),
              eq(menuItemVariants.id, size.id),
            ),
          );
      }
      for (const one of mayTouch ? filler.list('ingredients', 'ingredient', ingredients) : []) {
        await this.tx
          .update(menuItemIngredients)
          .set({ name: one.name })
          .where(
            and(
              eq(menuItemIngredients.organizationId, this.organizationId),
              eq(menuItemIngredients.id, one.id),
            ),
          );
      }
      if (!filler.changed) continue;
      await this.tx
        .update(menuItems)
        .set({
          ...(nextName ? { name: nextName } : {}),
          ...(nextDescription ? { description: nextDescription } : {}),
          translationMeta: filler.meta,
          contentVersion: sql`${menuItems.contentVersion} + 1`,
        })
        .where(and(eq(menuItems.organizationId, this.organizationId), eq(menuItems.id, id)));
      this.keep(result, 'menu_item', id, filler);
    }
    // The one rule that keeps confirmations honest decides, not this code (ADR-039).
    const cleared = await reconcileAllergenConfirmation(this.tx, this.organizationId, ids);
    for (const { id, allergensConfirmedAt } of rows) {
      if (allergensConfirmedAt && cleared.includes(id)) {
        result.invalidated.push({ id, confirmedAt: allergensConfirmedAt });
      }
    }
  }

  private async writeGroups(
    restaurantId: string,
    translated: ReadonlyMap<string, Translated[]>,
    result: MenuTranslationsWritten,
  ): Promise<void> {
    for (const [id, own] of translated) {
      // Groups change only under the restaurant's lock, which this holds.
      const row = await this.groups.find(restaurantId, id);
      if (!row) continue;
      const filler = new Filler(own, row.translationMeta);
      const name = filler.one('name', row.name, ({ table }) => table === 'group');
      for (const option of filler.list('options', 'option', row.options)) {
        await this.tx
          .update(modifierOptions)
          .set({ name: option.name })
          .where(
            and(
              eq(modifierOptions.organizationId, this.organizationId),
              eq(modifierOptions.id, option.id),
            ),
          );
      }
      if (!filler.changed) continue;
      await this.tx
        .update(modifierGroups)
        .set({ ...(name ? { name } : {}), translationMeta: filler.meta })
        .where(
          and(eq(modifierGroups.organizationId, this.organizationId), eq(modifierGroups.id, id)),
        );
      await this.items.bumpContent(restaurantId, await this.groups.itemIds(restaurantId, id));
      this.keep(result, 'modifier_group', id, filler);
    }
  }

  private keep(
    result: MenuTranslationsWritten,
    entityType: TranslatedEntity['entityType'],
    id: string,
    { before, after, written }: Filler,
  ): void {
    result.written += written;
    result.entities.push({ entityType, id, before, after });
  }
}
