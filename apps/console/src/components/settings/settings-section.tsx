'use client';

import { useTranslations } from 'next-intl';
import { type ReactNode, useId } from 'react';

import { Label, SegmentedControl, SegmentedControlItem, Switch } from '@radd/ui';

import { SubmitButton } from '@/components/auth/submit-button';

/**
 * One settings section: a card with its heading (an `h2` under the page's `h1`), a sentence on
 * what it is for, and its own form, saved on its own (ADR-047).
 */
export function SettingsSection({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="flex scroll-mt-20 flex-col gap-5 rounded-sheet border border-border bg-card p-4 sm:p-6"
    >
      <header className="flex flex-col gap-1">
        <h2 id={`${id}-title`} className="text-dish font-semibold">
          {title}
        </h2>
        <p className="text-small text-muted">{description}</p>
      </header>
      {children}
    </section>
  );
}

/**
 * Save, and what saving does for diners: "Publish to show this to diners" for everything but
 * the exchange rate, which passes its own note (ADR-037).
 */
export function SectionFooter({
  pending,
  label,
  note,
}: {
  pending: boolean;
  label?: string;
  note?: string;
}) {
  const t = useTranslations('settings');
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <SubmitButton pending={pending}>{label ?? t('save')}</SubmitButton>
      <p className="text-caption text-muted">{note ?? t('sectionNote')}</p>
    </div>
  );
}

/** A switch with its label and a sentence under it, the whole row a click target. */
export function SwitchField({
  label,
  hint,
  checked,
  onCheckedChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-0.5">
        <Label htmlFor={id}>{label}</Label>
        {hint ? (
          <p id={`${id}-hint`} className="text-caption text-muted">
            {hint}
          </p>
        ) : null}
      </div>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        {...(hint ? { 'aria-describedby': `${id}-hint` } : {})}
      />
    </div>
  );
}

/**
 * One choice out of a few (a radio group), with its label and hint. `vertical` stacks long
 * labels, so they never squeeze side by side on a phone.
 */
export function ChoiceField<V extends string>({
  label,
  hint,
  value,
  options,
  onValueChange,
  vertical = false,
}: {
  label: string;
  hint?: ReactNode;
  value: V;
  options: readonly { value: V; label: string; lang?: string }[];
  onValueChange: (value: V) => void;
  vertical?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <p id={`${id}-label`} className="text-small font-semibold">
        {label}
      </p>
      <SegmentedControl
        aria-labelledby={`${id}-label`}
        {...(hint ? { 'aria-describedby': `${id}-hint` } : {})}
        value={value}
        onValueChange={(next) => {
          onValueChange(next as V);
        }}
        orientation={vertical ? 'vertical' : 'horizontal'}
        className={vertical ? 'flex w-full flex-col' : 'flex w-full'}
      >
        {options.map((option) => (
          <SegmentedControlItem
            key={option.value}
            value={option.value}
            {...(option.lang ? { lang: option.lang } : {})}
            className={vertical ? 'justify-start text-start' : undefined}
          >
            {option.label}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
      {hint ? (
        <p id={`${id}-hint`} className="text-caption text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
