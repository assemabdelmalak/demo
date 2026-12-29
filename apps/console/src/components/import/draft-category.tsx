'use client';

import { Pencil } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { useForm } from 'react-hook-form';

import { CATEGORY_NAME_MAX, type LocalizedText } from '@radd/shared';
import { Button } from '@radd/ui';

import { type SaveOutcome } from './draft-dish-form';
import { DraftTexts } from './draft-texts';

import { SubmitButton } from '@/components/auth/submit-button';
import { LocalizedNameFields, shownLocales } from '@/components/menu/localized-name-fields';
import { useReportChanges, useUnsavedChanges } from '@/components/unsaved/unsaved-changes';
import { type DraftCategory, type ReviewRules } from '@/lib/import-review';
import { localizedName } from '@/lib/menu-categories';
import { type LocalizedForm, localizedFromForm, localizedToForm } from '@/lib/restaurant-settings';

/** Around a category's heading or form, and its dishes. */
export const categoryAnchor = (id: string) => `draft-category-${id}`;

/** A category's heading as it was read, with a button to change it. */
export function DraftCategoryHeading({
  category,
  rules,
  onEdit,
}: {
  category: DraftCategory;
  rules: ReviewRules;
  onEdit: () => void;
}) {
  const t = useTranslations('imports.review');
  const tLanguage = useTranslations('contentLanguage');
  const locale = useLocale();
  const name = localizedName(category.name, locale, rules.defaultLocale) || t('noHeading');
  return (
    <div className="flex items-start justify-between gap-2">
      <div className="flex min-w-0 flex-col">
        <h4
          data-focus-heading=""
          tabIndex={-1}
          className="flex flex-col text-body font-semibold outline-none"
        >
          {name === t('noHeading') ? (
            name
          ) : (
            <DraftTexts
              text={category.name}
              meta={category.translationMeta}
              field="name"
              first={rules.defaultLocale}
              className="not-first:text-small not-first:font-normal"
            />
          )}
        </h4>
        {category.name[rules.defaultLocale]?.trim() ? null : (
          <p className="text-small">
            {t('categoryNeedsName', { language: tLanguage(rules.defaultLocale) })}
          </p>
        )}
      </div>
      <Button
        variant="ghost"
        size="icon"
        className="shrink-0"
        aria-label={t('renameCategory', { name })}
        onClick={onEdit}
      >
        <Pencil aria-hidden="true" />
      </Button>
    </div>
  );
}

/** A category's names, in place of its heading. */
export function DraftCategoryForm({
  category,
  rules,
  enabledLocales,
  saving,
  onSave,
  onCancel,
  onDirtyChange,
}: {
  category: DraftCategory;
  rules: ReviewRules;
  enabledLocales: readonly string[];
  saving: boolean;
  onSave: (name: LocalizedText) => Promise<SaveOutcome>;
  onCancel: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const t = useTranslations('imports.review');
  const tCategory = useTranslations('menu.group');
  const form = useForm<{ name: LocalizedForm }>({
    defaultValues: { name: localizedToForm(category.name) },
  });
  const {
    register,
    getValues,
    setFocus,
    formState: { errors, isDirty },
  } = form;
  useUnsavedChanges(isDirty);
  useReportChanges(form.subscribe, onDirtyChange);
  const locales = shownLocales(enabledLocales, localizedToForm(category.name));
  const { defaultLocale } = rules;
  const start = useRef(defaultLocale);
  useEffect(() => {
    setFocus(`name.${start.current}`);
  }, [setFocus]);

  const save = async () => {
    if (saving) return;
    form.clearErrors();
    const { name } = getValues();
    const tooLong = locales.find((locale) => name[locale].trim().length > CATEGORY_NAME_MAX);
    if (tooLong) {
      form.setError(`name.${tooLong}`, { type: 'too_big' }, { shouldFocus: true });
      return;
    }
    if (name[defaultLocale].trim() === '') {
      form.setError(`name.${defaultLocale}`, { type: 'custom' }, { shouldFocus: true });
      return;
    }
    const outcome = await onSave(localizedFromForm(name) ?? {});
    if (!outcome.saved && outcome.failure) {
      form.setError(`name.${defaultLocale}`, { type: 'server' });
    }
  };

  return (
    <form
      noValidate
      className="flex flex-col gap-3 rounded-card border-2 border-primary bg-card p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <LocalizedNameFields
        locales={locales}
        defaultLocale={defaultLocale}
        register={register}
        errors={errors}
        label={(language) => tCategory('name', { language })}
        messageField="categoryName"
      />
      <div className="flex flex-wrap gap-2">
        <SubmitButton pending={saving}>{t('form.save')}</SubmitButton>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t('form.cancel')}
        </Button>
      </div>
    </form>
  );
}
