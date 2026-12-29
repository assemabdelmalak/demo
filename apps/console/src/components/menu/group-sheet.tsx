'use client';

import { ArrowDown, ArrowUp, CircleCheck, Plus, Trash2, TriangleAlert, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useMemo, useRef, useState } from 'react';
import {
  type Control,
  Controller,
  type FieldErrors,
  type Path,
  useFieldArray,
  useForm,
  type UseFormRegister,
  useWatch,
} from 'react-hook-form';

import {
  ALLERGEN_CODES,
  type AllergenCode,
  allergenName,
  type Currency,
  type Locale,
  LOCALES,
} from '@radd/shared';
import {
  Alert,
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  Button,
  Checkbox,
  Chip,
  Field,
  Input,
  Label,
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
  useToast,
} from '@radd/ui';

import { LocalizedNameFields, shownLocales } from './localized-name-fields';
import { useConfirmOptionAllergens, useCreateGroup, useUpdateGroup } from './use-menu-api';

import { FailureAlert, useFieldMessage } from '@/components/auth/form-messages';
import { SubmitButton } from '@/components/auth/submit-button';
import { SwitchField } from '@/components/settings/settings-section';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { TranslationNotes } from '@/components/translation/translation-notes';
import { useRebasedForm } from '@/components/translation/use-rebased-form';
import {
  useGuardedClose,
  useReportChanges,
  useUnsavedChanges,
} from '@/components/unsaved/unsaved-changes';
import { type Failure, isCode } from '@/lib/auth-errors';
import { localizedName, type MenuDraft } from '@/lib/menu-categories';
import { type MenuItem, toggleTag } from '@/lib/menu-items';
import {
  dishesLeftWithoutChoice,
  groupCreateBody,
  type GroupForm,
  type GroupInput,
  groupPatch,
  groupResolver,
  groupToForm,
  MAX_MODIFIER_OPTIONS,
  type ModifierGroup,
  type ModifierOption,
  moveInList,
  newOption,
  optionAllergenState,
  typedRule,
} from '@/lib/modifier-groups';
import { serverFieldErrors } from '@/lib/restaurant-settings';

/** The language of the console, which allergen names follow. */
function uiLocale(locale: string): Locale {
  return LOCALES.find((candidate) => candidate === locale) ?? 'en';
}

/** The option's "allergens confirmed" line, where focus goes once they are (the button is gone). */
const impactStatusId = (optionId: string) => `option-impact-${optionId}`;

export interface GroupSheetTarget {
  /** The group to edit, or null to add one. */
  group: ModifierGroup | null;
}

/**
 * Adds a group of options or edits one (P2-T05): its name, how many options a diner may or must
 * choose, and its options, each with an extra price, a default, availability and the allergens
 * it adds. An option's allergen impact is confirmed on its own, once saved (ALLERGEN_SAFETY
 * §3.7). Closing over an unsaved edit asks first.
 */
export function GroupSheet({
  target,
  onClose,
  draft,
  onSaved,
  onConfirmed,
  onDelete,
  onGone,
}: {
  target: GroupSheetTarget | null;
  onClose: () => void;
  draft: MenuDraft;
  onSaved: (group: ModifierGroup) => void;
  /** An option's allergen impact was confirmed; the drawer stays open. */
  onConfirmed: (group: ModifierGroup) => void;
  onDelete: (group: ModifierGroup) => void;
  /** The group was deleted meanwhile, or changed under a confirmation: the editor reloads. */
  onGone: () => Promise<void>;
}) {
  const t = useTranslations('menu.group');
  const guard = useGuardedClose(onClose);
  const group = target?.group ?? null;
  return (
    <Sheet
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) guard.requestClose();
      }}
    >
      <SheetContent side="end" className="w-[min(40rem,100vw)]">
        <div className="flex items-start justify-between gap-2">
          <SheetTitle>{group ? t('editTitle') : t('newTitle')}</SheetTitle>
          <SheetClose asChild>
            <Button type="button" variant="ghost" size="icon" aria-label={t('close')}>
              <X aria-hidden="true" />
            </Button>
          </SheetClose>
        </div>
        <SheetDescription>{t('sheetHint')}</SheetDescription>
        {target ? (
          <GroupFormBody
            key={group?.id ?? 'new'}
            group={group}
            draft={draft}
            onSaved={(saved) => {
              onSaved(saved);
              onClose();
            }}
            onConfirmed={onConfirmed}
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

function GroupFormBody({
  group,
  draft,
  onSaved,
  onConfirmed,
  onDelete,
  onGone,
  onDirtyChange,
}: {
  group: ModifierGroup | null;
  draft: MenuDraft;
  onSaved: (group: ModifierGroup) => void;
  onConfirmed: (group: ModifierGroup) => void;
  onDelete: (group: ModifierGroup) => void;
  onGone: () => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const t = useTranslations('menu.group');
  const message = useFieldMessage();
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const create = useCreateGroup(draft.restaurantId);
  const update = useUpdateGroup(draft.restaurantId);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [confirming, setConfirming] = useState<ModifierOption | null>(null);
  const defaultLocale = draft.defaultLocale;
  const currency = draft.baseCurrency;
  const resolver = useMemo(() => groupResolver(defaultLocale, currency), [defaultLocale, currency]);
  // A confirmation meanwhile changes only the option's status, which is read from `group`, not the form.
  const initial = useMemo(() => groupToForm(group, currency), [group, currency]);
  const form = useForm<GroupForm, unknown, GroupInput>({ resolver, defaultValues: initial });
  const {
    control,
    register,
    getValues,
    formState: { errors, isSubmitting, isDirty },
  } = form;
  useUnsavedChanges(isDirty);
  useReportChanges(form.subscribe, onDirtyChange);
  useRebasedForm(form, initial);
  const rows = useFieldArray({ control, name: 'options' });
  const [names, minSelect, maxSelect, options] = useWatch({
    control,
    name: ['name', 'minSelect', 'maxSelect', 'options'],
  });
  const locales = shownLocales(
    draft.enabledLocales,
    initial.name,
    names,
    ...initial.options.map((option) => option.name),
    ...options.map((option) => option.name),
  );
  const rule = typedRule({ minSelect, maxSelect });
  const stranded = dishesLeftWithoutChoice(draft, group?.id ?? null, {
    minSelect,
    maxSelect,
    options,
  });
  const listError = message('options', errors.options?.root ?? errors.options);

  const submit = form.handleSubmit(async (input) => {
    setFailure(null);
    let result;
    if (group) {
      const patch = groupPatch(group, input);
      if (Object.keys(patch).length === 0) {
        onSaved(group);
        return;
      }
      result = await update({ id: group.id, body: patch });
    } else {
      result = await create(groupCreateBody(input));
    }
    if (result.ok) {
      toast({ title: t(group ? 'saved' : 'created'), tone: 'success' });
      onSaved(result.data);
      return;
    }
    if (signedOut(result.failure)) return;
    if (group && isCode(result.failure, 'NOT_FOUND')) {
      toast({ title: t('gone'), tone: 'danger' });
      await onGone();
      return;
    }
    const fields = serverFieldErrors(result.failure, (path) =>
      path === 'name'
        ? `name.${defaultLocale}`
        : path.replace(/^options\.(\d+)\.priceDeltaMinor$/, 'options.$1.price'),
    );
    for (const [path, type] of Object.entries(fields)) {
      form.setError(path as Path<GroupForm>, { type }, { shouldFocus: true });
    }
    setFailure(result.failure);
  });

  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
      <FailureAlert failure={failure} />
      <LocalizedNameFields
        locales={locales}
        defaultLocale={defaultLocale}
        register={register}
        errors={errors}
        label={(language) => t('name', { language })}
        messageField="groupName"
      />
      {group ? <TranslationNotes of="group" entity={group} /> : null}
      <div className="grid gap-5 sm:grid-cols-2">
        <Field
          label={t('minSelect')}
          hint={t('minSelectHint')}
          error={message('selectCount', errors.minSelect)}
        >
          {(wiring) => (
            <Input
              {...wiring}
              dir="ltr"
              inputMode="numeric"
              autoComplete="off"
              {...register('minSelect')}
            />
          )}
        </Field>
        <Field label={t('maxSelect')} error={message('selectCount', errors.maxSelect)}>
          {(wiring) => (
            <Input
              {...wiring}
              dir="ltr"
              inputMode="numeric"
              autoComplete="off"
              {...register('maxSelect')}
            />
          )}
        </Field>
      </div>
      {rule ? (
        <p className="text-small text-muted" aria-live="polite">
          {t(`rule.${rule.key}`, rule.values)}
        </p>
      ) : null}

      <div className="flex flex-col gap-3">
        <h3 className="text-small font-semibold">{t('options')}</h3>
        <p className="text-caption text-muted">{t('optionsHint')}</p>
        {listError ? (
          <p role="alert" className="text-caption font-semibold text-danger-text">
            {listError}
          </p>
        ) : null}
        <ol className="flex flex-col gap-3">
          {rows.fields.map((row, index) => (
            <li key={row.id}>
              <OptionFields
                index={index}
                count={rows.fields.length}
                control={control}
                register={register}
                errors={errors}
                locales={locales}
                defaultLocale={defaultLocale}
                currency={currency}
                group={group}
                onMove={(offset) => {
                  rows.replace(moveInList(getValues('options'), index, offset));
                }}
                onRemove={() => {
                  rows.remove(index);
                }}
                onConfirm={(option) => {
                  setConfirming(option);
                }}
              />
            </li>
          ))}
        </ol>
        {rows.fields.length < MAX_MODIFIER_OPTIONS ? (
          <Button
            type="button"
            variant="secondary"
            className="self-start"
            onClick={() => {
              rows.append(newOption());
            }}
          >
            <Plus aria-hidden="true" />
            {t('addOption')}
          </Button>
        ) : null}
      </div>
      <NoChoiceLeft dishes={stranded} defaultLocale={defaultLocale} />

      <div className="flex flex-wrap items-center gap-2">
        <SubmitButton pending={isSubmitting}>{t(group ? 'save' : 'create')}</SubmitButton>
        <SheetClose asChild>
          <Button type="button" variant="secondary">
            {t('cancel')}
          </Button>
        </SheetClose>
      </div>
      {group ? (
        <Button
          type="button"
          variant="ghost"
          className="self-start text-danger-text"
          onClick={() => {
            onDelete(group);
          }}
        >
          <Trash2 aria-hidden="true" />
          {t('delete')}
        </Button>
      ) : null}

      <ConfirmOptionDialog
        option={confirming}
        restaurantId={draft.restaurantId}
        defaultLocale={defaultLocale}
        onClose={() => {
          setConfirming(null);
        }}
        onConfirmed={(saved) => {
          setConfirming(null);
          onConfirmed(saved);
        }}
        onStale={async () => {
          setConfirming(null);
          await onGone();
        }}
      />
    </form>
  );
}

/** Dishes shown before "and N more", so the warning stays short on a phone. */
const SHOWN_DISHES = 5;

/**
 * The warning that diners can no longer order some dishes (P4-T09.c): shown as soon as the
 * options switched on in a required group are fewer than diners must pick, before the save that
 * would make it so (a saved switch reaches diners at once, ADR-042).
 */
function NoChoiceLeft({
  dishes,
  defaultLocale,
}: {
  dishes: readonly MenuItem[];
  defaultLocale: Locale;
}) {
  const t = useTranslations('menu.group');
  const uiLanguage = useLocale();
  if (dishes.length === 0) return null;
  const shown = dishes.slice(0, SHOWN_DISHES);
  const rest = dishes.length - shown.length;
  return (
    <Alert
      tone="danger"
      data-testid="no-choice-left"
      title={t('noChoiceLeftTitle', { count: dishes.length })}
    >
      <p>{t('noChoiceLeft')}</p>
      <ul className="mt-1 flex list-disc flex-col gap-1 ps-5">
        {shown.map((dish) => (
          <li key={dish.id}>
            <bdi>{localizedName(dish.name, uiLanguage, defaultLocale)}</bdi>
          </li>
        ))}
        {rest > 0 ? <li className="list-none">{t('noChoiceLeftMore', { count: rest })}</li> : null}
      </ul>
    </Alert>
  );
}

function OptionFields({
  index,
  count,
  control,
  register,
  errors,
  locales,
  defaultLocale,
  currency,
  group,
  onMove,
  onRemove,
  onConfirm,
}: {
  index: number;
  count: number;
  control: Control<GroupForm, unknown, GroupInput>;
  register: UseFormRegister<GroupForm>;
  errors: FieldErrors<GroupForm>;
  locales: readonly Locale[];
  defaultLocale: Locale;
  currency: Currency;
  /** The group as saved, for each option's allergen status. */
  group: ModifierGroup | null;
  onMove: (offset: -1 | 1) => void;
  onRemove: () => void;
  onConfirm: (option: ModifierOption) => void;
}) {
  const t = useTranslations('menu.group');
  const tLanguage = useTranslations('contentLanguage');
  const message = useFieldMessage();
  const locale = uiLocale(useLocale());
  const id = useId();
  const option = useWatch({ control, name: `options.${index}` });
  const rowErrors = errors.options?.[index];
  const number = index + 1;
  const label = option.name[defaultLocale].trim() || t('option', { number });
  const state = optionAllergenState(group, option);
  const stored = group?.options.find((entry) => entry.id === option.optionId) ?? null;

  return (
    <fieldset className="flex flex-col gap-3 rounded-card border border-border p-3">
      <legend className="px-1 text-small font-semibold">{t('option', { number })}</legend>
      {locales.map((language) => (
        <Field
          key={language}
          label={t('optionName', { language: tLanguage(language) })}
          required={language === defaultLocale}
          error={message('optionName', rowErrors?.name?.[language])}
        >
          {(wiring) => (
            <Input
              {...wiring}
              lang={language}
              dir={language === 'ar' ? 'rtl' : 'ltr'}
              autoComplete="off"
              {...register(`options.${index}.name.${language}`)}
            />
          )}
        </Field>
      ))}
      <Field
        label={t('extraPrice', { currency })}
        hint={t('extraPriceHint')}
        error={message('price', rowErrors?.price)}
      >
        {(wiring) => (
          <Input
            {...wiring}
            dir="ltr"
            inputMode="decimal"
            autoComplete="off"
            className="sm:max-w-48"
            {...register(`options.${index}.price`)}
          />
        )}
      </Field>
      <Controller
        control={control}
        name={`options.${index}.isDefault`}
        render={({ field }) => (
          <div className="flex min-h-11 items-center gap-3">
            <Checkbox
              id={`${id}-default`}
              ref={field.ref}
              checked={field.value}
              onCheckedChange={(checked) => {
                field.onChange(checked === true);
              }}
            />
            <Label htmlFor={`${id}-default`}>{t('isDefault')}</Label>
          </div>
        )}
      />
      <Controller
        control={control}
        name={`options.${index}.isAvailable`}
        render={({ field }) => (
          <SwitchField
            label={t('isAvailable')}
            hint={t('isAvailableHint')}
            checked={field.value}
            onCheckedChange={field.onChange}
          />
        )}
      />

      <div className="flex flex-col gap-1.5">
        <p id={`${id}-allergens`} className="text-small font-semibold">
          {t('addsAllergens')}
        </p>
        <Controller
          control={control}
          name={`options.${index}.addsAllergens`}
          render={({ field }) => (
            <div
              role="group"
              aria-labelledby={`${id}-allergens`}
              aria-describedby={`${id}-allergens-hint`}
              className="flex flex-wrap gap-2"
            >
              {ALLERGEN_CODES.map((code) => (
                <Chip
                  key={code}
                  selected={field.value.includes(code)}
                  onClick={() => {
                    field.onChange(toggleTag<AllergenCode>(field.value, code, ALLERGEN_CODES));
                  }}
                >
                  {allergenName(code, locale)}
                </Chip>
              ))}
            </div>
          )}
        />
        <p id={`${id}-allergens-hint`} className="text-caption text-muted">
          {t('addsAllergensHint')}
        </p>
      </div>

      <div className="flex flex-col gap-2 rounded-button bg-line/30 p-2">
        {state === 'confirmed' ? (
          <p
            id={stored ? impactStatusId(stored.id) : undefined}
            tabIndex={-1}
            className="flex items-start gap-1.5 text-small"
          >
            <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
            {t('impactConfirmed')}
          </p>
        ) : state === 'unconfirmed' ? (
          <p className="flex items-start gap-1.5 text-small font-semibold text-danger-text">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {t('impactNotConfirmed')}
          </p>
        ) : (
          <p className="flex items-start gap-1.5 text-small text-muted">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {t('impactSaveFirst')}
          </p>
        )}
        {state === 'unconfirmed' && stored ? (
          <Button
            type="button"
            variant="secondary"
            className="self-start py-2"
            onClick={() => {
              onConfirm(stored);
            }}
          >
            {t('confirmImpact', { name: label })}
          </Button>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t('moveUp', { name: label })}
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          aria-disabled={index === 0}
          onClick={() => {
            if (index > 0) onMove(-1);
          }}
        >
          <ArrowUp aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t('moveDown', { name: label })}
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          aria-disabled={index === count - 1}
          onClick={() => {
            if (index < count - 1) onMove(1);
          }}
        >
          <ArrowDown aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="ms-auto text-danger-text"
          onClick={onRemove}
        >
          <Trash2 aria-hidden="true" />
          {t('removeOption', { number })}
        </Button>
      </div>
    </fieldset>
  );
}

/**
 * The owner vouches for what one option adds to a dish's allergens, as saved, an empty list
 * included, after ticking the statement (as for a dish, ALLERGEN_SAFETY §3.3).
 */
function ConfirmOptionDialog({
  option,
  restaurantId,
  defaultLocale,
  onClose,
  onConfirmed,
  onStale,
}: {
  option: ModifierOption | null;
  restaurantId: string;
  defaultLocale: Locale;
  onClose: () => void;
  onConfirmed: (group: ModifierGroup) => void;
  /** The option changed or went meanwhile: the editor reloads. */
  onStale: () => Promise<void>;
}) {
  const t = useTranslations('menu.group');
  const tCommon = useTranslations('auth.common');
  const uiLanguage = useLocale();
  // The console's language, which allergen names and the list's "and" follow.
  const locale = uiLocale(uiLanguage);
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const confirm = useConfirmOptionAllergens(restaurantId);
  const [agreed, setAgreed] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const confirmedId = useRef<string | null>(null);
  const id = useId();
  const name = option ? localizedName(option.name, uiLanguage, defaultLocale) : '';

  const submit = async () => {
    if (!option || pending || !agreed) return;
    setPending(true);
    setFailure(null);
    const result = await confirm({
      id: option.id,
      body: { addsAllergens: option.addsAllergens },
    });
    setPending(false);
    if (result.ok) {
      toast({ title: t('impactConfirmedToast', { name }), tone: 'success' });
      setAgreed(false);
      confirmedId.current = option.id;
      onConfirmed(result.data);
      return;
    }
    if (signedOut(result.failure)) return;
    if (isCode(result.failure, 'ALLERGENS_OUT_OF_DATE') || isCode(result.failure, 'NOT_FOUND')) {
      toast({ title: t('impactStale'), tone: 'danger' });
      setAgreed(false);
      await onStale();
      return;
    }
    setFailure(result.failure);
  };

  return (
    <AlertDialog
      open={option !== null}
      onOpenChange={(open) => {
        if (!open) {
          setAgreed(false);
          setFailure(null);
          onClose();
        }
      }}
    >
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          // The button that opened the dialog is replaced by the "confirmed" line: focus that,
          // not the page.
          const confirmed = confirmedId.current;
          confirmedId.current = null;
          const status = confirmed ? document.getElementById(impactStatusId(confirmed)) : null;
          if (status) {
            event.preventDefault();
            status.focus();
          }
        }}
      >
        <AlertDialogTitle>{t('confirmTitle', { name })}</AlertDialogTitle>
        <AlertDialogDescription>
          {option && option.addsAllergens.length > 0
            ? t('confirmAdds', {
                allergens: new Intl.ListFormat(locale, { type: 'conjunction' }).format(
                  option.addsAllergens.map((code) => allergenName(code, locale)),
                ),
              })
            : t('confirmAddsNone')}
        </AlertDialogDescription>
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
            {pending ? tCommon('working') : t('confirm')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
