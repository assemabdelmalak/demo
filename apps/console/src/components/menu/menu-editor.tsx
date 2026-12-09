'use client';

import { Plus } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button, useToast } from '@radd/ui';

import { CategoryList } from './category-list';
import { CategorySheet } from './category-sheet';
import { DeleteCategoryDialog } from './delete-category-dialog';
import { StationsSection } from './stations-section';
import { useMenuReload, useReorderCategories } from './use-menu-api';

import { SettingsSection } from '@/components/settings/settings-section';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { type Failure, failureMessage, isCode } from '@/lib/auth-errors';
import { localizedName, type MenuCategory, type MenuDraft } from '@/lib/menu-categories';

type Sheet = { categoryId: string | null } | null;

/**
 * The menu editor (P2-T03): categories in menu order and the kitchen stations. Items arrive with
 * P2-T04. What it shows is the API's draft; every change is saved at once and the answer, or a
 * reload, becomes what it shows next.
 */
export function MenuEditor({ initial }: { initial: MenuDraft }) {
  const t = useTranslations('menu.categories');
  const tErrors = useTranslations('errors');
  const locale = useLocale();
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const [draft, setDraft] = useState(initial);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const reload = useMenuReload(draft.restaurantId);
  const reorder = useReorderCategories(draft.restaurantId);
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
    <div className="flex flex-col gap-6">
      <SettingsSection id="categories" title={t('title')} description={t('hint')}>
        <p className="sr-only" role="status" aria-live="polite">
          {status}
        </p>
        {draft.categories.length === 0 ? (
          <p className="text-small text-muted">{t('empty')}</p>
        ) : (
          <CategoryList
            categories={draft.categories}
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

      <StationsSection draft={draft} locale={locale} onChanged={refresh} />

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

      <DeleteCategoryDialog
        category={find(deletingId)}
        categories={draft.categories}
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
  );
}
