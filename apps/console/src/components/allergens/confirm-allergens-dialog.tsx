'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';

import { allergenName, type Locale } from '@radd/shared';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AllergenStatusIcon,
  Button,
  Checkbox,
  Label,
  useToast,
} from '@radd/ui';

import { useConfirmDishAllergens } from './use-allergens-api';

import { FailureAlert } from '@/components/auth/form-messages';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { byStatus, consoleLocale, type DishAllergens } from '@/lib/allergens';
import { type Failure, isCode } from '@/lib/auth-errors';
import { localizedName } from '@/lib/menu-categories';

/**
 * The owner vouches for all 14 statuses of one dish at once, after reading them back and ticking
 * the statement (ALLERGEN_SAFETY §3.3). It sends the fingerprint of the dish as shown, so a dish
 * that changed since is refused (`409 ALLERGENS_CHANGED`) and shown again as it is now.
 */
export function ConfirmAllergensDialog({
  dish,
  restaurantId,
  defaultLocale,
  onClose,
  onConfirmed,
  onStale,
}: {
  /** The dish as saved, as the screen shows it; null closes the dialog. */
  dish: DishAllergens | null;
  restaurantId: string;
  defaultLocale: Locale;
  onClose: () => void;
  onConfirmed: (dish: DishAllergens) => void;
  /** The dish changed or went meanwhile: the screen reloads it. */
  onStale: (itemId: string) => Promise<void>;
}) {
  const t = useTranslations('allergens');
  const tCommon = useTranslations('auth.common');
  const uiLanguage = useLocale();
  const locale = consoleLocale(uiLanguage);
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const confirm = useConfirmDishAllergens(restaurantId);
  const [agreed, setAgreed] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const id = useId();
  const name = dish ? localizedName(dish.name, uiLanguage, defaultLocale) : '';
  const list = new Intl.ListFormat(locale, { type: 'conjunction' });

  const reset = () => {
    setAgreed(false);
    setFailure(null);
  };

  const submit = async () => {
    if (!dish || pending || !agreed) return;
    setPending(true);
    setFailure(null);
    const result = await confirm({ id: dish.itemId, basisHash: dish.basisHash });
    setPending(false);
    if (result.ok) {
      toast({ title: t('confirmedToast', { name }), tone: 'success' });
      reset();
      onConfirmed(result.data);
      return;
    }
    if (signedOut(result.failure)) return;
    if (
      isCode(result.failure, 'ALLERGENS_CHANGED') ||
      isCode(result.failure, 'ALLERGENS_INCOMPLETE') ||
      isCode(result.failure, 'NOT_FOUND')
    ) {
      toast({ title: t('changedToast'), tone: 'danger' });
      reset();
      await onStale(dish.itemId);
      return;
    }
    setFailure(result.failure);
  };

  return (
    <AlertDialog
      open={dish !== null}
      onOpenChange={(open) => {
        if (!open) {
          reset();
          onClose();
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogTitle>{t('confirmTitle', { name })}</AlertDialogTitle>
        <AlertDialogDescription>{t('confirmIntro')}</AlertDialogDescription>
        {dish ? (
          <ul className="flex flex-col gap-2 text-small">
            {byStatus(dish).map((group) => (
              <li key={group.status} className="flex items-start gap-2">
                <AllergenStatusIcon status={group.status} className="mt-0.5 size-5 shrink-0" />
                <span>
                  {t('confirmGroup', {
                    status: t(`status.${group.status}`),
                    allergens: list.format(
                      group.allergens.map((code) => allergenName(code, locale)),
                    ),
                  })}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex items-start gap-3">
          <Checkbox
            id={`${id}-agree`}
            className="mt-0.5"
            checked={agreed}
            onCheckedChange={(checked) => {
              setAgreed(checked === true);
            }}
          />
          <Label htmlFor={`${id}-agree`} className="font-normal">
            {t('confirmStatement')}
          </Label>
        </div>
        <FailureAlert failure={failure} />
        <AlertDialogFooter>
          <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
          <Button
            type="button"
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            aria-disabled={!agreed || pending}
            onClick={() => void submit()}
          >
            {pending ? tCommon('working') : t('confirmAction')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
