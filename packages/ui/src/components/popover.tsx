'use client';

import { Popover as PopoverPrimitive } from 'radix-ui';
import { type ComponentProps } from 'react';

import { cn } from '../lib/cn.js';
import { useThemeScopeProps } from '../theme/theme-scope.js';

// Radix Popover: Escape and an outside click close it and focus returns to the trigger.
export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverAnchor = PopoverPrimitive.Anchor;
export const PopoverClose = PopoverPrimitive.Close;

export function PopoverContent({
  className,
  align = 'start',
  sideOffset = 6,
  style,
  ...props
}: ComponentProps<typeof PopoverPrimitive.Content>) {
  const theme = useThemeScopeProps();
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          'z-50 w-72 max-w-[calc(100vw-2rem)] rounded-button border border-line bg-surface p-4 text-ink shadow-lg outline-none',
          className,
        )}
        {...theme}
        style={{ ...theme?.style, ...style }}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}
