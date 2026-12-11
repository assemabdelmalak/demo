'use client';

import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { type Path, useForm, useWatch } from 'react-hook-form';

import { type DiningAreaInput, type Locale } from '@radd/shared';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  useToast,
} from '@radd/ui';

import { useCreateArea, useDeleteArea, useRenameArea } from './use-tables-api';

import { FailureAlert } from '@/components/auth/form-messages';
import { SubmitButton } from '@/components/auth/submit-button';
import { LocalizedNameFields, shownLocales } from '@/components/menu/localized-name-fields';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { type Failure, isCode } from '@/lib/auth-errors';
import { serverFieldErrors } from '@/lib/restaurant-settings';
import { type AreaForm, areaResolver, areaToForm, type DiningArea } from '@/lib/tables';

export interface TablesRestaurant {
  id: string;
  defaultLocale: Locale;
  enabledLocales: readonly string[];
}

/**
 * Adds an area or renames one (P2-T10.b): a part of the dining room such as Indoor or Terrace,
 * named in the restaurant's languages. The form mounts fresh each time the dialog opens.
 */
export function AreaDialog({
  target,
  restaurant,
  onClose,
  onSaved,
}: {
  /** `{ area: null }` to add one; null when closed. */
  target: { area: DiningArea | null } | null;
  restaurant: TablesRestaurant;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations('tables.area');
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent closeLabel={t('close')}>
        {target ? (
          <AreaFormBody
            key={target.area?.id ?? 'new'}
            area={target.area}
            restaurant={restaurant}
            onSaved={onSaved}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function AreaFormBody({
  area,
  restaurant,
  onSaved,
}: {
  area: DiningArea | null;
  restaurant: TablesRestaurant;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations('tables.area');
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const create = useCreateArea(restaurant.id);
  const rename = useRenameArea(restaurant.id);
  const [failure, setFailure] = useState<Failure | null>(null);
  const resolver = useMemo(
    () => areaResolver(restaurant.defaultLocale),
    [restaurant.defaultLocale],
  );
  const initial = useMemo(() => areaToForm(area), [area]);
  const form = useForm<AreaForm, unknown, DiningAreaInput>({ resolver, defaultValues: initial });
  const {
    control,
    register,
    formState: { errors, isSubmitting },
  } = form;
  const names = useWatch({ control, name: 'name' });
  const locales = shownLocales(restaurant.enabledLocales, initial.name, names);

  const submit = form.handleSubmit(async (input) => {
    setFailure(null);
    const result = area ? await rename({ id: area.id, body: input }) : await create(input);
    if (result.ok) {
      toast({ title: t(area ? 'saved' : 'created'), tone: 'success' });
      await onSaved();
      return;
    }
    if (signedOut(result.failure)) return;
    if (area && isCode(result.failure, 'NOT_FOUND')) {
      toast({ title: t('gone'), tone: 'danger' });
      await onSaved();
      return;
    }
    const fields = serverFieldErrors(result.failure, (path) =>
      path === 'name' ? `name.${restaurant.defaultLocale}` : path,
    );
    for (const [path, type] of Object.entries(fields)) {
      form.setError(path as Path<AreaForm>, { type }, { shouldFocus: true });
    }
    setFailure(result.failure);
  });

  return (
    <>
      <DialogTitle>{area ? t('editTitle') : t('newTitle')}</DialogTitle>
      <DialogDescription>{t('hint')}</DialogDescription>
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
        <FailureAlert failure={failure} />
        <LocalizedNameFields
          locales={locales}
          defaultLocale={restaurant.defaultLocale}
          requireDefault={false}
          register={register}
          errors={errors}
          label={(language) => t('name', { language })}
          messageField="areaName"
        />
        <div className="flex flex-wrap items-center gap-2">
          <SubmitButton pending={isSubmitting}>{t(area ? 'save' : 'create')}</SubmitButton>
          <DialogClose asChild>
            <Button type="button" variant="secondary">
              {t('cancel')}
            </Button>
          </DialogClose>
        </div>
      </form>
    </>
  );
}

/** Deletes an area; its tables stay on the floor, without an area. */
export function DeleteAreaDialog({
  area,
  name,
  restaurantId,
  onClose,
  onDeleted,
}: {
  /** Null when closed. */
  area: DiningArea | null;
  name: string;
  restaurantId: string;
  onClose: () => void;
  onDeleted: () => Promise<void>;
}) {
  return (
    <AlertDialog
      open={area !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent>
        {area ? (
          <DeleteAreaBody
            key={area.id}
            area={area}
            name={name}
            restaurantId={restaurantId}
            onDeleted={onDeleted}
          />
        ) : null}
      </AlertDialogContent>
    </AlertDialog>
  );
}

function DeleteAreaBody({
  area,
  name,
  restaurantId,
  onDeleted,
}: {
  area: DiningArea;
  name: string;
  restaurantId: string;
  onDeleted: () => Promise<void>;
}) {
  const t = useTranslations('tables.area');
  const tCommon = useTranslations('auth.common');
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const remove = useDeleteArea(restaurantId);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  const confirm = async () => {
    if (pending) return;
    setPending(true);
    setFailure(null);
    const result = await remove(area.id);
    setPending(false);
    // Already deleted by someone else: the owner's wish is met all the same.
    if (result.ok || isCode(result.failure, 'NOT_FOUND')) {
      toast({ title: t('deleted'), tone: 'success' });
      await onDeleted();
      return;
    }
    if (signedOut(result.failure)) return;
    setFailure(result.failure);
  };

  return (
    <>
      <AlertDialogTitle>{t('deleteTitle', { name })}</AlertDialogTitle>
      <AlertDialogDescription>
        {area.tableCount > 0 ? t('deleteUsed', { count: area.tableCount }) : t('deleteEmpty')}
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
    </>
  );
}
