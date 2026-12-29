'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { type Path, useFieldArray, useForm, useWatch } from 'react-hook-form';

import {
  DIET_TAGS,
  ITEM_TAGS,
  type Locale,
  MAX_INGREDIENTS,
  MAX_MODIFIER_OPTIONS,
  MAX_VARIANTS,
} from '@radd/shared';
import {
  Button,
  Chip,
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '@radd/ui';

import { FailureAlert, useFieldMessage } from '@/components/auth/form-messages';
import { SubmitButton } from '@/components/auth/submit-button';
import { shownLocales } from '@/components/menu/localized-name-fields';
import { SwitchField } from '@/components/settings/settings-section';
import { useReportChanges, useUnsavedChanges } from '@/components/unsaved/unsaved-changes';
import { type Failure } from '@/lib/auth-errors';
import {
  type DraftCategory,
  type DraftDishForm as FormValues,
  draftFieldGroup,
  newDraftOption,
  newPrice,
  refusedPaths,
  type ReviewRules,
} from '@/lib/import-review';
import { localizedName } from '@/lib/menu-categories';
import { toggleTag } from '@/lib/menu-items';
import { localizedToForm } from '@/lib/restaurant-settings';

const direction = (locale: Locale) => (locale === 'ar' ? 'rtl' : 'ltr');

/** What came of a try to save: the fields to mark, a failure to say, or nothing when it is saved. */
export type SaveOutcome =
  { saved: true } | { saved: false; errors?: Record<string, string>; failure?: Failure | null };

/**
 * The fields of a draft dish, in place of its card, so that the photo stays beside it (P6-T03.b): every
 * field that was read, or only a name, a category and prices for a dish the reading left out. `onSave`
 * checks and sends; the form shows what is wrong at its field.
 */
export function DraftDishForm({
  title,
  initial,
  full,
  categories,
  rules,
  enabledLocales,
  saving,
  acceptLabel,
  saveLabel,
  beforeButtons,
  onSave,
  onCancel,
  onDirtyChange,
}: {
  title: string;
  initial: FormValues;
  /** False for a dish the reading left out: the rest can be edited once it is there. */
  full: boolean;
  categories: readonly DraftCategory[];
  rules: ReviewRules;
  enabledLocales: readonly string[];
  saving: boolean;
  /** The main button, which saves and accepts; without it only saving is offered. */
  acceptLabel: string | null;
  saveLabel: string;
  /** What to look at before pressing one: the printed prices and the flags. */
  beforeButtons?: ReactNode;
  onSave: (values: FormValues, accept: boolean) => Promise<SaveOutcome>;
  onCancel: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const t = useTranslations('imports.review');
  const tDish = useTranslations('menu.dish');
  const tGroup = useTranslations('menu.group');
  const tLanguage = useTranslations('contentLanguage');
  const message = useFieldMessage();
  const uiLanguage = useLocale();
  const id = useId();
  const { currency, defaultLocale } = rules;
  const [failure, setFailure] = useState<Failure | null>(null);
  const form = useForm<FormValues>({ defaultValues: initial });
  const {
    control,
    register,
    getValues,
    setValue,
    formState: { errors, isDirty },
  } = form;
  useUnsavedChanges(isDirty);
  useReportChanges(form.subscribe, onDirtyChange);
  const prices = useFieldArray({ control, name: 'prices' });
  const options = useFieldArray({ control, name: 'options' });
  const ingredients = useFieldArray({ control, name: 'ingredients' });
  const values = useWatch({ control }) as FormValues;
  const locales = shownLocales(
    enabledLocales,
    ...[initial, values].flatMap((one) => [
      one.name,
      one.description,
      ...one.prices.map(({ label }) => label),
      ...one.options.map(({ name }) => name),
      ...one.ingredients.map(({ name }) => name),
    ]),
  );

  // The form takes the place of the button that opened it.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: 'nearest' });
  }, []);

  const errorAt = (path: string) => {
    let node: unknown = errors;
    for (const part of path.split('.')) {
      node = node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined;
    }
    return message(draftFieldGroup(path), node as { type?: string } | undefined);
  };

  const save = async (accept: boolean) => {
    if (saving) return;
    setFailure(null);
    form.clearErrors();
    const outcome = await onSave(getValues(), accept);
    if (outcome.saved) return;
    const refused =
      outcome.failure?.kind === 'code'
        ? refusedPaths(outcome.failure.fields ?? [], defaultLocale)
        : [];
    const wrong = {
      ...outcome.errors,
      ...Object.fromEntries(refused.map((path) => [path, 'server'])),
    };
    Object.entries(wrong).forEach(([path, type], index) => {
      form.setError(path as Path<FormValues>, { type }, { shouldFocus: index === 0 });
    });
    setFailure(outcome.failure ?? null);
  };

  const texts = (
    path: string,
    label: (language: string) => string,
    { required = false, long = false } = {},
  ) =>
    locales.map((locale) => {
      const at = `${path}.${locale}`;
      const Control = long ? Textarea : Input;
      return (
        <Field
          key={locale}
          label={label(tLanguage(locale))}
          required={required && locale === defaultLocale}
          error={errorAt(at)}
        >
          {(wiring) => (
            <Control
              {...wiring}
              lang={locale}
              dir={direction(locale)}
              {...(long ? { rows: 2 } : { autoComplete: 'off' })}
              {...register(at as Path<FormValues>)}
            />
          )}
        </Field>
      );
    });
  const price = (path: string, label: string, hint?: string) => (
    <Field label={label} hint={hint} error={errorAt(path)}>
      {(wiring) => (
        <Input
          {...wiring}
          dir="ltr"
          inputMode="decimal"
          autoComplete="off"
          className="sm:max-w-48"
          {...register(path as Path<FormValues>)}
        />
      )}
    </Field>
  );
  const remove = (label: string, press: () => void) => (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="self-start text-danger-text"
      onClick={press}
    >
      <Trash2 aria-hidden="true" />
      {label}
    </Button>
  );
  const add = (label: string, press: () => void) => (
    <Button type="button" size="sm" variant="secondary" className="self-start" onClick={press}>
      <Plus aria-hidden="true" />
      {label}
    </Button>
  );
  const row = 'flex flex-col gap-3 rounded-input border border-border p-3';
  const legend = 'px-1 text-small font-semibold';

  return (
    <form
      noValidate
      aria-labelledby={`${id}-title`}
      data-testid="draft-dish-form"
      className="flex flex-col gap-5 rounded-card border-2 border-primary bg-card p-3"
      onSubmit={(event) => {
        event.preventDefault();
        // Enter saves. Accepting takes a press of its own button, beside what there is to look at.
        void save(false);
      }}
    >
      <h5
        id={`${id}-title`}
        ref={heading}
        tabIndex={-1}
        className="text-body font-semibold outline-none"
      >
        {title}
      </h5>
      {texts('name', (language) => tDish('name', { language }), { required: true })}

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1.5 text-small font-semibold">{t('form.prices')}</legend>
        {prices.fields.map((field, index) => {
          const number = index + 1;
          // One price needs no size, unless the menu prints one.
          const several =
            prices.fields.length > 1 ||
            locales.some((locale) => (initial.prices[index]?.label[locale] ?? '') !== '');
          const priceField = price(
            `prices.${String(index)}.price`,
            tDish('price', { currency }),
            tDish(`priceHint.${currency}`),
          );
          if (!several) return <div key={field.id}>{priceField}</div>;
          return (
            <fieldset key={field.id} className={row}>
              <legend className={legend}>{tDish('size', { number })}</legend>
              {texts(
                `prices.${String(index)}.label`,
                (language) => tDish('sizeName', { language }),
                {
                  required: prices.fields.length > 1,
                },
              )}
              {priceField}
              {prices.fields.length > 1
                ? remove(tDish('removeSize', { number }), () => {
                    prices.remove(index);
                  })
                : null}
            </fieldset>
          );
        })}
        {prices.fields.length < MAX_VARIANTS
          ? add(tDish('addSize'), () => {
              prices.append(newPrice());
            })
          : null}
      </fieldset>

      {full
        ? texts('description', (language) => tDish('description', { language }), { long: true })
        : null}

      <Field label={tDish('category')} error={errorAt('categoryId')}>
        {(wiring) => (
          <Select
            value={values.categoryId}
            onValueChange={(value) => {
              setValue('categoryId', value, { shouldDirty: true });
            }}
          >
            <SelectTrigger {...wiring}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {categories.map((category) => (
                <SelectItem key={category.id} value={category.id}>
                  {localizedName(category.name, uiLanguage, defaultLocale) || t('noHeading')}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>

      {full ? (
        <>
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1.5 text-small font-semibold">{t('form.ingredients')}</legend>
            {ingredients.fields.map((field, index) => (
              <fieldset key={field.id} className={row}>
                <legend className={legend}>{tDish('ingredient', { number: index + 1 })}</legend>
                {texts(
                  `ingredients.${String(index)}.name`,
                  (language) => tDish('ingredientName', { language }),
                  { required: true },
                )}
                {remove(tDish('removeIngredient', { number: index + 1 }), () => {
                  ingredients.remove(index);
                })}
              </fieldset>
            ))}
            {ingredients.fields.length < MAX_INGREDIENTS
              ? add(tDish('addIngredient'), () => {
                  ingredients.append({ name: localizedToForm(null) });
                })
              : null}
          </fieldset>

          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1.5 text-small font-semibold">{t('form.options')}</legend>
            {options.fields.map((field, index) => (
              <fieldset key={field.id} className={row}>
                <legend className={legend}>{tGroup('option', { number: index + 1 })}</legend>
                {texts(
                  `options.${String(index)}.name`,
                  (language) => tGroup('optionName', { language }),
                  { required: true },
                )}
                {price(
                  `options.${String(index)}.price`,
                  tGroup('extraPrice', { currency }),
                  t('form.optionPriceHint'),
                )}
                {remove(tGroup('removeOption', { number: index + 1 }), () => {
                  options.remove(index);
                })}
              </fieldset>
            ))}
            {options.fields.length < MAX_MODIFIER_OPTIONS
              ? add(tGroup('addOption'), () => {
                  options.append(newDraftOption());
                })
              : null}
          </fieldset>

          <Tags
            label={tDish('diets')}
            hint={t('form.dietsHint')}
            values={DIET_TAGS}
            chosen={values.dietTags}
            nameOf={(tag) => tDish(`diet.${tag}`)}
            onChange={(next) => {
              setValue('dietTags', next, { shouldDirty: true });
            }}
          />
          <Tags
            label={tDish('tags')}
            hint={tDish('tagsHint')}
            values={ITEM_TAGS}
            chosen={values.tags}
            nameOf={(tag) => tDish(`tag.${tag}`)}
            onChange={(next) => {
              setValue('tags', next, { shouldDirty: true });
            }}
          />
          <SwitchField
            label={t('spicy')}
            checked={values.spicy}
            onCheckedChange={(spicy) => {
              setValue('spicy', spicy, { shouldDirty: true });
            }}
          />
        </>
      ) : null}

      {beforeButtons}
      <FailureAlert failure={failure} />
      <div className="flex flex-wrap items-center gap-2">
        {acceptLabel ? (
          <Button type="button" aria-disabled={saving} onClick={() => void save(true)}>
            {acceptLabel}
          </Button>
        ) : null}
        <SubmitButton pending={saving} variant={acceptLabel ? 'secondary' : 'primary'}>
          {saveLabel}
        </SubmitButton>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t('form.cancel')}
        </Button>
      </div>
    </form>
  );
}

function Tags<T extends string>({
  label,
  hint,
  values,
  chosen,
  nameOf,
  onChange,
}: {
  label: string;
  hint: string;
  values: readonly T[];
  chosen: readonly T[];
  nameOf: (tag: T) => string;
  onChange: (next: T[]) => void;
}) {
  const id = useId();
  return (
    <div
      role="group"
      aria-labelledby={`${id}-label`}
      aria-describedby={`${id}-hint`}
      className="flex flex-col gap-1.5"
    >
      <p id={`${id}-label`} className="text-small font-semibold">
        {label}
      </p>
      <div className="flex flex-wrap gap-2">
        {values.map((tag) => (
          <Chip
            key={tag}
            selected={chosen.includes(tag)}
            onClick={() => {
              onChange(toggleTag(chosen, tag, values));
            }}
          >
            {nameOf(tag)}
          </Chip>
        ))}
      </div>
      <p id={`${id}-hint`} className="text-caption text-muted">
        {hint}
      </p>
    </div>
  );
}
