'use client';

import { RadioGroup as RadioGroupPrimitive } from 'radix-ui';
import { type ComponentProps } from 'react';

import { cn } from '../lib/cn.js';

/**
 * One choice out of a few, side by side (e.g. an allergen's Contains / May contain / Free /
 * Not confirmed). A radio group underneath: one Tab stop, arrow keys move and select (mirrored
 * in RTL by DirectionProvider), and screen readers announce "2 of 4". Give it an `aria-label`
 * or `aria-labelledby`.
 */
export function SegmentedControl({
  className,
  orientation = 'horizontal',
  ...props
}: ComponentProps<typeof RadioGroupPrimitive.Root>) {
  return (
    <RadioGroupPrimitive.Root
      data-slot="segmented-control"
      orientation={orientation}
      className={cn(
        'inline-flex flex-wrap gap-1 rounded-button border border-muted bg-surface p-1',
        className,
      )}
      {...props}
    />
  );
}

export function SegmentedControlItem({
  className,
  ...props
}: ComponentProps<typeof RadioGroupPrimitive.Item>) {
  return (
    <RadioGroupPrimitive.Item
      data-slot="segmented-control-item"
      className={cn(
        'inline-flex min-h-11 min-w-11 flex-1 items-center justify-center gap-1.5 rounded-input px-3 text-small font-semibold text-ink transition-colors hover:bg-line/40 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary data-[state=checked]:text-on-primary [&_svg]:size-4 [&_svg]:shrink-0',
        className,
      )}
      {...props}
    />
  );
}
