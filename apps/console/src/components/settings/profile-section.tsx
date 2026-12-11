'use client';

import { useTranslations } from 'next-intl';
import { useId, useMemo, useRef, useState } from 'react';
import { Controller, type FieldError, useWatch } from 'react-hook-form';

import { type Locale, LOCALES } from '@radd/shared';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '@radd/ui';

import { SectionFooter, SettingsSection } from './settings-section';
import { useSettingsForm } from './use-settings-form';

import { FailureAlert, useFieldMessage } from '@/components/auth/form-messages';
import { MenuLinkPreview } from '@/components/restaurant/menu-link';
import { SlugCheckStatus, useSlugAvailability } from '@/components/restaurant/slug-check';
import { richTags } from '@/components/rich-text';
import { menuLink } from '@/lib/menu-link';
import {
  type LocalizedForm,
  profileResolver,
  type ProfileForm,
  type ProfileInput,
  profileToForm,
  type RestaurantDetail,
} from '@/lib/restaurant-settings';

/** The languages to show inputs for: the enabled ones, and any other that already has text. */
function shownLocales(restaurant: RestaurantDetail, ...texts: LocalizedForm[]): Locale[] {
  return LOCALES.filter(
    (locale) =>
      restaurant.enabledLocales.includes(locale) ||
      texts.some((text) => text[locale].trim() !== ''),
  );
}

/** Every IANA timezone this browser knows, with the saved one first if it is not among them. */
function timeZones(current: string): string[] {
  const known = Intl.supportedValuesOf('timeZone');
  return known.includes(current) ? known : [current, ...known];
}

const zoneLabel = (zone: string) => zone.replaceAll('_', ' ');

export function ProfileSection({
  restaurant,
  onSaved,
  menuLinkBase,
}: {
  restaurant: RestaurantDetail;
  onSaved: (restaurant: RestaurantDetail) => void;
  /** The diner's menu link up to the slug (`lib/menu-link.ts`). */
  menuLinkBase: string;
}) {
  const t = useTranslations('settings.profile');
  const tLanguage = useTranslations('contentLanguage');
  const message = useFieldMessage();
  const slugStatusId = useId();
  const slugPreviewId = useId();
  const locked = restaurant.slugChangedAt !== null;

  // The slug may change once (ADR-037), so a change is confirmed first.
  const [confirming, setConfirming] = useState(false);
  const answer = useRef<((confirmed: boolean) => void) | null>(null);
  const confirmSlugChange = () =>
    new Promise<boolean>((resolve) => {
      answer.current = resolve;
      setConfirming(true);
    });
  const settle = (confirmed: boolean) => {
    setConfirming(false);
    answer.current?.(confirmed);
    answer.current = null;
  };

  const { form, failure, submit } = useSettingsForm<ProfileForm, ProfileInput>({
    restaurant,
    toForm: profileToForm,
    resolver: profileResolver,
    onSaved,
    beforeSave: async (input) => {
      if (input.slug === restaurant.slug) return true;
      if (slugStatus === 'taken') {
        form.setError('slug', { type: 'taken' }, { shouldFocus: true });
        return false;
      }
      return confirmSlugChange();
    },
  });
  const {
    control,
    register,
    formState: { errors, isSubmitting },
  } = form;
  const [slug, names] = useWatch({ control, name: ['slug', 'name'] });
  const slugStatus = useSlugAvailability(locked ? restaurant.slug : slug, restaurant.slug);
  const locales = shownLocales(restaurant, profileToForm(restaurant).name, names);
  const zones = useMemo(() => timeZones(restaurant.timezone), [restaurant.timezone]);
  const nameError = (locale: Locale): { type?: FieldError['type'] } | undefined =>
    errors.name?.[locale] ?? (locale === locales[0] ? errors.name : undefined);

  const localizedInputs = (
    field: 'name' | 'description' | 'address',
    label: string,
    messageField: 'restaurantName' | 'description' | 'address',
    multiline = false,
  ) =>
    locales.map((locale) => (
      <Field
        key={`${field}-${locale}`}
        label={t(label, { language: tLanguage(locale) })}
        hint={field === 'name' && locale === locales[0] ? t('nameHint') : undefined}
        error={message(
          messageField,
          field === 'name' ? nameError(locale) : errors[field]?.[locale],
        )}
      >
        {(wiring) =>
          multiline ? (
            <Textarea
              {...wiring}
              lang={locale}
              dir={locale === 'ar' ? 'rtl' : 'ltr'}
              rows={3}
              {...register(`${field}.${locale}`)}
            />
          ) : (
            <Input
              {...wiring}
              lang={locale}
              dir={locale === 'ar' ? 'rtl' : 'ltr'}
              {...register(`${field}.${locale}`)}
            />
          )
        }
      </Field>
    ));

  return (
    <SettingsSection id="profile" title={t('title')} description={t('description')}>
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
        <FailureAlert failure={failure} />
        {localizedInputs('name', 'name', 'restaurantName')}
        <div className="flex flex-col gap-1.5">
          <Field
            label={t('slug')}
            hint={locked ? t('slugLocked') : t('slugOnce')}
            error={message('slug', errors.slug)}
          >
            {(wiring) => (
              <Input
                {...wiring}
                aria-describedby={[
                  wiring['aria-describedby'],
                  slugPreviewId,
                  locked ? null : slugStatusId,
                ]
                  .filter(Boolean)
                  .join(' ')}
                dir="ltr"
                readOnly={locked}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                {...register('slug')}
              />
            )}
          </Field>
          <MenuLinkPreview id={slugPreviewId} base={menuLinkBase} slug={slug} />
          {locked ? null : <SlugCheckStatus id={slugStatusId} status={slugStatus} />}
        </div>
        {localizedInputs('description', 'descriptionLabel', 'description', true)}
        {localizedInputs('address', 'address', 'address')}
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t('city')} error={message('city', errors.city)}>
            {(wiring) => <Input {...wiring} autoComplete="address-level2" {...register('city')} />}
          </Field>
          <Field label={t('phone')} hint={t('phoneHint')} error={message('phone', errors.phone)}>
            {(wiring) => (
              <Input {...wiring} type="tel" dir="ltr" autoComplete="tel" {...register('phone')} />
            )}
          </Field>
          <Field
            label={t('whatsapp')}
            hint={t.rich('whatsappHint', richTags)}
            error={message('whatsappNumber', errors.whatsappNumber)}
          >
            {(wiring) => <Input {...wiring} type="tel" dir="ltr" {...register('whatsappNumber')} />}
          </Field>
          <Field
            label={t('instagram')}
            hint={t.rich('instagramHint', richTags)}
            error={message('instagramHandle', errors.instagramHandle)}
          >
            {(wiring) => (
              <Input
                {...wiring}
                dir="ltr"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                {...register('instagramHandle')}
              />
            )}
          </Field>
        </div>
        <Field
          label={t('timezone')}
          hint={t('timezoneHint')}
          error={message('timezone', errors.timezone)}
        >
          {(wiring) => (
            <Controller
              control={control}
              name="timezone"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger {...wiring} ref={field.ref} onBlur={field.onBlur} dir="ltr">
                    {/* Given, so the saved zone shows before the list exists (server render). */}
                    <SelectValue>{zoneLabel(field.value)}</SelectValue>
                  </SelectTrigger>
                  <SelectContent dir="ltr">
                    {zones.map((zone) => (
                      <SelectItem key={zone} value={zone}>
                        {zoneLabel(zone)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          )}
        </Field>
        <SectionFooter pending={isSubmitting} />
      </form>
      <AlertDialog
        open={confirming}
        onOpenChange={(open) => {
          if (!open) settle(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>{t('slugConfirm.title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t.rich('slugConfirm.body', {
              ...richTags,
              old: menuLink(menuLinkBase, restaurant.slug),
            })}
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('slugConfirm.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                settle(true);
              }}
            >
              {t('slugConfirm.confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  );
}
