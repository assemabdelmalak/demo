'use client';

import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { Controller } from 'react-hook-form';

import { MENU_LAYOUTS, type MenuLayout } from '@radd/shared';
import { SegmentedControl, SegmentedControlItem } from '@radd/ui';

import { SectionFooter, SettingsSection } from './settings-section';
import { useSettingsForm } from './use-settings-form';

import { FailureAlert } from '@/components/auth/form-messages';
import {
  type MenuLayoutForm,
  menuLayoutResolver,
  menuLayoutToForm,
  type RestaurantDetail,
} from '@/lib/restaurant-settings';

/**
 * How diners move through the menu (ADR-050): every category on one page, or one category at a
 * time. The owner chooses; diners get no switch. Like every setting but the rate, diners see it
 * at the next publish.
 */
export function MenuLayoutSection({
  restaurant,
  onSaved,
}: {
  restaurant: RestaurantDetail;
  onSaved: (restaurant: RestaurantDetail) => void;
}) {
  const t = useTranslations('settings.layout');
  const id = useId();
  const { form, failure, submit } = useSettingsForm<MenuLayoutForm, MenuLayoutForm>({
    restaurant,
    toForm: menuLayoutToForm,
    resolver: menuLayoutResolver,
    onSaved,
  });
  const {
    control,
    formState: { isSubmitting },
  } = form;

  return (
    <SettingsSection id="layout" title={t('title')} description={t('description')}>
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-5">
        <FailureAlert failure={failure} />
        <Controller
          control={control}
          name="menuLayout"
          render={({ field }) => (
            <div className="flex flex-col gap-1.5">
              <p id={`${id}-label`} className="text-small font-semibold">
                {t('choice')}
              </p>
              <SegmentedControl
                aria-labelledby={`${id}-label`}
                aria-describedby={`${id}-hint`}
                value={field.value}
                onValueChange={(next) => {
                  field.onChange(next);
                }}
                className="grid w-full grid-cols-1 min-[400px]:grid-cols-2"
              >
                {MENU_LAYOUTS.map((layout) => (
                  <SegmentedControlItem
                    key={layout}
                    value={layout}
                    className="h-auto justify-start gap-3 py-2 text-start"
                  >
                    <LayoutPicture layout={layout} />
                    {t(`layouts.${layout}`)}
                  </SegmentedControlItem>
                ))}
              </SegmentedControl>
              {/* The chosen layout's consequence, read with the group and updated as it changes. */}
              <p id={`${id}-hint`} className="text-caption text-muted">
                {t(`hints.${field.value}`)}
              </p>
            </div>
          )}
        />
        <SectionFooter pending={isSubmitting} />
      </form>
    </SettingsSection>
  );
}

/**
 * A small drawing of a phone showing the layout: a row of tabs, then dish rows. One list shows
 * two categories one after the other; one category at a time shows the chosen tab and its
 * dishes only. Decoration: the option's name says the same in words.
 */
function LayoutPicture({ layout }: { layout: MenuLayout }) {
  const row = <span className="h-1 w-full rounded-chip bg-muted/60" />;
  const heading = <span className="h-1 w-1/2 rounded-chip bg-ink/70" />;
  return (
    <span
      aria-hidden="true"
      className="flex h-14 w-9 shrink-0 flex-col gap-1 rounded-input border border-line bg-surface p-1"
    >
      <span className="flex gap-0.5">
        <span className="h-1.5 flex-1 rounded-chip bg-primary" />
        <span className="h-1.5 flex-1 rounded-chip bg-muted/60" />
        <span className="h-1.5 flex-1 rounded-chip bg-muted/60" />
      </span>
      {layout === 'list' ? (
        <>
          {heading}
          {row}
          {row}
          {heading}
          {row}
        </>
      ) : (
        <>
          {heading}
          {row}
          {row}
          {row}
          {row}
        </>
      )}
    </span>
  );
}
