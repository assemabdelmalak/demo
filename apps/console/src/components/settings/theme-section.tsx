'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useId } from 'react';
import { Controller, useWatch } from 'react-hook-form';

import {
  AA_TEXT,
  Alert,
  Button,
  contrastRatio,
  Field,
  Input,
  isHexColor,
  PRESET_IDS,
  PRESETS,
  Price,
  resolveTheme,
  SegmentedControl,
  SegmentedControlItem,
  ThemeProvider,
} from '@radd/ui';

import { SectionFooter, SettingsSection } from './settings-section';
import { useSettingsForm } from './use-settings-form';

import { FailureAlert, useFieldMessage } from '@/components/auth/form-messages';
import { richTags } from '@/components/rich-text';
import { latinDigitsLocale } from '@/lib/numbers';
import { restaurantName } from '@/lib/restaurant-name';
import {
  type RestaurantDetail,
  type ThemeForm,
  type ThemeInput,
  themeResolver,
  themeToForm,
} from '@/lib/restaurant-settings';

/** Primary colours need 3:1 against the menu's background to be seen (WCAG 1.4.11). */
const AA_NON_TEXT = 3;

/**
 * Contrast problems of a theme as the owner is editing it: the colour against the menu's
 * background, and the text the diner app puts on it (black or white, whichever reads better,
 * `readableOn`). Only an owner-picked colour can fail; the presets pass.
 */
export function themeWarnings(form: ThemeForm) {
  const theme = resolveTheme({
    preset: form.preset,
    ...(isHexColor(form.primaryColor) ? { primaryColor: form.primaryColor } : {}),
  });
  const surface = contrastRatio(theme.primary, theme.surface);
  const text = contrastRatio(theme.onPrimary, theme.primary);
  return {
    theme,
    surface: surface < AA_NON_TEXT ? surface : null,
    text: text < AA_TEXT ? text : null,
  };
}

export function ThemeSection({
  restaurant,
  onSaved,
}: {
  restaurant: RestaurantDetail;
  onSaved: (restaurant: RestaurantDetail) => void;
}) {
  const t = useTranslations('settings.theme');
  const locale = useLocale();
  const message = useFieldMessage();
  const id = useId();
  const { form, failure, submit } = useSettingsForm<ThemeForm, ThemeInput>({
    restaurant,
    toForm: themeToForm,
    resolver: themeResolver,
    onSaved,
    mapPath: (path) => path.replace(/^theme\./, ''),
  });
  const {
    control,
    register,
    setValue,
    formState: { errors, isSubmitting },
  } = form;
  const [preset, primaryColor] = useWatch({ control, name: ['preset', 'primaryColor'] });
  const current = { preset, primaryColor };
  const warnings = themeWarnings(current);
  const ratio = (value: number) =>
    new Intl.NumberFormat(latinDigitsLocale(locale), { maximumFractionDigits: 1 }).format(value);

  return (
    <SettingsSection id="theme" title={t('title')} description={t('description')}>
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
        <FailureAlert failure={failure} />
        <div className="flex flex-col gap-1.5">
          <p id={`${id}-preset`} className="text-small font-semibold">
            {t('preset')}
          </p>
          <Controller
            control={control}
            name="preset"
            render={({ field }) => (
              <SegmentedControl
                aria-labelledby={`${id}-preset`}
                value={field.value}
                onValueChange={field.onChange}
                className="grid w-full grid-cols-1 min-[400px]:grid-cols-2 sm:grid-cols-3"
              >
                {PRESET_IDS.map((preset) => (
                  <SegmentedControlItem key={preset} value={preset} className="justify-start gap-3">
                    <span
                      aria-hidden="true"
                      className="flex shrink-0 -space-x-1 rtl:space-x-reverse"
                    >
                      {(['surface', 'primary', 'accent'] as const).map((role) => (
                        <span
                          key={role}
                          className="size-4 rounded-chip border border-line"
                          style={{ backgroundColor: PRESETS[preset][role] }}
                        />
                      ))}
                    </span>
                    {t(`presets.${preset}`)}
                  </SegmentedControlItem>
                ))}
              </SegmentedControl>
            )}
          />
        </div>
        <Field
          label={t('primary')}
          hint={t.rich('primaryHint', richTags)}
          error={message('primaryColor', errors.primaryColor)}
        >
          {(wiring) => (
            <div className="flex flex-wrap items-center gap-2">
              <Input
                {...wiring}
                dir="ltr"
                className="max-w-40"
                placeholder={PRESETS[current.preset].primary}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                {...register('primaryColor')}
              />
              <input
                type="color"
                aria-label={t('pick')}
                className="size-11 cursor-pointer rounded-input border border-line bg-surface p-1"
                value={warnings.theme.primary}
                onChange={(event) => {
                  setValue('primaryColor', event.target.value, { shouldDirty: true });
                }}
              />
              {current.primaryColor ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setValue('primaryColor', '', { shouldDirty: true });
                  }}
                >
                  {t('reset')}
                </Button>
              ) : null}
            </div>
          )}
        </Field>
        {warnings.surface !== null || warnings.text !== null ? (
          <Alert tone="info">
            {warnings.surface !== null ? (
              <p>{t('contrastSurface', { ratio: ratio(warnings.surface) })}</p>
            ) : null}
            {warnings.text !== null ? (
              <p>{t('contrastText', { ratio: ratio(warnings.text) })}</p>
            ) : null}
          </Alert>
        ) : null}
        <ThemePreview theme={current} name={restaurantName(restaurant, locale)} />
        <SectionFooter pending={isSubmitting} />
      </form>
    </SettingsSection>
  );
}

/**
 * A few lines of the diner menu in the chosen theme. Primary is used only behind its own
 * readable text (the "Add" pill), as the diner app does, so the preview stays legible even while
 * a warning is shown. It is a picture of the menu, not a working one: nothing in it is focusable.
 */
function ThemePreview({ theme, name }: { theme: ThemeForm; name: string }) {
  const t = useTranslations('settings.theme');
  const id = useId();
  return (
    <figure aria-labelledby={id} className="flex flex-col gap-2">
      <figcaption id={id} className="text-small font-semibold">
        {t('preview')}
      </figcaption>
      <ThemeProvider
        theme={isHexColor(theme.primaryColor) ? theme : { preset: theme.preset }}
        className="flex max-w-sm flex-col gap-3 rounded-sheet border border-line bg-surface p-4 text-ink"
      >
        <p className="text-title font-semibold">{name}</p>
        <p className="text-small font-semibold text-muted">{t('previewCategory')}</p>
        <div className="flex items-start justify-between gap-3 border-t border-line pt-3">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-dish font-semibold">{t('previewDish')}</p>
            <p className="text-caption text-muted">{t('previewDescription')}</p>
            <span className="self-start rounded-chip border border-line px-2 py-0.5 text-caption">
              {t('previewTag')}
            </span>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-2">
            <Price primary={t('previewPrice')} />
            <span className="rounded-button bg-primary px-4 py-1.5 text-small font-semibold text-on-primary">
              {t('previewAdd')}
            </span>
          </div>
        </div>
      </ThemeProvider>
    </figure>
  );
}
