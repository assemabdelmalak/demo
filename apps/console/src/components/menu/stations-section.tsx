'use client';

import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { type Path, useForm, useWatch } from 'react-hook-form';

import { type KitchenStationInput } from '@radd/shared';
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

import { LocalizedNameFields, shownLocales } from './localized-name-fields';
import { useCreateStation, useDeleteStation, useRenameStation } from './use-menu-api';

import { FailureAlert } from '@/components/auth/form-messages';
import { SubmitButton } from '@/components/auth/submit-button';
import { SettingsSection } from '@/components/settings/settings-section';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { type Failure, isCode } from '@/lib/auth-errors';
import {
  type KitchenStation,
  localizedName,
  type MenuDraft,
  type StationForm,
  stationResolver,
  stationToForm,
} from '@/lib/menu-categories';
import { serverFieldErrors } from '@/lib/restaurant-settings';

type Editing = { station: KitchenStation | null } | null;

/**
 * Kitchen stations (P2-T03): where a category's dishes are sent on the kitchen screen, such as
 * Grill or Bar. Deleting one leaves its categories and dishes without a station; the confirmation
 * says how many first.
 */
export function StationsSection({
  draft,
  locale,
  onChanged,
}: {
  draft: MenuDraft;
  locale: string;
  /** Reloads the menu: a station's change shows in the categories that use it. */
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('menu.stations');
  const [editing, setEditing] = useState<Editing>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const deleting = draft.kitchenStations.find((station) => station.id === deletingId) ?? null;
  const nameOf = (station: KitchenStation) =>
    localizedName(station.name, locale, draft.defaultLocale);
  // Dishes follow their category's station; only those set on their own are counted apart.
  const usage = (station: KitchenStation) =>
    station.itemCount > 0
      ? `${t('usage', { categories: station.categoryCount })} · ${t('usageDishes', { dishes: station.itemCount })}`
      : t('usage', { categories: station.categoryCount });

  return (
    <SettingsSection id="stations" title={t('title')} description={t('hint')}>
      {draft.kitchenStations.length === 0 ? (
        <p className="text-small text-muted">{t('empty')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {draft.kitchenStations.map((station) => (
            <li key={station.id} className="flex items-center gap-2 py-2">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-semibold">{nameOf(station)}</span>
                <span className="text-caption text-muted">{usage(station)}</span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t('rename', { name: nameOf(station) })}
                onClick={() => {
                  setEditing({ station });
                }}
              >
                <Pencil aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t('delete', { name: nameOf(station) })}
                onClick={() => {
                  setDeletingId(station.id);
                }}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button
        type="button"
        variant="secondary"
        className="self-start"
        onClick={() => {
          setEditing({ station: null });
        }}
      >
        <Plus aria-hidden="true" />
        {t('add')}
      </Button>

      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      >
        <DialogContent closeLabel={t('close')}>
          {editing ? (
            <StationFormBody
              key={editing.station?.id ?? 'new'}
              station={editing.station}
              draft={draft}
              onSaved={async () => {
                setEditing(null);
                await onChanged();
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeletingId(null);
        }}
      >
        <AlertDialogContent>
          {deleting ? (
            <DeleteStationBody
              key={deleting.id}
              station={deleting}
              name={nameOf(deleting)}
              usage={usage(deleting)}
              restaurantId={draft.restaurantId}
              onDeleted={async () => {
                setDeletingId(null);
                await onChanged();
              }}
            />
          ) : null}
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  );
}

function StationFormBody({
  station,
  draft,
  onSaved,
}: {
  station: KitchenStation | null;
  draft: MenuDraft;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations('menu.stations');
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const create = useCreateStation(draft.restaurantId);
  const rename = useRenameStation(draft.restaurantId);
  const [failure, setFailure] = useState<Failure | null>(null);
  const resolver = useMemo(() => stationResolver(draft.defaultLocale), [draft.defaultLocale]);
  const initial = useMemo(() => stationToForm(station), [station]);
  const form = useForm<StationForm, unknown, KitchenStationInput>({
    resolver,
    defaultValues: initial,
  });
  const {
    control,
    register,
    formState: { errors, isSubmitting },
  } = form;
  const names = useWatch({ control, name: 'name' });
  const locales = shownLocales(draft.enabledLocales, initial.name, names);

  const submit = form.handleSubmit(async (input) => {
    setFailure(null);
    const result = station ? await rename({ id: station.id, body: input }) : await create(input);
    if (result.ok) {
      toast({ title: t(station ? 'saved' : 'created'), tone: 'success' });
      await onSaved();
      return;
    }
    if (signedOut(result.failure)) return;
    if (station && isCode(result.failure, 'NOT_FOUND')) {
      toast({ title: t('gone'), tone: 'danger' });
      await onSaved();
      return;
    }
    for (const [path, type] of Object.entries(serverFieldErrors(result.failure))) {
      form.setError(path as Path<StationForm>, { type }, { shouldFocus: true });
    }
    setFailure(result.failure);
  });

  return (
    <>
      <DialogTitle>{station ? t('editTitle') : t('newTitle')}</DialogTitle>
      <DialogDescription>{t('dialogHint')}</DialogDescription>
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
        <FailureAlert failure={failure} />
        <LocalizedNameFields
          locales={locales}
          defaultLocale={draft.defaultLocale}
          requireDefault={false}
          register={register}
          errors={errors}
          label={(language) => t('name', { language })}
          messageField="stationName"
        />
        <div className="flex flex-wrap items-center gap-2">
          <SubmitButton pending={isSubmitting}>{t(station ? 'save' : 'create')}</SubmitButton>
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

function DeleteStationBody({
  station,
  name,
  usage,
  restaurantId,
  onDeleted,
}: {
  station: KitchenStation;
  name: string;
  /** "2 categories · 1 dish set on its own". */
  usage: string;
  restaurantId: string;
  onDeleted: () => Promise<void>;
}) {
  const t = useTranslations('menu.stations');
  const tCommon = useTranslations('auth.common');
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const remove = useDeleteStation(restaurantId);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const used = station.categoryCount > 0 || station.itemCount > 0;

  const confirm = async () => {
    if (pending) return;
    setPending(true);
    setFailure(null);
    const result = await remove(station.id);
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
        {used ? t('deleteUsed', { usage }) : t('deleteUnused')}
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
