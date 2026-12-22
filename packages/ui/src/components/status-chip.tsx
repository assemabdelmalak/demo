import { type ComponentProps } from 'react';

import { cn } from '../lib/cn.js';

/**
 * The six states of an ordered dish (UX §6.5, P4-T07), shared by the diner's Table sheet and the
 * staff screens: a draft, waiting for staff, in the kitchen, ready, served, and not accepted.
 */
export type StatusTone = 'draft' | 'waiting' | 'kitchen' | 'ready' | 'served' | 'refused';

/**
 * The filled tones use the system colours, which carry meaning and never follow a restaurant's
 * theme (UX §3); white on each of them is above AA, so a chip reads the same on a dark theme.
 * A draft is only an outline in the theme's own colours.
 */
const TONES: Record<StatusTone, string> = {
  draft: 'border-line bg-surface text-ink',
  waiting: 'border-transparent bg-warning text-white',
  kitchen: 'border-transparent bg-info text-white',
  ready: 'border-transparent bg-success text-white',
  served: 'border-transparent bg-allergen-unknown text-white',
  refused: 'border-transparent bg-danger text-white',
};

export interface StatusChipProps extends ComponentProps<'span'> {
  tone: StatusTone;
}

/**
 * A small label that names a state in words ("In the kitchen"); the colour only repeats what the
 * words say (WCAG 1.4.1). Not a button: chips that toggle are `Chip`.
 */
export function StatusChip({ tone, className, ...props }: StatusChipProps) {
  return (
    <span
      data-slot="status-chip"
      data-tone={tone}
      className={cn(
        'inline-flex w-fit shrink-0 items-center rounded-chip border px-2 py-0.5 text-caption font-semibold',
        TONES[tone],
        className,
      )}
      {...props}
    />
  );
}
