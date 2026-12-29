'use client';

import { Languages, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useMemo, useState } from 'react';
import {
  type Control,
  Controller,
  type FieldErrors,
  type Path,
  useForm,
  type UseFormRegister,
  useWatch,
} from 'react-hook-form';

import { DIET_TAGS, ITEM_TAGS, type Locale } from '@radd/shared';
import {
  Alert,
  Button,
  Chip,
  cn,
  Field,
  Input,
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
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  useToast,
} from '@radd/ui';

import { DishIngredients } from './dish-ingredients';
import { DishOptions } from './dish-options';
import { DishPrices } from './dish-prices';
import { shownLocales } from './localized-name-fields';
import { ScheduleEditor } from './schedule-editor';
import { useCreateItem, useUpdateItem } from './use-menu-api';

import { type DishAllergenFields, DishAllergens } from '@/components/allergens/dish-allergens';
import { FailureAlert, useFieldMessage } from '@/components/auth/form-messages';
import { SubmitButton } from '@/components/auth/submit-button';
import { ChoiceField, SwitchField } from '@/components/settings/settings-section';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { TranslateMissing } from '@/components/translation/translate-missing';
import { OutdatedTranslations, TranslationNotes } from '@/components/translation/translation-notes';
import { useRebasedForm } from '@/components/translation/use-rebased-form';
import {
  useGuardedClose,
  useReportChanges,
  useUnsavedChanges,
} from '@/components/unsaved/unsaved-changes';
import { ImageUpload } from '@/components/uploads/image-upload';
import { type Failure, isCode } from '@/lib/auth-errors';
import { errorPaths } from '@/lib/form-resolver';
import { localizedName, type MenuDraft, newScheduleWindow } from '@/lib/menu-categories';
import {
  allergenChanges,
  assetImage,
  basisChanges,
  dishCreateBody,
  type DishForm,
  type DishInput,
  dishPatch,
  dishPath,
  dishResolver,
  type DishTab,
  dishTabOf,
  dishToForm,
  type MenuItem,
  toggleTag,
} from '@/lib/menu-items';
import { serverFieldErrors } from '@/lib/restaurant-settings';
import { localesToCheck, outdatedTranslations } from '@/lib/translations';

/** Radix Select keeps an empty value for "nothing chosen", so these have their own. */
const SAME_AS_CATEGORY = 'category';
const NOT_SAID = 'none';
const SPICE_LEVELS = ['0', '1', '2', '3'] as const;
const TABS: readonly DishTab[] = [
  'basics',
  'prices',
  'ingredients',
  'allergens',
  'options',
  'visibility',
  'translations',
];

export interface DishSheetTarget {
  /** The dish to edit, or null to add one to `categoryId`. */
  item: MenuItem | null;
  categoryId: string;
  tab: DishTab;
}

/**
 * Adds a dish or edits one (P2-T04.b), in tabs: Basics, Prices, Ingredients (P2-T06), Allergens
 * (P2-T07.b), Options (P2-T05), Visibility and Translations. The form mounts fresh each time the
 * drawer opens, so it starts from the dish as the list shows it; a save sends only what changed.
 * Closing over an unsaved edit asks first. The Allergens tab is not part of the form: its choices
 * are saved as they are made (ADR-039).
 */
export function DishSheet({
  target,
  onClose,
  draft,
  locale,
  timeZone,
  onSaved,
  onAllergensChanged,
  onDelete,
  onGone,
}: {
  target: DishSheetTarget | null;
  onClose: () => void;
  draft: MenuDraft;
  locale: string;
  /** The restaurant's, for the dates of allergen confirmations. */
  timeZone: string;
  onSaved: (item: MenuItem) => void;
  /** The Allergens tab saved or confirmed: the list's copy of the dish follows. */
  onAllergensChanged: (itemId: string, fields: DishAllergenFields) => void;
  onDelete: (item: MenuItem) => void;
  /** The dish was deleted meanwhile: the editor reloads, which closes the drawer. */
  onGone: () => Promise<void>;
}) {
  const t = useTranslations('menu.dish');
  const guard = useGuardedClose(onClose);
  const item = target?.item ?? null;
  return (
    <Sheet
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) guard.requestClose();
      }}
    >
      <SheetContent side="end" className="w-[min(40rem,100vw)]">
        <div className="flex items-start justify-between gap-2">
          <SheetTitle>{item ? t('editTitle') : t('newTitle')}</SheetTitle>
          {/* At phone width the drawer covers the page, so there is no backdrop to tap. */}
          <SheetClose asChild>
            <Button type="button" variant="ghost" size="icon" aria-label={t('close')}>
              <X aria-hidden="true" />
            </Button>
          </SheetClose>
        </div>
        <SheetDescription>{t('sheetHint')}</SheetDescription>
        {target ? (
          <DishFormBody
            key={item?.id ?? `new-${target.categoryId}`}
            item={item}
            categoryId={target.categoryId}
            initialTab={target.tab}
            draft={draft}
            locale={locale}
            timeZone={timeZone}
            onSaved={(saved) => {
              onSaved(saved);
              onClose();
            }}
            onAllergensChanged={onAllergensChanged}
            onDelete={onDelete}
            onGone={onGone}
            onDirtyChange={guard.setDirty}
          />
        ) : null}
      </SheetContent>
      {guard.dialog}
    </Sheet>
  );
}

function DishFormBody({
  item,
  categoryId,
  initialTab,
  draft,
  locale,
  timeZone,
  onSaved,
  onAllergensChanged,
  onDelete,
  onGone,
  onDirtyChange,
}: {
  item: MenuItem | null;
  categoryId: string;
  initialTab: DishTab;
  draft: MenuDraft;
  locale: string;
  timeZone: string;
  onSaved: (item: MenuItem) => void;
  onAllergensChanged: (itemId: string, fields: DishAllergenFields) => void;
  onDelete: (item: MenuItem) => void;
  onGone: () => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const t = useTranslations('menu.dish');
  const tLanguage = useTranslations('contentLanguage');
  const tAllergens = useTranslations('allergens');
  const tTranslation = useTranslations('translation');
  const message = useFieldMessage();
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const create = useCreateItem(draft.restaurantId);
  const update = useUpdateItem(draft.restaurantId);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [tab, setTab] = useState<DishTab>(initialTab);
  const [focusTarget, setFocusTarget] = useState<{ path: string } | null>(null);
  const defaultLocale = draft.defaultLocale;
  const currency = draft.baseCurrency;
  const resolver = useMemo(() => dishResolver(defaultLocale, currency), [defaultLocale, currency]);
  const initial = useMemo(
    () => dishToForm(item, categoryId, currency),
    [item, categoryId, currency],
  );
  const form = useForm<DishForm, unknown, DishInput>({
    resolver,
    defaultValues: initial,
    // A refused field may be on another tab: the form opens that tab, then focuses it.
    shouldFocusError: false,
  });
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
  // Radix mounts a tab's content one render after the tab is chosen, so the field exists only
  // from the next frame. Each request is a new object: the same field twice is focused twice.
  useEffect(() => {
    if (!focusTarget) return;
    const frame = requestAnimationFrame(() => {
      form.setFocus(focusTarget.path as Path<DishForm>);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [focusTarget, form]);

  const [names, descriptions, limited, image, ingredients, groupIds] = useWatch({
    control,
    name: ['name', 'description', 'limited', 'image', 'ingredients', 'modifierGroupIds'],
  });
  const locales = shownLocales(
    draft.enabledLocales,
    initial.name,
    names,
    initial.description,
    descriptions,
    ...initial.ingredients.map((ingredient) => ingredient.name),
    ...ingredients.map((ingredient) => ingredient.name),
  );
  const otherLocales = locales.filter((language) => language !== defaultLocale);
  const tabsWithErrors = new Set(errorPaths(errors).map((path) => dishTabOf(path, defaultLocale)));
  // What this edit changes that an allergen confirmation vouches for (AS §3.5): a standing one
  // is warned about; a new one waits until the change is saved.
  const watched = {
    ...getValues(),
    description: descriptions,
    ingredients,
    modifierGroupIds: groupIds,
  };
  const allergenWarnings = allergenChanges(item, watched);
  const unsavedBasis = basisChanges(item, watched);
  const toCheck = item ? localesToCheck(item, draft.enabledLocales).length > 0 : false;

  const showFirst = (paths: readonly string[]) => {
    const [first] = paths;
    if (!first) return;
    setTab(dishTabOf(first, defaultLocale));
    setFocusTarget({ path: first });
  };

  const submit = form.handleSubmit(
    async (input) => {
      setFailure(null);
      let result;
      if (item) {
        const patch = dishPatch(item, input);
        if (Object.keys(patch).length === 0) {
          onSaved(item);
          return;
        }
        result = await update({ id: item.id, body: patch });
      } else {
        result = await create(dishCreateBody(input));
      }
      if (result.ok) {
        toast({ title: t(item ? 'saved' : 'created'), tone: 'success' });
        onSaved(result.data);
        return;
      }
      if (signedOut(result.failure)) return;
      if (item && isCode(result.failure, 'NOT_FOUND')) {
        toast({ title: t('gone'), tone: 'danger' });
        await onGone();
        return;
      }
      const fields = serverFieldErrors(result.failure, (path) => dishPath(path, defaultLocale));
      for (const [path, type] of Object.entries(fields)) {
        form.setError(path as Path<DishForm>, { type });
      }
      showFirst(Object.keys(fields));
      setFailure(result.failure);
    },
    (invalid) => {
      showFirst(errorPaths(invalid));
    },
  );

  const nameLabel = (language: Locale) => t('name', { language: tLanguage(language) });
  const descriptionLabel = (language: Locale) =>
    t('description', { language: tLanguage(language) });

  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
      <FailureAlert failure={failure} />
      <Tabs
        value={tab}
        onValueChange={(value) => {
          setTab(value as DishTab);
        }}
      >
        {/* Six tabs (seven with Allergens) do not fit one row on a phone: they wrap, so none is
            hidden off the edge. Positioned, so the hidden "has something to fix" text stays inside. */}
        <TabsList className="relative flex w-full flex-wrap justify-start">
          {TABS.map((name) => (
            <TabsTrigger key={name} value={name} className="shrink-0 grow px-3">
              {t(`tabs.${name}`)}
              {tabsWithErrors.has(name) ? (
                <>
                  <span aria-hidden="true" className="ms-1 text-danger-text">
                    •
                  </span>
                  <span className="sr-only">{t('tabHasErrors')}</span>
                </>
              ) : null}
              {name === 'translations' && toCheck ? (
                <>
                  <Languages aria-hidden="true" className="ms-1 inline size-4" />
                  <span className="sr-only">{tTranslation('tabToCheck')}</span>
                </>
              ) : null}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="basics" className="flex flex-col gap-5">
          <ImageUpload
            label={t('photo')}
            hint={t('photoHint')}
            emptyText={t('photoEmpty')}
            alt={t('photoAlt', { name: localizedName(names, locale, defaultLocale) })}
            image={image}
            aspect="wide"
            sizes="(min-width: 640px) 36rem, 100vw"
            disabled={isSubmitting}
            onUploaded={(asset) => {
              const ready = assetImage(asset);
              if (ready) setValue('image', ready, { shouldDirty: true });
            }}
            onRemove={() => {
              setValue('image', null, { shouldDirty: true });
            }}
          />
          <Field
            label={nameLabel(defaultLocale)}
            required
            error={message('dishName', errors.name?.[defaultLocale])}
          >
            {(wiring) => (
              <Input
                {...wiring}
                lang={defaultLocale}
                dir={defaultLocale === 'ar' ? 'rtl' : 'ltr'}
                autoComplete="off"
                {...register(`name.${defaultLocale}`)}
              />
            )}
          </Field>
          <Field
            label={descriptionLabel(defaultLocale)}
            hint={t('descriptionHint')}
            error={message('dishDescription', errors.description?.[defaultLocale])}
          >
            {(wiring) => (
              <Textarea
                {...wiring}
                lang={defaultLocale}
                dir={defaultLocale === 'ar' ? 'rtl' : 'ltr'}
                rows={3}
                {...register(`description.${defaultLocale}`)}
              />
            )}
          </Field>
          <Field label={t('category')} error={message('dishCategory', errors.categoryId)}>
            {(wiring) => (
              <Controller
                control={control}
                name="categoryId"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger {...wiring} ref={field.ref} onBlur={field.onBlur}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {draft.categories.map((category) => (
                        <SelectItem key={category.id} value={category.id}>
                          {localizedName(category.name, locale, defaultLocale)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </Field>
          <TagChips
            control={control}
            name="itemTags"
            values={ITEM_TAGS}
            label={t('tags')}
            hint={t('tagsHint')}
            tagLabel={(tag) => t(`tag.${tag}`)}
          />
          <TagChips
            control={control}
            name="dietTags"
            values={DIET_TAGS}
            label={t('diets')}
            hint={t('dietsHint')}
            tagLabel={(tag) => t(`diet.${tag}`)}
          />
          <Field label={t('spice')}>
            {(wiring) => (
              <Controller
                control={control}
                name="spiceLevel"
                render={({ field }) => (
                  <Select
                    value={field.value === '' ? NOT_SAID : field.value}
                    onValueChange={(value) => {
                      field.onChange(value === NOT_SAID ? '' : value);
                    }}
                  >
                    <SelectTrigger {...wiring} ref={field.ref} onBlur={field.onBlur}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NOT_SAID}>{t('spiceLevel.none')}</SelectItem>
                      {SPICE_LEVELS.map((level) => (
                        <SelectItem key={level} value={level}>
                          {t(`spiceLevel.${level}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field
              label={t('calories')}
              hint={t('optional')}
              error={message('calories', errors.calories)}
            >
              {(wiring) => (
                <Input
                  {...wiring}
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="off"
                  {...register('calories')}
                />
              )}
            </Field>
            <Field
              label={t('prepMinutes')}
              hint={t('optional')}
              error={message('prepMinutes', errors.prepMinutes)}
            >
              {(wiring) => (
                <Input
                  {...wiring}
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="off"
                  {...register('prepMinutes')}
                />
              )}
            </Field>
          </div>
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
                    value={field.value === '' ? SAME_AS_CATEGORY : field.value}
                    onValueChange={(value) => {
                      field.onChange(value === SAME_AS_CATEGORY ? '' : value);
                    }}
                  >
                    <SelectTrigger {...wiring} ref={field.ref} onBlur={field.onBlur}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={SAME_AS_CATEGORY}>{t('sameStation')}</SelectItem>
                      {draft.kitchenStations.map((station) => (
                        <SelectItem key={station.id} value={station.id}>
                          {localizedName(station.name, locale, defaultLocale)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </Field>
        </TabsContent>

        <TabsContent value="prices">
          <DishPrices
            control={control}
            register={register}
            errors={errors}
            getValues={getValues}
            setValue={setValue}
            locales={locales}
            defaultLocale={defaultLocale}
            currency={currency}
          />
        </TabsContent>

        <TabsContent value="ingredients">
          <DishIngredients
            control={control}
            register={register}
            errors={errors}
            getValues={getValues}
            locales={locales}
            defaultLocale={defaultLocale}
          />
        </TabsContent>

        <TabsContent value="allergens">
          {item ? (
            <DishAllergens
              item={item}
              restaurantId={draft.restaurantId}
              defaultLocale={defaultLocale}
              enabledLocales={draft.enabledLocales}
              timeZone={timeZone}
              blockedBy={unsavedBasis}
              onItemChanged={onAllergensChanged}
              onGone={onGone}
            />
          ) : (
            <p className="text-small">{tAllergens('newDish')}</p>
          )}
        </TabsContent>

        <TabsContent value="options">
          <DishOptions
            control={control}
            errors={errors}
            groups={draft.modifierGroups}
            locale={locale}
            defaultLocale={defaultLocale}
          />
        </TabsContent>

        <TabsContent value="visibility" className="flex flex-col gap-5">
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
                    setValue('windows', [newScheduleWindow()], { shouldDirty: true });
                  }
                }}
              />
            )}
          />
          {limited ? (
            <ScheduleEditor control={control} register={register} errors={errors} />
          ) : null}
        </TabsContent>

        <TabsContent value="translations" className="flex flex-col gap-5">
          <p className="text-small text-muted">
            {t('translationsHint', { language: tLanguage(defaultLocale) })}
          </p>
          <p className="text-small text-muted">{t('allergenHint')}</p>
          {item ? (
            <>
              <TranslationNotes of="item" entity={item} />
              <TranslateMissing
                place={item.id}
                part={{ itemIds: [item.id] }}
                blocked={isDirty ? tTranslation('missing.saveFirst') : null}
              />
            </>
          ) : (
            <p className="text-small">{tTranslation('missing.newDish')}</p>
          )}
          {otherLocales.length === 0 ? (
            <p className="text-small">{t('noOtherLanguages')}</p>
          ) : (
            otherLocales.map((language) => (
              <TranslationFields
                key={language}
                language={language}
                defaultLocale={defaultLocale}
                source={{
                  name: names[defaultLocale],
                  description: descriptions[defaultLocale],
                }}
                register={register}
                errors={errors}
                nameLabel={nameLabel}
                descriptionLabel={descriptionLabel}
              />
            ))
          )}
        </TabsContent>
      </Tabs>

      <OutdatedTranslations
        outdated={outdatedTranslations(item, { name: names, description: descriptions })}
        mayEmpty={({ field, locale }) => field === 'description' || locale !== defaultLocale}
        onEmpty={({ field, locale }) => {
          setValue(`${field}.${locale}`, '', { shouldDirty: true });
        }}
      />
      {allergenWarnings.length > 0 ? (
        <Alert tone="info">
          {t('allergenWarning', {
            changes: new Intl.ListFormat(locale, { type: 'conjunction' }).format(
              allergenWarnings.map((change) => t(`allergenChange.${change}`)),
            ),
          })}
        </Alert>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <SubmitButton pending={isSubmitting}>{t(item ? 'save' : 'create')}</SubmitButton>
        <SheetClose asChild>
          <Button type="button" variant="secondary">
            {t('cancel')}
          </Button>
        </SheetClose>
      </div>
      {item ? (
        <Button
          type="button"
          variant="ghost"
          className="self-start text-danger-text"
          onClick={() => {
            onDelete(item);
          }}
        >
          <Trash2 aria-hidden="true" />
          {t('delete')}
        </Button>
      ) : null}
    </form>
  );
}

/** Tags as chips that press on and off, in the order the menu lists them. */
function TagChips<T extends 'itemTags' | 'dietTags'>({
  control,
  name,
  values,
  label,
  hint,
  tagLabel,
}: {
  control: Control<DishForm, unknown, DishInput>;
  name: T;
  values: readonly DishForm[T][number][];
  label: string;
  hint: string;
  tagLabel: (tag: DishForm[T][number]) => string;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <p id={`${id}-label`} className="text-small font-semibold">
        {label}
      </p>
      <Controller
        control={control}
        name={name}
        render={({ field }) => {
          const chosen = field.value as readonly DishForm[T][number][];
          return (
            <div
              role="group"
              aria-labelledby={`${id}-label`}
              aria-describedby={`${id}-hint`}
              className="flex flex-wrap gap-2"
            >
              {values.map((tag) => (
                <Chip
                  key={tag}
                  selected={chosen.includes(tag)}
                  onClick={() => {
                    field.onChange(toggleTag(chosen, tag, values));
                  }}
                >
                  {tagLabel(tag)}
                </Chip>
              ))}
            </div>
          );
        }}
      />
      <p id={`${id}-hint`} className="text-caption text-muted">
        {hint}
      </p>
    </div>
  );
}

/**
 * One language's name and description next to the default language's, for the owner (or a
 * translator) to work from. Side by side from `sm`; stacked on a phone.
 */
function TranslationFields({
  language,
  defaultLocale,
  source,
  register,
  errors,
  nameLabel,
  descriptionLabel,
}: {
  language: Locale;
  defaultLocale: Locale;
  source: { name: string; description: string };
  register: UseFormRegister<DishForm>;
  errors: FieldErrors<DishForm>;
  nameLabel: (language: Locale) => string;
  descriptionLabel: (language: Locale) => string;
}) {
  const t = useTranslations('menu.dish');
  const tLanguage = useTranslations('contentLanguage');
  const message = useFieldMessage();
  const direction = (locale: Locale) => (locale === 'ar' ? 'rtl' : 'ltr');
  return (
    <fieldset className="flex flex-col gap-3 rounded-card border border-border p-3">
      <legend className="px-1 text-small font-semibold">{tLanguage(language)}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1 rounded-button bg-line/30 p-2 text-small">
          <p className="text-caption font-semibold text-muted">
            {t('source', { language: tLanguage(defaultLocale) })}
          </p>
          <p lang={defaultLocale} dir={direction(defaultLocale)} className="font-semibold">
            {source.name.trim() || t('sourceEmpty')}
          </p>
          <p
            lang={defaultLocale}
            dir={direction(defaultLocale)}
            className={cn('whitespace-pre-line', !source.description.trim() && 'text-muted')}
          >
            {source.description.trim() || t('sourceNoDescription')}
          </p>
        </div>
        <div className="flex flex-col gap-3">
          <Field label={nameLabel(language)} error={message('dishName', errors.name?.[language])}>
            {(wiring) => (
              <Input
                {...wiring}
                lang={language}
                dir={direction(language)}
                autoComplete="off"
                {...register(`name.${language}`)}
              />
            )}
          </Field>
          <Field
            label={descriptionLabel(language)}
            error={message('dishDescription', errors.description?.[language])}
          >
            {(wiring) => (
              <Textarea
                {...wiring}
                lang={language}
                dir={direction(language)}
                rows={3}
                {...register(`description.${language}`)}
              />
            )}
          </Field>
        </div>
      </div>
    </fieldset>
  );
}
