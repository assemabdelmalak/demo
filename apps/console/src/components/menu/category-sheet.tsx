'use client';

import { Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Controller, type Path, useForm, useWatch } from 'react-hook-form';

import {
  Button,
  Field,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
  useToast,
} from '@radd/ui';

import { LocalizedNameFields, shownLocales } from './localized-name-fields';
import { ScheduleEditor } from './schedule-editor';
import { useCreateCategory, useUpdateCategory } from './use-menu-api';

import { FailureAlert } from '@/components/auth/form-messages';
import { SubmitButton } from '@/components/auth/submit-button';
import { ChoiceField, SwitchField } from '@/components/settings/settings-section';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { TranslateMissing } from '@/components/translation/translate-missing';
import { TranslationNotes } from '@/components/translation/translation-notes';
import { useRebasedForm } from '@/components/translation/use-rebased-form';
import {
  useGuardedClose,
  useReportChanges,
  useUnsavedChanges,
} from '@/components/unsaved/unsaved-changes';
import { type Failure, isCode } from '@/lib/auth-errors';
import {
  type CategoryForm,
  type CategoryInput,
  categoryPath,
  categoryResolver,
  categoryToForm,
  localizedName,
  type MenuCategory,
  type MenuDraft,
  newScheduleWindow,
} from '@/lib/menu-categories';
import { serverFieldErrors } from '@/lib/restaurant-settings';

/** Radix Select keeps an empty value for "nothing chosen", so "no station" has its own. */
const NO_STATION = 'none';

/**
 * Adds a category or edits one (P2-T03): its name in each language, whether diners see it, the
 * times it is offered and the kitchen station its dishes go to. The form mounts fresh each time
 * the sheet opens, so it always starts from the category as it is now.
 */
export function CategorySheet({
  open,
  onOpenChange,
  category,
  draft,
  locale,
  onSaved,
  onDelete,
  onGone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The category to edit, or null to add one. */
  category: MenuCategory | null;
  draft: MenuDraft;
  locale: string;
  onSaved: (category: MenuCategory) => void;
  onDelete: (category: MenuCategory) => void;
  /** The category was deleted meanwhile: the editor reloads, which closes the sheet. */
  onGone: () => Promise<void>;
}) {
  const t = useTranslations('menu.category');
  const guard = useGuardedClose(() => {
    onOpenChange(false);
  });
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else guard.requestClose();
      }}
    >
      <SheetContent side="end" className="w-[min(28rem,100vw)]">
        <div className="flex items-start justify-between gap-2">
          <SheetTitle>{category ? t('editTitle') : t('newTitle')}</SheetTitle>
          {/* At phone width the sheet covers the page, so there is no backdrop to tap. */}
          <SheetClose asChild>
            <Button type="button" variant="ghost" size="icon" aria-label={t('close')}>
              <X aria-hidden="true" />
            </Button>
          </SheetClose>
        </div>
        <SheetDescription>{t('sheetHint')}</SheetDescription>
        <CategoryFormBody
          key={category?.id ?? 'new'}
          category={category}
          draft={draft}
          locale={locale}
          onSaved={(saved) => {
            onSaved(saved);
            onOpenChange(false);
          }}
          onDelete={onDelete}
          onGone={onGone}
          onDirtyChange={guard.setDirty}
        />
      </SheetContent>
      {guard.dialog}
    </Sheet>
  );
}

function CategoryFormBody({
  category,
  draft,
  locale,
  onSaved,
  onDelete,
  onGone,
  onDirtyChange,
}: {
  category: MenuCategory | null;
  draft: MenuDraft;
  locale: string;
  onSaved: (category: MenuCategory) => void;
  onDelete: (category: MenuCategory) => void;
  onGone: () => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const t = useTranslations('menu.category');
  const tTranslation = useTranslations('translation.missing');
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const create = useCreateCategory(draft.restaurantId);
  const update = useUpdateCategory(draft.restaurantId);
  const [failure, setFailure] = useState<Failure | null>(null);
  const resolver = useMemo(() => categoryResolver(draft.defaultLocale), [draft.defaultLocale]);
  const initial = useMemo(() => categoryToForm(category), [category]);
  const form = useForm<CategoryForm, unknown, CategoryInput>({ resolver, defaultValues: initial });
  const {
    control,
    register,
    getValues,
    setValue,
    formState: { errors, isSubmitting, isDirty },
  } = form;
  useUnsavedChanges(isDirty);
  useReportChanges(form.subscribe, onDirtyChange);
  useRebasedForm(form, initial);
  const [names, limited] = useWatch({ control, name: ['name', 'limited'] });
  const locales = shownLocales(draft.enabledLocales, initial.name, names);

  const submit = form.handleSubmit(async (input) => {
    setFailure(null);
    const result = category ? await update({ id: category.id, body: input }) : await create(input);
    if (result.ok) {
      toast({ title: t(category ? 'saved' : 'created'), tone: 'success' });
      onSaved(result.data);
      return;
    }
    if (signedOut(result.failure)) return;
    if (category && isCode(result.failure, 'NOT_FOUND')) {
      toast({ title: t('gone'), tone: 'danger' });
      await onGone();
      return;
    }
    const fields = serverFieldErrors(result.failure, (path) =>
      categoryPath(path, draft.defaultLocale),
    );
    for (const [path, type] of Object.entries(fields)) {
      form.setError(path as Path<CategoryForm>, { type }, { shouldFocus: true });
    }
    setFailure(result.failure);
  });

  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
      <FailureAlert failure={failure} />
      <LocalizedNameFields
        locales={locales}
        defaultLocale={draft.defaultLocale}
        register={register}
        errors={errors}
        label={(language) => t('name', { language })}
        messageField="categoryName"
      />
      {category ? (
        <>
          <TranslationNotes of="category" entity={category} />
          <div className="flex flex-col gap-2">
            <h3 className="text-small font-semibold">{tTranslation('inCategory')}</h3>
            <TranslateMissing
              place={category.id}
              part={{ categoryIds: [category.id] }}
              blocked={isDirty ? tTranslation('saveFirst') : null}
            />
          </div>
        </>
      ) : null}
      <Controller
        control={control}
        name="isVisible"
        render={({ field }) => (
          <SwitchField
            label={t('visible')}
            hint={t('visibleHint')}
            checked={field.value}
            onCheckedChange={field.onChange}
          />
        )}
      />
      <Controller
        control={control}
        name="limited"
        render={({ field }) => (
          <ChoiceField
            label={t('when')}
            value={field.value ? 'limited' : 'always'}
            options={[
              { value: 'always', label: t('always') },
              { value: 'limited', label: t('limited') },
            ]}
            vertical
            onValueChange={(value) => {
              const next = value === 'limited';
              field.onChange(next);
              if (next && getValues('windows').length === 0) {
                setValue('windows', [newScheduleWindow()]);
              }
            }}
          />
        )}
      />
      {limited ? <ScheduleEditor control={control} register={register} errors={errors} /> : null}
      <Field
        label={t('station')}
        hint={draft.kitchenStations.length === 0 ? t('noStations') : t('stationHint')}
      >
        {(wiring) => (
          <Controller
            control={control}
            name="kitchenStationId"
            render={({ field }) => (
              <Select
                value={field.value === '' ? NO_STATION : field.value}
                onValueChange={(value) => {
                  field.onChange(value === NO_STATION ? '' : value);
                }}
              >
                <SelectTrigger {...wiring} ref={field.ref} onBlur={field.onBlur}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_STATION}>{t('noStation')}</SelectItem>
                  {draft.kitchenStations.map((station) => (
                    <SelectItem key={station.id} value={station.id}>
                      {localizedName(station.name, locale, draft.defaultLocale)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        )}
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <SubmitButton pending={isSubmitting}>{t(category ? 'save' : 'create')}</SubmitButton>
        <SheetClose asChild>
          <Button type="button" variant="secondary">
            {t('cancel')}
          </Button>
        </SheetClose>
      </div>
      {category ? (
        <Button
          type="button"
          variant="ghost"
          className="self-start text-danger-text"
          onClick={() => {
            onDelete(category);
          }}
        >
          <Trash2 aria-hidden="true" />
          {t('delete')}
        </Button>
      ) : null}
    </form>
  );
}
