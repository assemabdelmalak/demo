'use client';

import { useLocale, useTranslations } from 'next-intl';

import {
  Alert,
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  Button,
} from '@radd/ui';

import { type DraftCategory, type ReviewRules } from '@/lib/import-review';
import { localizedName } from '@/lib/menu-categories';

/**
 * The way from the draft to the menu (P6-T03.c, ADR-078), at the review's summary: how many dishes were
 * accepted, or which categories need a name before those can be added.
 */
export function AddToMenu({
  accepted,
  pending,
  unnamed,
  rules,
  onName,
  onAdd,
}: {
  accepted: number;
  pending: number;
  /** Categories with an accepted dish and no name in the restaurant's first language. */
  unnamed: readonly DraftCategory[];
  rules: ReviewRules;
  onName: (category: DraftCategory) => void;
  onAdd: () => void;
}) {
  const t = useTranslations('imports.review');
  const tLanguage = useTranslations('contentLanguage');
  const locale = useLocale();
  if (accepted === 0) {
    return pending === 0 ? <Alert tone="info">{t('add.none')}</Alert> : null;
  }
  if (unnamed.length > 0) {
    return (
      <Alert tone="info">
        <p>
          {t('add.needsNames', {
            count: unnamed.length,
            language: tLanguage(rules.defaultLocale),
          })}
        </p>
        <ul className="mt-2 flex flex-wrap gap-2">
          {unnamed.map((category) => (
            <li key={category.id}>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  onName(category);
                }}
              >
                {t('actionFor', {
                  action: t('add.name'),
                  name: localizedName(category.name, locale, rules.defaultLocale) || t('noHeading'),
                })}
              </Button>
            </li>
          ))}
        </ul>
      </Alert>
    );
  }
  const button = (
    <Button
      className="self-start"
      variant={pending === 0 ? 'primary' : 'secondary'}
      onClick={onAdd}
    >
      {t('add.action', { count: accepted })}
    </Button>
  );
  return pending > 0 ? (
    button
  ) : (
    <Alert tone="success">
      <p className="mb-2">{t('allDone')}</p>
      {button}
    </Alert>
  );
}

/** Asks once, since the import ends with it. */
export function AddToMenuDialog({
  open,
  onOpenChange,
  accepted,
  pending,
  saving,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accepted: number;
  pending: number;
  saving: boolean;
  onConfirm: () => void;
}) {
  const t = useTranslations('imports.review');
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogTitle>{t('add.title', { count: accepted })}</AlertDialogTitle>
        <AlertDialogDescription>
          {pending > 0 ? `${t('add.pending', { count: pending })} ` : null}
          {t('add.description')}
        </AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('add.cancel')}</AlertDialogCancel>
          <Button
            aria-disabled={saving}
            onClick={() => {
              if (!saving) onConfirm();
            }}
          >
            {t(saving ? 'add.adding' : 'add.confirm')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
