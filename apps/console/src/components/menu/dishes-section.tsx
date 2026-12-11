'use client';

import { ListChecks, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button, Tabs, TabsContent, TabsList, TabsTrigger, useToast } from '@radd/ui';

import { type BulkAction, DishBulkBar, MoveDishesDialog } from './dish-actions';
import { DishGroup, type DishListContext } from './dish-list';
import {
  useBulkItems,
  useReorderItems,
  useSetItemAvailability,
  useUpdateItem,
} from './use-menu-api';

import { SettingsSection } from '@/components/settings/settings-section';
import { type Failure, isCode } from '@/lib/auth-errors';
import { localizedName, type MenuDraft } from '@/lib/menu-categories';
import {
  applyBulk,
  dishesByCategory,
  type DishTab,
  type MenuItem,
  replaceCategoryDishes,
  upsertDish,
} from '@/lib/menu-items';

/**
 * The dishes of one category at a time, in menu order (P2-T04.b; the owner chose this over one
 * long list of every category). Chips above the list pick the category; each says how many
 * dishes it has and whether any needs its allergens reviewed, so nothing is hidden by showing one
 * category. Each change is saved at once and the API's answer becomes what the list shows; if
 * someone else changed the menu meanwhile, the editor reloads it. Select mode acts on many
 * dishes of the shown category at once.
 */
export function DishesSection({
  draft,
  locale,
  shownCategoryId,
  onShowCategory,
  setItems,
  onAdd,
  onEdit,
  onDelete,
  onFailure,
  onStale,
}: {
  draft: MenuDraft;
  locale: string;
  /** The category whose dishes are shown; the first one when null or gone. */
  shownCategoryId: string | null;
  onShowCategory: (categoryId: string) => void;
  setItems: (update: (items: MenuItem[]) => MenuItem[]) => void;
  onAdd: (categoryId: string) => void;
  onEdit: (item: MenuItem, tab?: DishTab) => void;
  onDelete: (item: MenuItem) => void;
  onFailure: (failure: Failure) => void;
  /** Someone else changed the menu: reload it. */
  onStale: () => Promise<void>;
}) {
  const t = useTranslations('menu.dishes');
  const tBulk = useTranslations('menu.bulk');
  const { toast } = useToast();
  const rid = draft.restaurantId;
  const reorder = useReorderItems(rid);
  const setAvailability = useSetItemAvailability(rid);
  const update = useUpdateItem(rid);
  const bulk = useBulkItems(rid);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [moving, setMoving] = useState(false);
  const groups = dishesByCategory(draft.items);
  const shown =
    draft.categories.find((category) => category.id === shownCategoryId) ?? draft.categories[0];
  const nameOf = (item: MenuItem) => localizedName(item.name, locale, draft.defaultLocale);

  // A dish that no longer exists (or the menu changed under the owner): show the menu as it is.
  const failed = async (failure: Failure) => {
    if (isCode(failure, 'NOT_FOUND') || isCode(failure, 'ORDER_OUT_OF_DATE')) await onStale();
    onFailure(failure);
  };

  const context: DishListContext = {
    enabledLocales: draft.enabledLocales,
    locale,
    defaultLocale: draft.defaultLocale,
    currency: draft.baseCurrency,
    busy,
    selecting,
    selected,
    onSelect: (ids, on) => {
      setSelected((current) => {
        const next = new Set(current);
        for (const id of ids) {
          if (on) next.add(id);
          else next.delete(id);
        }
        return next;
      });
    },
    onMove: (categoryId, next, moved) => {
      void (async () => {
        const previous = groups.get(categoryId) ?? [];
        setItems((items) => replaceCategoryDishes(items, categoryId, next));
        setBusy(true);
        const result = await reorder({ categoryId, ids: next.map((item) => item.id) });
        setBusy(false);
        if (result.ok) {
          setItems((items) => replaceCategoryDishes(items, categoryId, result.data.items));
          const position = result.data.items.findIndex((item) => item.id === moved.id) + 1;
          setStatus(t('moved', { name: nameOf(moved), position, total: next.length }));
          return;
        }
        setItems((items) => replaceCategoryDishes(items, categoryId, previous));
        await failed(result.failure);
      })();
    },
    onEdit,
    onDelete,
    onAvailability: (item, isAvailable) => {
      void (async () => {
        setItems((items) => upsertDish(items, { ...item, isAvailable }));
        setBusy(true);
        const result = await setAvailability({ id: item.id, isAvailable });
        setBusy(false);
        if (result.ok) {
          setItems((items) => upsertDish(items, result.data));
          const name = nameOf(item);
          setStatus(isAvailable ? t('nowAvailable', { name }) : t('nowSoldOut', { name }));
          return;
        }
        setItems((items) => upsertDish(items, item));
        await failed(result.failure);
      })();
    },
    onQuickSave: async (item, patch) => {
      setBusy(true);
      const result = await update({ id: item.id, body: patch });
      setBusy(false);
      if (result.ok) {
        setItems((items) => upsertDish(items, result.data));
        toast({ title: t('quickSaved'), tone: 'success' });
        return true;
      }
      await failed(result.failure);
      return false;
    },
  };

  // In menu order, which a move keeps at the end of the new category.
  const ids = draft.items.filter((item) => selected.has(item.id)).map((item) => item.id);
  const runBulk = async (action: BulkAction | 'move', categoryId?: string) => {
    setBusy(true);
    const result = await bulk({ ids, action, ...(categoryId ? { categoryId } : {}) });
    setBusy(false);
    if (result.ok) {
      setItems((items) => applyBulk(items, result.data.items, action === 'move'));
      toast({
        title: tBulk(`done.${action}`, { count: result.data.items.length }),
        tone: 'success',
      });
      setSelected(new Set());
      setMoving(false);
      return;
    }
    setMoving(false);
    await failed(result.failure);
  };

  return (
    <SettingsSection id="dishes" title={t('title')} description={t('hint')}>
      <p className="sr-only" role="status" aria-live="polite">
        {status}
      </p>
      {draft.categories.length === 0 ? (
        <p className="text-small text-muted">{t('noCategories')}</p>
      ) : (
        <>
          {draft.items.length > 0 ? (
            <Button
              type="button"
              variant="secondary"
              className="self-start"
              aria-pressed={selecting}
              onClick={() => {
                setSelecting((current) => !current);
                setSelected(new Set());
              }}
            >
              <ListChecks aria-hidden="true" />
              {selecting ? t('doneSelecting') : t('select')}
            </Button>
          ) : null}
          <Tabs
            value={shown?.id ?? ''}
            onValueChange={(categoryId) => {
              // A selection is for the dishes on screen: switching category starts afresh.
              setSelected(new Set());
              onShowCategory(categoryId);
            }}
          >
            {/* Positioned, so the chips' screen-reader labels (absolutely placed) scroll with the
                row instead of widening the page. */}
            <TabsList
              aria-label={t('chooseCategory')}
              className="relative -mx-1 flex w-full justify-start gap-2 overflow-x-auto border-0 px-1 py-1"
            >
              {draft.categories.map((category) => {
                const dishes = groups.get(category.id) ?? [];
                const review = dishes.some((item) => item.allergensNeedReview);
                return (
                  <TabsTrigger
                    key={category.id}
                    value={category.id}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-chip border border-border px-4 text-ink hover:bg-line/40 data-[state=active]:border-primary data-[state=active]:bg-primary data-[state=active]:text-on-primary data-[state=active]:hover:bg-primary-hover"
                  >
                    <bdi>{localizedName(category.name, locale, draft.defaultLocale)}</bdi>
                    <span aria-hidden="true" className="font-normal">
                      {dishes.length}
                    </span>
                    <span className="sr-only">, {t('count', { count: dishes.length })}</span>
                    {review ? (
                      <>
                        <TriangleAlert aria-hidden="true" className="size-4" />
                        <span className="sr-only">, {t('needsReview')}</span>
                      </>
                    ) : null}
                  </TabsTrigger>
                );
              })}
            </TabsList>
            {draft.categories.map((category) => (
              <TabsContent key={category.id} value={category.id}>
                <DishGroup
                  category={category}
                  items={groups.get(category.id) ?? []}
                  context={context}
                  onAdd={() => {
                    onAdd(category.id);
                  }}
                />
              </TabsContent>
            ))}
          </Tabs>
          {selecting && selected.size > 0 ? (
            <DishBulkBar
              count={selected.size}
              busy={busy}
              onAction={(action) => void runBulk(action)}
              onMove={() => {
                setMoving(true);
              }}
              onClear={() => {
                setSelected(new Set());
              }}
            />
          ) : null}
          <MoveDishesDialog
            open={moving}
            count={selected.size}
            categories={draft.categories}
            locale={locale}
            defaultLocale={draft.defaultLocale}
            busy={busy}
            onClose={() => {
              setMoving(false);
            }}
            onMove={(categoryId) => void runBulk('move', categoryId)}
          />
        </>
      )}
    </SettingsSection>
  );
}
