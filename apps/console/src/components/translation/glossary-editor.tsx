'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useRef, useState } from 'react';
import { type Path, useFieldArray, useForm, useWatch } from 'react-hook-form';

import { type Glossary, GLOSSARY_MAX_TERMS, type GlossaryInput, type Locale } from '@radd/shared';
import { Button, Field, Input, useToast } from '@radd/ui';

import { useSaveGlossary } from './use-translation-api';

import { FailureAlert, useFieldMessage } from '@/components/auth/form-messages';
import { SubmitButton } from '@/components/auth/submit-button';
import { shownLocales } from '@/components/menu/localized-name-fields';
import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { useUnsavedChanges } from '@/components/unsaved/unsaved-changes';
import { type Failure } from '@/lib/auth-errors';
import { serverFieldErrors } from '@/lib/restaurant-settings';
import {
  type GlossaryForm,
  glossaryPath,
  glossaryResolver,
  glossaryToForm,
  newTerm,
} from '@/lib/translations';

/**
 * The glossary (P6-T04.b, ADR-079): each word in the menu's languages, with a hint for the translation. It is
 * saved as a whole, and changes nothing that is on the menu already.
 */
export function GlossaryEditor({
  restaurantId,
  initial,
  enabledLocales,
  defaultLocale,
}: {
  restaurantId: string;
  initial: Glossary;
  enabledLocales: readonly Locale[];
  defaultLocale: Locale;
}) {
  const t = useTranslations('translation.glossary');
  const tLanguage = useTranslations('contentLanguage');
  const message = useFieldMessage();
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const save = useSaveGlossary(restaurantId);
  const [failure, setFailure] = useState<Failure | null>(null);
  const add = useRef<HTMLButtonElement>(null);
  const resolver = useMemo(() => glossaryResolver(defaultLocale), [defaultLocale]);
  const form = useForm<GlossaryForm, unknown, GlossaryInput>({
    resolver,
    defaultValues: glossaryToForm(initial),
  });
  const {
    control,
    register,
    formState: { errors, isSubmitting, isDirty },
  } = form;
  useUnsavedChanges(isDirty);
  const rows = useFieldArray({ control, name: 'terms' });
  const terms = useWatch({ control, name: 'terms' });
  const locales = shownLocales(enabledLocales, ...terms.map(({ term }) => term));

  const submit = form.handleSubmit(async (input) => {
    setFailure(null);
    const result = await save(input);
    if (result.ok) {
      form.reset(glossaryToForm(result.data));
      toast({ title: t('saved'), tone: 'success' });
      return;
    }
    if (signedOut(result.failure)) return;
    const fields = serverFieldErrors(result.failure, (path) => glossaryPath(path, defaultLocale));
    for (const [path, type] of Object.entries(fields)) {
      form.setError(path as Path<GlossaryForm>, { type }, { shouldFocus: true });
    }
    setFailure(result.failure);
  });

  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
      <FailureAlert failure={failure} />
      {rows.fields.length === 0 ? (
        <p className="text-small text-muted">{t('empty')}</p>
      ) : (
        <ol className="flex flex-col gap-3" aria-label={t('listLabel')}>
          {rows.fields.map((row, index) => {
            const rowErrors = errors.terms?.[index];
            const number = index + 1;
            return (
              <li key={row.id}>
                <fieldset className="flex flex-col gap-3 rounded-card border border-border bg-card p-3">
                  <legend className="px-1 text-small font-semibold">{t('word', { number })}</legend>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {locales.map((locale) => (
                      <Field
                        key={locale}
                        label={t('in', { language: tLanguage(locale) })}
                        error={message(
                          terms[index]?.term[locale].trim() ? 'glossaryTerm' : 'glossaryEmpty',
                          rowErrors?.term?.[locale],
                        )}
                      >
                        {(wiring) => (
                          <Input
                            {...wiring}
                            lang={locale}
                            dir={locale === 'ar' ? 'rtl' : 'ltr'}
                            autoComplete="off"
                            {...register(`terms.${index}.term.${locale}`)}
                          />
                        )}
                      </Field>
                    ))}
                  </div>
                  <Field
                    label={t('notes')}
                    hint={t('notesHint')}
                    error={message('glossaryNotes', rowErrors?.notes)}
                  >
                    {(wiring) => (
                      <Input
                        {...wiring}
                        dir="auto"
                        autoComplete="off"
                        {...register(`terms.${index}.notes`)}
                      />
                    )}
                  </Field>
                  <Button
                    type="button"
                    variant="ghost"
                    className="self-end text-danger-text"
                    onClick={() => {
                      rows.remove(index);
                      add.current?.focus();
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                    {t('remove', { number })}
                  </Button>
                </fieldset>
              </li>
            );
          })}
        </ol>
      )}
      {rows.fields.length < GLOSSARY_MAX_TERMS ? (
        <Button
          ref={add}
          type="button"
          variant="secondary"
          className="self-start"
          onClick={() => {
            rows.append(newTerm(), { shouldFocus: true });
          }}
        >
          <Plus aria-hidden="true" />
          {t('add')}
        </Button>
      ) : (
        <p className="text-small text-muted">{t('full', { count: GLOSSARY_MAX_TERMS })}</p>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <SubmitButton pending={isSubmitting}>{t('save')}</SubmitButton>
        <p className="text-caption text-muted">{t('note')}</p>
      </div>
    </form>
  );
}
