'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import {
  Alert,
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  Button,
  Field,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@radd/ui';

import { useDeleteCategory } from './use-menu-api';

import { FailureAlert } from '@/components/auth/form-messages';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { type Failure, isCode } from '@/lib/auth-errors';
import { localizedName, type MenuCategory, moveTargets } from '@/lib/menu-categories';

/**
 * Deletes a category (P2-T03). One with dishes cannot simply go: the owner picks another
 * category to take them, at its end, in their order. If dishes arrived meanwhile the API says
 * so, the editor reloads, and this dialog shows the new count.
 */
export function DeleteCategoryDialog({
  category,
  categories,
  restaurantId,
  locale,
  defaultLocale,
  onClose,
  onDeleted,
  onStale,
}: {
  /** The category to delete; null when the dialog is closed. */
  category: MenuCategory | null;
  categories: readonly MenuCategory[];
  restaurantId: string;
  locale: string;
  defaultLocale: string;
  onClose: () => void;
  onDeleted: (category: MenuCategory) => void;
  /** Reloads the menu, when the category changed under the owner. */
  onStale: () => Promise<void>;
}) {
  return (
    <AlertDialog
      open={category !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent>
        {category ? (
          <DeleteBody
            key={category.id}
            category={category}
            categories={categories}
            restaurantId={restaurantId}
            locale={locale}
            defaultLocale={defaultLocale}
            onDeleted={onDeleted}
            onStale={onStale}
          />
        ) : null}
      </AlertDialogContent>
    </AlertDialog>
  );
}

function DeleteBody({
  category,
  categories,
  restaurantId,
  locale,
  defaultLocale,
  onDeleted,
  onStale,
}: {
  category: MenuCategory;
  categories: readonly MenuCategory[];
  restaurantId: string;
  locale: string;
  defaultLocale: string;
  onDeleted: (category: MenuCategory) => void;
  onStale: () => Promise<void>;
}) {
  const t = useTranslations('menu.deleteCategory');
  const tCommon = useTranslations('auth.common');
  const signedOut = useSignedOutRedirect();
  const remove = useDeleteCategory(restaurantId);
  const [target, setTarget] = useState('');
  const [missingTarget, setMissingTarget] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const name = localizedName(category.name, locale, defaultLocale);
  const hasDishes = category.itemCount > 0;
  const targets = moveTargets(categories, category.id);
  const blocked = hasDishes && targets.length === 0;

  const confirm = async () => {
    if (pending || blocked) return;
    if (hasDishes && target === '') {
      setMissingTarget(true);
      return;
    }
    setPending(true);
    setFailure(null);
    const result = await remove({ id: category.id, ...(hasDishes ? { moveItemsTo: target } : {}) });
    setPending(false);
    // Already deleted by someone else: the owner's wish is met all the same.
    if (result.ok || isCode(result.failure, 'NOT_FOUND')) {
      onDeleted(category);
      return;
    }
    if (signedOut(result.failure)) return;
    if (isCode(result.failure, 'CATEGORY_NOT_EMPTY')) await onStale();
    setFailure(result.failure);
  };

  return (
    <>
      <AlertDialogTitle>{t('title', { name })}</AlertDialogTitle>
      <AlertDialogDescription>
        {hasDishes ? t('hasDishes', { count: category.itemCount }) : t('empty')}
      </AlertDialogDescription>
      <FailureAlert failure={failure} />
      {blocked ? <Alert tone="info">{t('noTarget')}</Alert> : null}
      {hasDishes && !blocked ? (
        <Field label={t('moveTo')} error={missingTarget ? t('chooseTarget') : undefined}>
          {(wiring) => (
            <Select
              value={target === '' ? undefined : target}
              onValueChange={(value) => {
                setTarget(value);
                setMissingTarget(false);
              }}
            >
              <SelectTrigger {...wiring}>
                <SelectValue placeholder={t('choose')} />
              </SelectTrigger>
              <SelectContent>
                {targets.map((other) => (
                  <SelectItem key={other.id} value={other.id}>
                    {localizedName(other.name, locale, defaultLocale)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
      ) : null}
      <AlertDialogFooter>
        <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
        <Button
          type="button"
          variant="danger"
          aria-disabled={pending || blocked}
          onClick={() => void confirm()}
        >
          {pending ? tCommon('working') : hasDishes ? t('moveAndDelete') : t('delete')}
        </Button>
      </AlertDialogFooter>
    </>
  );
}
