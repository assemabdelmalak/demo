'use client';

import { Plus } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button, useToast } from '@radd/ui';

import { CategoryList } from './category-list';
import { CategorySheet } from './category-sheet';
import { DeleteCategoryDialog } from './delete-category-dialog';
import { DeleteDishDialog } from './dish-actions';
import { DishSheet, type DishSheetTarget } from './dish-sheet';
import { DishesSection } from './dishes-section';
import { GroupSheet } from './group-sheet';
import { DeleteGroupDialog, OptionsSection } from './options-section';
import { StationsSection } from './stations-section';
import { useDeleteItem, useMenuReload, useReorderCategories } from './use-menu-api';

import { SettingsSection } from '@/components/settings/settings-section';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { MenuTranslationProvider } from '@/components/translation/menu-translation';
import { TranslationsSection } from '@/components/translation/translations-section';
import { type Failure, failureMessage, isCode } from '@/lib/auth-errors';
import { localizedName, type MenuCategory, type MenuDraft } from '@/lib/menu-categories';
import { type DishTab, type MenuItem, upsertDish, withDishCounts } from '@/lib/menu-items';
import { type ModifierGroup } from '@/lib/modifier-groups';
import { withMarks } from '@/lib/translations';

type Sheet = { categoryId: string | null } | null;
type DishTarget = { dishId: string | null; categoryId: string; tab: DishTab } | null;
type GroupTarget = { groupId: string | null } | null;

/**
 * The menu editor (P2-T03, dishes from P2-T04.b, groups of options from P2-T05, translations from P6-T04.b):
 * categories in menu order, each category's dishes, the groups of options, the translations, and the
 * kitchen stations. What it shows is the API's draft; every change is saved at
 * once and the answer, or a reload, becomes what it shows next.
 */
export function MenuEditor({ initial, timeZone }: { initial: MenuDraft; timeZone: string }) {
  const t = useTranslations('menu.categories');
  const tErrors = useTranslations('errors');
  const tDishes = useTranslations('menu.dishes');
  const locale = useLocale();
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const [draft, setDraft] = useState(initial);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [dish, setDish] = useState<DishTarget>(null);
  const [shownCategoryId, setShownCategoryId] = useState<string | null>(null);
  const [deletingDishId, setDeletingDishId] = useState<string | null>(null);
  const [deletingDish, setDeletingDish] = useState(false);
  const [group, setGroup] = useState<GroupTarget>(null);
  const [deletingGroupId, setDeletingGroupId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const reload = useMenuReload(draft.restaurantId);
  const reorder = useReorderCategories(draft.restaurantId);
  const deleteItem = useDeleteItem(draft.restaurantId);
  // Category dish counts follow the dishes as this page changes them.
  const categories = withDishCounts(draft.categories, draft.items);
  const findDish = (id: string | null) => draft.items.find((item) => item.id === id) ?? null;
  // The dish being edited; if it disappears in a reload, the drawer closes.
  const editingDish = dish?.dishId ? findDish(dish.dishId) : null;
  const dishTarget: DishSheetTarget | null =
    dish && (dish.dishId === null || editingDish)
      ? { item: editingDish, categoryId: dish.categoryId, tab: dish.tab }
      : null;
  const dishToDelete = findDish(deletingDishId);
  const findGroup = (id: string | null) =>
    draft.modifierGroups.find((candidate) => candidate.id === id) ?? null;
  // The group being edited; if it disappears in a reload, the drawer closes.
  const editingGroup = findGroup(group?.groupId ?? null);
  const groupTarget =
    group && (group.groupId === null || editingGroup) ? { group: editingGroup } : null;
  const groupToDelete = findGroup(deletingGroupId);
  const setGroupInDraft = (saved: ModifierGroup) => {
    setDraft((current) => {
      const exists = current.modifierGroups.some((candidate) => candidate.id === saved.id);
      return {
        ...current,
        modifierGroups: exists
          ? current.modifierGroups.map((candidate) =>
              candidate.id === saved.id ? saved : candidate,
            )
          : [...current.modifierGroups, saved],
      };
    });
  };
  const setItems = (update: (items: MenuItem[]) => MenuItem[]) => {
    setDraft((current) => ({ ...current, items: update(current.items) }));
  };
  const find = (id: string | null) =>
    draft.categories.find((category) => category.id === id) ?? null;
  // The category being edited; if it disappears in a reload, the sheet closes rather than
  // turning into "Add a category".
  const editing = find(sheet?.categoryId ?? null);
  const sheetOpen = sheet !== null && (sheet.categoryId === null || editing !== null);
  const nameOf = (category: MenuCategory) =>
    localizedName(category.name, locale, draft.defaultLocale);

  const showFailure = (failure: Failure) => {
    if (signedOut(failure)) return;
    const { key, values } = failureMessage(failure);
    toast({ title: tErrors(key, values), tone: 'danger' });
  };

  const refresh = async () => {
    const result = await reload();
    if (result.ok) setDraft(result.data);
    else showFailure(result.failure);
  };

  const move = async (next: MenuCategory[], moved: MenuCategory) => {
    const previous = draft.categories;
    setDraft((current) => ({ ...current, categories: next }));
    setBusy(true);
    const result = await reorder(next.map((category) => category.id));
    setBusy(false);
    if (result.ok) {
      setDraft((current) => ({ ...current, categories: result.data.items }));
      const position = result.data.items.findIndex((category) => category.id === moved.id) + 1;
      setStatus(t('moved', { name: nameOf(moved), position, total: next.length }));
      return;
    }
    // Someone else changed the list: show theirs. Anything else: put the old order back.
    if (isCode(result.failure, 'ORDER_OUT_OF_DATE')) await refresh();
    else setDraft((current) => ({ ...current, categories: previous }));
    showFailure(result.failure);
  };

  const removeDish = async (item: MenuItem) => {
    setDeletingDish(true);
    const result = await deleteItem(item.id);
    setDeletingDish(false);
    setDeletingDishId(null);
    if (result.ok || isCode(result.failure, 'NOT_FOUND')) {
      setItems((items) => items.filter((candidate) => candidate.id !== item.id));
      toast({
        title: tDishes('deleted', { name: localizedName(item.name, locale, draft.defaultLocale) }),
        tone: 'success',
      });
      return;
    }
    showFailure(result.failure);
  };

  const saved = (category: MenuCategory) => {
    setDraft((current) => {
      const exists = current.categories.some((candidate) => candidate.id === category.id);
      return {
        ...current,
        categories: exists
          ? current.categories.map((candidate) =>
              candidate.id === category.id ? category : candidate,
            )
          : [...current.categories, category],
      };
    });
    // A station's counts follow its categories.
    void refresh();
  };

  return (
    <MenuTranslationProvider
      draft={draft}
      refresh={refresh}
      onMarks={(of, id, marks) => {
        setDraft((current) => withMarks(current, of, id, marks));
      }}
    >
      <div className="flex flex-col gap-6">
        <SettingsSection id="categories" title={t('title')} description={t('hint')}>
          <p className="sr-only" role="status" aria-live="polite">
            {status}
          </p>
          {draft.categories.length === 0 ? (
            <p className="text-small text-muted">{t('empty')}</p>
          ) : (
            <CategoryList
              categories={categories}
              stations={draft.kitchenStations}
              enabledLocales={draft.enabledLocales}
              locale={locale}
              defaultLocale={draft.defaultLocale}
              busy={busy}
              onMove={(next, moved) => void move(next, moved)}
              onEdit={(category) => {
                setSheet({ categoryId: category.id });
              }}
              onDelete={(category) => {
                setDeletingId(category.id);
              }}
            />
          )}
          <Button
            type="button"
            className="self-start"
            onClick={() => {
              setSheet({ categoryId: null });
            }}
          >
            <Plus aria-hidden="true" />
            {t('add')}
          </Button>
        </SettingsSection>

        <DishesSection
          draft={draft}
          locale={locale}
          shownCategoryId={shownCategoryId}
          onShowCategory={setShownCategoryId}
          setItems={setItems}
          onAdd={(categoryId) => {
            setDish({ dishId: null, categoryId, tab: 'basics' });
          }}
          onEdit={(item, tab = 'basics') => {
            setDish({ dishId: item.id, categoryId: item.categoryId, tab });
          }}
          onDelete={(item) => {
            setDeletingDishId(item.id);
          }}
          onFailure={showFailure}
          onStale={refresh}
        />

        <OptionsSection
          draft={draft}
          locale={locale}
          onAdd={() => {
            setGroup({ groupId: null });
          }}
          onEdit={(target) => {
            setGroup({ groupId: target.id });
          }}
          onDelete={(target) => {
            setDeletingGroupId(target.id);
          }}
        />

        <TranslationsSection
          onEdit={({ of, entity }) => {
            if (of === 'category') setSheet({ categoryId: entity.id });
            else if (of === 'group') setGroup({ groupId: entity.id });
            else setDish({ dishId: entity.id, categoryId: entity.categoryId, tab: 'translations' });
          }}
        />

        <StationsSection draft={draft} locale={locale} onChanged={refresh} />

        <GroupSheet
          target={groupTarget}
          onClose={() => {
            setGroup(null);
          }}
          draft={draft}
          onSaved={(saved) => {
            setGroupInDraft(saved);
            // Its dishes may need their allergens confirmed again.
            void refresh();
          }}
          onConfirmed={setGroupInDraft}
          onDelete={(target) => {
            setGroup(null);
            setDeletingGroupId(target.id);
          }}
          onGone={async () => {
            setGroup(null);
            await refresh();
          }}
        />

        <DeleteGroupDialog
          group={groupToDelete}
          name={groupToDelete ? localizedName(groupToDelete.name, locale, draft.defaultLocale) : ''}
          restaurantId={draft.restaurantId}
          onClose={() => {
            setDeletingGroupId(null);
          }}
          onDeleted={async () => {
            setDeletingGroupId(null);
            await refresh();
          }}
        />

        <CategorySheet
          open={sheetOpen}
          onOpenChange={(open) => {
            if (!open) setSheet(null);
          }}
          category={editing}
          draft={draft}
          locale={locale}
          onSaved={saved}
          onDelete={(category) => {
            setSheet(null);
            setDeletingId(category.id);
          }}
          onGone={async () => {
            setSheet(null);
            await refresh();
          }}
        />

        <DishSheet
          target={dishTarget}
          onClose={() => {
            setDish(null);
          }}
          draft={draft}
          locale={locale}
          timeZone={timeZone}
          onSaved={(item) => {
            setItems((items) => upsertDish(items, item));
            // Show where the dish now is, also when its category changed.
            setShownCategoryId(item.categoryId);
          }}
          onAllergensChanged={(itemId, fields) => {
            setItems((items) =>
              items.map((candidate) =>
                candidate.id === itemId ? { ...candidate, ...fields } : candidate,
              ),
            );
          }}
          onDelete={(item) => {
            setDish(null);
            setDeletingDishId(item.id);
          }}
          onGone={async () => {
            setDish(null);
            await refresh();
          }}
        />

        <DeleteDishDialog
          item={dishToDelete}
          name={dishToDelete ? localizedName(dishToDelete.name, locale, draft.defaultLocale) : ''}
          busy={deletingDish}
          onClose={() => {
            setDeletingDishId(null);
          }}
          onDelete={(item) => void removeDish(item)}
        />

        <DeleteCategoryDialog
          category={categories.find((category) => category.id === deletingId) ?? null}
          categories={categories}
          restaurantId={draft.restaurantId}
          locale={locale}
          defaultLocale={draft.defaultLocale}
          onClose={() => {
            setDeletingId(null);
          }}
          onDeleted={(category) => {
            setDeletingId(null);
            setDraft((current) => ({
              ...current,
              categories: current.categories.filter((candidate) => candidate.id !== category.id),
            }));
            toast({ title: t('deleted', { name: nameOf(category) }), tone: 'success' });
            void refresh();
          }}
          onStale={refresh}
        />
      </div>
    </MenuTranslationProvider>
  );
}
