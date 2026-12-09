'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Field,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@radd/ui';

import { localizedName, type MenuCategory } from '@/lib/menu-categories';
import { type MenuItem } from '@/lib/menu-items';

export type BulkAction = 'hide' | 'show' | '86' | 'un86';

/**
 * What can be done to the selected dishes at once (P2-T04.b): hide or show them, mark them sold
 * out or available, move them to another category. It stays at the bottom of the screen while
 * the owner scrolls and selects.
 */
export function DishBulkBar({
  count,
  busy,
  onAction,
  onMove,
  onClear,
}: {
  count: number;
  busy: boolean;
  onAction: (action: BulkAction) => void;
  onMove: () => void;
  onClear: () => void;
}) {
  const t = useTranslations('menu.bulk');
  return (
    <div
      role="region"
      aria-label={t('label')}
      className="sticky bottom-2 z-20 flex flex-col gap-2 rounded-card border border-border bg-surface p-3 shadow-lg"
    >
      <p className="text-small font-semibold" aria-live="polite">
        {t('selected', { count })}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={() => {
            onAction('hide');
          }}
        >
          {t('hide')}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={() => {
            onAction('show');
          }}
        >
          {t('show')}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={() => {
            onAction('86');
          }}
        >
          {t('soldOut')}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={() => {
            onAction('un86');
          }}
        >
          {t('available')}
        </Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={onMove}>
          {t('move')}
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={onClear}>
          {t('clear')}
        </Button>
      </div>
    </div>
  );
}

/** Choosing the category the selected dishes move to; they go at its end, in menu order. */
export function MoveDishesDialog({
  open,
  count,
  categories,
  locale,
  defaultLocale,
  busy,
  onClose,
  onMove,
}: {
  open: boolean;
  count: number;
  categories: readonly MenuCategory[];
  locale: string;
  defaultLocale: string;
  busy: boolean;
  onClose: () => void;
  onMove: (categoryId: string) => void;
}) {
  const t = useTranslations('menu.bulk');
  const [target, setTarget] = useState('');
  const [missing, setMissing] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setTarget('');
          setMissing(false);
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogTitle>{t('moveTitle', { count })}</DialogTitle>
        <DialogDescription>{t('moveHint')}</DialogDescription>
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!target) {
              setMissing(true);
              return;
            }
            onMove(target);
          }}
        >
          <Field label={t('moveTo')} error={missing ? t('chooseCategory') : undefined}>
            {(wiring) => (
              <Select
                value={target}
                onValueChange={(value) => {
                  setTarget(value);
                  setMissing(false);
                }}
              >
                <SelectTrigger {...wiring}>
                  <SelectValue placeholder={t('choose')} />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((category) => (
                    <SelectItem key={category.id} value={category.id}>
                      {localizedName(category.name, locale, defaultLocale)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {t('confirmMove')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** "Delete Hummus?": a deleted dish leaves the menu at the next publish; orders keep it. */
export function DeleteDishDialog({
  item,
  name,
  busy,
  onClose,
  onDelete,
}: {
  item: MenuItem | null;
  name: string;
  busy: boolean;
  onClose: () => void;
  onDelete: (item: MenuItem) => void;
}) {
  const t = useTranslations('menu.deleteDish');
  return (
    <AlertDialog
      open={item !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent>
        <AlertDialogTitle>{t('title', { name })}</AlertDialogTitle>
        <AlertDialogDescription>{t('description')}</AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
          <Button
            type="button"
            variant="danger"
            disabled={busy}
            onClick={() => {
              if (item) onDelete(item);
            }}
          >
            {t('delete')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
