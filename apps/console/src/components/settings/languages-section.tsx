'use client';

import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { Controller } from 'react-hook-form';

import { LOCALES } from '@radd/shared';
import { Checkbox, Label } from '@radd/ui';

import { ChoiceField, SectionFooter, SettingsSection } from './settings-section';
import { useSettingsForm } from './use-settings-form';

import { FailureAlert, useFieldMessage } from '@/components/auth/form-messages';
import {
  type LanguagesForm,
  languagesResolver,
  languagesToForm,
  type RestaurantDetail,
} from '@/lib/restaurant-settings';

export function LanguagesSection({
  restaurant,
  onSaved,
}: {
  restaurant: RestaurantDetail;
  onSaved: (restaurant: RestaurantDetail) => void;
}) {
  const t = useTranslations('settings.languages');
  const tLanguage = useTranslations('language.name');
  const message = useFieldMessage();
  const id = useId();
  const { form, failure, submit } = useSettingsForm<LanguagesForm, LanguagesForm>({
    restaurant,
    toForm: languagesToForm,
    resolver: languagesResolver,
    onSaved,
  });
  const {
    control,
    formState: { errors, isSubmitting },
  } = form;
  const enabledError = message('enabledLocales', errors.enabledLocales);
  // Language names in their own language, as language pickers show them.
  const options = LOCALES.map((locale) => ({
    value: locale,
    label: tLanguage(locale),
    lang: locale,
  }));

  return (
    <SettingsSection id="languages" title={t('title')} description={t('description')}>
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
        <FailureAlert failure={failure} />
        <Controller
          control={control}
          name="defaultLocale"
          render={({ field }) => (
            <ChoiceField
              label={t('default')}
              hint={t('defaultHint')}
              value={field.value}
              options={options}
              onValueChange={field.onChange}
            />
          )}
        />
        <Controller
          control={control}
          name="enabledLocales"
          render={({ field }) => (
            <fieldset
              className="flex flex-col gap-2"
              aria-describedby={[`${id}-hint`, enabledError ? `${id}-error` : null]
                .filter(Boolean)
                .join(' ')}
            >
              <legend className="mb-1.5 text-small font-semibold">{t('enabled')}</legend>
              {LOCALES.map((locale) => (
                <div key={locale} className="flex min-h-11 items-center gap-3">
                  <Checkbox
                    id={`${id}-${locale}`}
                    checked={field.value.includes(locale)}
                    onCheckedChange={(checked) => {
                      field.onChange(
                        checked === true
                          ? [...field.value, locale]
                          : field.value.filter((value) => value !== locale),
                      );
                    }}
                    {...(locale === LOCALES[0] ? { ref: field.ref } : {})}
                  />
                  <Label htmlFor={`${id}-${locale}`} lang={locale}>
                    {tLanguage(locale)}
                  </Label>
                </div>
              ))}
              <p id={`${id}-hint`} className="text-caption text-muted">
                {t('enabledHint')}
              </p>
              {enabledError ? (
                <p id={`${id}-error`} className="text-caption font-semibold text-danger-text">
                  {enabledError}
                </p>
              ) : null}
            </fieldset>
          )}
        />
        <SectionFooter pending={isSubmitting} />
      </form>
    </SettingsSection>
  );
}
