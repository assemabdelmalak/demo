'use client';

import { ListChecks } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button, useToast } from '@radd/ui';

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
 * The dishes of every category, in menu order (P2-T04.b). Each change is saved at once and the
 * API's answer becomes what the list shows; if someone else changed the menu meanwhile, the
 * editor reloads it. Select mode acts on many dishes at once.
 */
export function DishesSection({
  draft,
  locale,
  setItems,
  onAdd,
  onEdit,
  onDelete,
  onFailure,
  onStale,
}: {
  draft: MenuDraft;
  locale: string;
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
          <div className="flex flex-col gap-6">
            {draft.categories.map((category) => (
              <DishGroup
                key={category.id}
                category={category}
                items={groups.get(category.id) ?? []}
                context={context}
                onAdd={() => {
                  onAdd(category.id);
                }}
              />
            ))}
          </div>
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
