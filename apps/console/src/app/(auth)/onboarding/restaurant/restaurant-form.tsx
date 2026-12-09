'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';

import { useApiClient } from '@radd/api-client/react';
import { type CreateRestaurantInput, CURRENCIES, LOCALES } from '@radd/shared';
import { Field, Input, SegmentedControl, SegmentedControlItem } from '@radd/ui';

import { FailureAlert, useFieldMessage } from '@/components/auth/form-messages';
import { SubmitButton } from '@/components/auth/submit-button';
import { MenuLinkPreview } from '@/components/restaurant/menu-link';
import { SlugCheckStatus, useSlugAvailability } from '@/components/restaurant/slug-check';
import { richTags } from '@/components/rich-text';
import { type Failure, runApi } from '@/lib/auth-errors';
import { RESTAURANT_ONBOARDING_PATH, restaurantPath, signInHref } from '@/lib/navigation';
import {
  type CreateRestaurantForm,
  createRestaurantResolver,
  serverFieldErrors,
} from '@/lib/restaurant-settings';
import { suggestSlug } from '@/lib/slug';
import { useIdempotentMutation } from '@/lib/use-idempotent-mutation';

/**
 * "Create your restaurant" (ADR-036): the name, its menu link, the main language and the
 * currency of the menu's prices. Everything else starts with defaults (ADR-037) and is set in
 * Settings, where the owner lands next.
 */
export function RestaurantForm({
  initialLocale,
  menuLinkBase,
}: {
  initialLocale: CreateRestaurantForm['defaultLocale'];
  /** The diner's menu link up to the slug (`lib/menu-link.ts`). */
  menuLinkBase: string;
}) {
  const t = useTranslations('createRestaurant');
  const tLanguage = useTranslations('language.name');
  const tCurrency = useTranslations('currency');
  const message = useFieldMessage();
  const router = useRouter();
  const api = useApiClient();
  const [failure, setFailure] = useState<Failure | null>(null);
  // The link follows the name until the owner edits it themselves.
  const slugEdited = useRef(false);
  const localeLabel = useId();
  const localeHint = useId();
  const currencyLabel = useId();
  const currencyHint = useId();
  const slugStatusId = useId();
  const slugPreviewId = useId();

  // Retrying after a lost answer replays the first result instead of creating a second
  // restaurant (ADR-015, ADR-046).
  const createRestaurant = useIdempotentMutation((body: CreateRestaurantInput, key) =>
    runApi(() =>
      api.POST('/v1/restaurants', { body, params: { header: { 'idempotency-key': key } } }),
    ),
  );

  const {
    control,
    register,
    handleSubmit,
    setError,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<CreateRestaurantForm, unknown, CreateRestaurantInput>({
    resolver: createRestaurantResolver,
    defaultValues: { name: '', slug: '', defaultLocale: initialLocale, baseCurrency: 'USD' },
  });
  const slug = useWatch({ control, name: 'slug' });
  const slugStatus = useSlugAvailability(slug);

  const onSubmit = async (input: CreateRestaurantInput) => {
    setFailure(null);
    if (slugStatus === 'taken') {
      setError('slug', { type: 'taken' }, { shouldFocus: true });
      return;
    }
    const result = await createRestaurant(input);
    if (result.ok) {
      router.replace(restaurantPath(result.data.id, 'settings'));
      return;
    }
    if (result.failure.kind === 'code' && result.failure.code === 'UNAUTHENTICATED') {
      router.replace(signInHref(RESTAURANT_ONBOARDING_PATH));
      return;
    }
    const fields = serverFieldErrors(result.failure, (path) =>
      path.startsWith('name') ? 'name' : path,
    );
    for (const [path, type] of Object.entries(fields)) {
      if (path === 'name' || path === 'slug') setError(path, { type }, { shouldFocus: true });
    }
    // A taken address is said at the field; anything else above the form.
    if (!('slug' in fields && fields.slug === 'taken')) setFailure(result.failure);
  };

  return (
    <form
      noValidate
      onSubmit={(event) => void handleSubmit(onSubmit)(event)}
      className="flex flex-col gap-5"
    >
      <FailureAlert failure={failure} />
      <Field
        label={t('name')}
        hint={t('nameHint')}
        error={message('restaurantName', errors.name)}
        required
      >
        {(wiring) => (
          <Input
            {...wiring}
            autoComplete="organization"
            {...register('name', {
              onChange: (event: { target: { value: string } }) => {
                if (!slugEdited.current) setValue('slug', suggestSlug(event.target.value));
              },
            })}
          />
        )}
      </Field>
      <div className="flex flex-col gap-1.5">
        <Field
          label={t('slug')}
          hint={t.rich('slugHint', richTags)}
          error={message('slug', errors.slug)}
          required
        >
          {(wiring) => (
            <Input
              {...wiring}
              aria-describedby={[wiring['aria-describedby'], slugPreviewId, slugStatusId]
                .filter(Boolean)
                .join(' ')}
              dir="ltr"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              {...register('slug', {
                onChange: () => {
                  slugEdited.current = true;
                },
              })}
            />
          )}
        </Field>
        <MenuLinkPreview id={slugPreviewId} base={menuLinkBase} slug={slug} />
        <SlugCheckStatus id={slugStatusId} status={slugStatus} />
      </div>
      <div className="flex flex-col gap-1.5">
        <p id={localeLabel} className="text-small font-semibold">
          {t('defaultLocale')}
        </p>
        <Controller
          control={control}
          name="defaultLocale"
          render={({ field }) => (
            <SegmentedControl
              aria-labelledby={localeLabel}
              aria-describedby={localeHint}
              value={field.value}
              onValueChange={field.onChange}
              className="flex w-full"
            >
              {LOCALES.map((locale) => (
                <SegmentedControlItem key={locale} value={locale} lang={locale}>
                  {tLanguage(locale)}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
          )}
        />
        <p id={localeHint} className="text-caption text-muted">
          {t('defaultLocaleHint')}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <p id={currencyLabel} className="text-small font-semibold">
          {t('baseCurrency')}
        </p>
        <Controller
          control={control}
          name="baseCurrency"
          render={({ field }) => (
            <SegmentedControl
              aria-labelledby={currencyLabel}
              aria-describedby={currencyHint}
              value={field.value}
              onValueChange={field.onChange}
              className="flex w-full"
            >
              {CURRENCIES.map((currency) => (
                <SegmentedControlItem key={currency} value={currency}>
                  {tCurrency(currency)}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
          )}
        />
        <p id={currencyHint} className="text-caption text-muted">
          {t('baseCurrencyHint')}
        </p>
      </div>
      <SubmitButton pending={isSubmitting}>{t('submit')}</SubmitButton>
    </form>
  );
}
