'use client';

import { Switch as SwitchPrimitive } from 'radix-ui';
import { type ComponentProps } from 'react';

import { cn } from '../lib/cn.js';

/**
 * An on/off control (`role="switch"`, `aria-checked`), e.g. "Available today". The track is
 * 44 × 24 px; an invisible margin brings the tap target to 44 px high (UX §9). The thumb moves
 * towards the end side, so it slides left in RTL. Pair it with a Label or `aria-label`.
 */
export function Switch({ className, ...props }: ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-chip border-2 border-transparent transition-colors before:absolute before:-inset-y-2.5 before:-inset-x-1 before:content-[''] disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary data-[state=unchecked]:bg-muted",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block size-5 rounded-chip bg-surface shadow transition-transform data-[state=checked]:translate-x-5 data-[state=unchecked]:translate-x-0 rtl:data-[state=checked]:-translate-x-5"
      />
    </SwitchPrimitive.Root>
  );
}
