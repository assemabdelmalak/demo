'use client';

import { Dialog as SheetPrimitive } from 'radix-ui';
import { type ComponentProps } from 'react';

import { cn } from '../lib/cn.js';
import { useThemeScopeProps } from '../theme/theme-scope.js';

export const Sheet = SheetPrimitive.Root;
export const SheetTrigger = SheetPrimitive.Trigger;
export const SheetClose = SheetPrimitive.Close;

/** `start`/`end` are logical sides, so a side sheet opens from the correct edge in RTL. */
export type SheetSide = 'bottom' | 'start' | 'end';

const SIDE_CLASSES: Record<SheetSide, string> = {
  bottom:
    'inset-x-0 bottom-0 max-h-[90dvh] rounded-t-sheet data-[state=open]:animate-[sheet-in-bottom_var(--duration-sheet)_ease-out]',
  // Logical sides: in RTL the start edge is the right one, so the slide comes from there.
  start:
    'inset-y-0 start-0 h-full w-[min(24rem,90vw)] ltr:data-[state=open]:animate-[sheet-in-left_var(--duration-sheet)_ease-out] rtl:data-[state=open]:animate-[sheet-in-right_var(--duration-sheet)_ease-out]',
  end: 'inset-y-0 end-0 h-full w-[min(24rem,90vw)] ltr:data-[state=open]:animate-[sheet-in-right_var(--duration-sheet)_ease-out] rtl:data-[state=open]:animate-[sheet-in-left_var(--duration-sheet)_ease-out]',
};

export interface SheetContentProps extends ComponentProps<typeof SheetPrimitive.Content> {
  side?: SheetSide;
}

/**
 * Radix Dialog underneath: focus is trapped while open and returned to the trigger on close (UX §9).
 * It slides in from its side over 220 ms (UX §5); it closes at once, so a sheet closed by a route
 * change (the diner's dish sheet) and one closed by state behave the same.
 */
export function SheetContent({
  side = 'bottom',
  className,
  style,
  children,
  ...props
}: SheetContentProps) {
  // The portal mounts under <body>, outside the ThemeProvider's element.
  const theme = useThemeScopeProps();
  return (
    <SheetPrimitive.Portal>
      <SheetPrimitive.Overlay
        data-slot="sheet-overlay"
        className="fixed inset-0 z-40 bg-black/40 data-[state=open]:animate-[sheet-overlay-in_var(--duration-sheet)_ease-out]"
      />
      <SheetPrimitive.Content
        data-slot="sheet-content"
        className={cn(
          'fixed z-50 flex flex-col gap-4 overflow-y-auto bg-surface p-4 text-ink shadow-xl',
          SIDE_CLASSES[side],
          className,
        )}
        {...theme}
        style={{ ...theme?.style, ...style }}
        {...props}
      >
        {children}
      </SheetPrimitive.Content>
    </SheetPrimitive.Portal>
  );
}

export function SheetTitle({ className, ...props }: ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn('text-title font-semibold', className)}
      {...props}
    />
  );
}

export function SheetDescription({
  className,
  ...props
}: ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn('text-small text-muted', className)}
      {...props}
    />
  );
}
