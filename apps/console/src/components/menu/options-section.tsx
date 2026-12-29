'use client';

import { Pencil, Plus, Trash2, TriangleAlert } from 'lucide-react';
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
  useToast,
} from '@radd/ui';

import { useDeleteGroup } from './use-menu-api';

import { FailureAlert } from '@/components/auth/form-messages';
import { SettingsSection } from '@/components/settings/settings-section';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { MachineMark } from '@/components/translation/machine-mark';
import { type Failure, isCode } from '@/lib/auth-errors';
import { localizedName, type MenuDraft } from '@/lib/menu-categories';
import { groupRule, type ModifierGroup, unconfirmedOptions } from '@/lib/modifier-groups';
import { localesToCheck } from '@/lib/translations';

/**
 * Groups of options (P2-T05): choices a diner makes for a dish, such as a side or an extra, made
 * once and added to any dish from its drawer. A group whose options' allergen impact is not
 * confirmed says so, as dishes say "Allergens need review".
 */
export function OptionsSection({
  draft,
  locale,
  onAdd,
  onEdit,
  onDelete,
}: {
  draft: MenuDraft;
  locale: string;
  onAdd: () => void;
  onEdit: (group: ModifierGroup) => void;
  onDelete: (group: ModifierGroup) => void;
}) {
  const t = useTranslations('menu.options');
  const nameOf = (group: ModifierGroup) => localizedName(group.name, locale, draft.defaultLocale);

  return (
    <SettingsSection id="options" title={t('title')} description={t('hint')}>
      {draft.modifierGroups.length === 0 ? (
        <p className="text-small text-muted">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {draft.modifierGroups.map((group) => {
            const rule = groupRule(group.minSelect, group.maxSelect);
            const unconfirmed = unconfirmedOptions(group).length;
            return (
              <li key={group.id} className="flex items-center gap-2 py-2">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate font-semibold">
                    <bdi>{nameOf(group)}</bdi>
                  </span>
                  <span className="text-caption text-muted">
                    {t(`rule.${rule.key}`, rule.values)} ·{' '}
                    {t('optionCount', { count: group.options.length })} ·{' '}
                    {t('dishCount', { count: group.itemCount })}
                  </span>
                  {localesToCheck(group, draft.enabledLocales).length > 0 ? <MachineMark /> : null}
                  {unconfirmed > 0 ? (
                    <span className="inline-flex items-center gap-1 text-caption font-semibold text-danger-text">
                      <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" />
                      {t('unconfirmed', { count: unconfirmed })}
                    </span>
                  ) : null}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('edit', { name: nameOf(group) })}
                  onClick={() => {
                    onEdit(group);
                  }}
                >
                  <Pencil aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('delete', { name: nameOf(group) })}
                  onClick={() => {
                    onDelete(group);
                  }}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <Button type="button" variant="secondary" className="self-start" onClick={onAdd}>
        <Plus aria-hidden="true" />
        {t('add')}
      </Button>
    </SettingsSection>
  );
}

/**
 * Deleting a group takes it off its dishes, whose allergens then need confirming again; the
 * confirmation says how many first.
 */
export function DeleteGroupDialog({
  group,
  name,
  restaurantId,
  onClose,
  onDeleted,
}: {
  group: ModifierGroup | null;
  name: string;
  restaurantId: string;
  onClose: () => void;
  onDeleted: () => Promise<void>;
}) {
  const t = useTranslations('menu.options');
  const tCommon = useTranslations('auth.common');
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const remove = useDeleteGroup(restaurantId);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  const confirm = async () => {
    if (!group || pending) return;
    setPending(true);
    setFailure(null);
    const result = await remove(group.id);
    setPending(false);
    // Already deleted by someone else: the owner's wish is met all the same.
    if (result.ok || isCode(result.failure, 'NOT_FOUND')) {
      toast({ title: t('deleted', { name }), tone: 'success' });
      await onDeleted();
      return;
    }
    if (signedOut(result.failure)) return;
    setFailure(result.failure);
  };

  return (
    <AlertDialog
      open={group !== null}
      onOpenChange={(open) => {
        if (!open) {
          setFailure(null);
          onClose();
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogTitle>{t('deleteTitle', { name })}</AlertDialogTitle>
        <AlertDialogDescription>
          {group && group.itemCount > 0
            ? t('deleteUsed', { count: group.itemCount })
            : t('deleteUnused')}
        </AlertDialogDescription>
        <FailureAlert failure={failure} />
        <AlertDialogFooter>
          <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
          <Button
            type="button"
            variant="danger"
            aria-disabled={pending}
            onClick={() => void confirm()}
          >
            {pending ? tCommon('working') : t('confirmDelete')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
