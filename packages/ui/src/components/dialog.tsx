'use client';

import { X } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { type ComponentProps } from 'react';

import { cn } from '../lib/cn.js';
import { useThemeScopeProps } from '../theme/theme-scope.js';

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

/**
 * Centred with logical insets and auto margins (no transforms), so it stays centred in RTL and
 * leaves a 16 px gutter on a 360 px phone. Shared by Dialog and AlertDialog.
 */
export const modalPanelClasses =
  'fixed inset-x-4 top-1/2 z-50 mx-auto flex max-h-[90dvh] max-w-lg -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-sheet bg-surface p-6 text-ink shadow-xl outline-none';
export const modalOverlayClasses = 'fixed inset-0 z-40 bg-black/40';

export interface DialogContentProps extends ComponentProps<typeof DialogPrimitive.Content> {
  /** Accessible name of the corner close button; without it there is none (Escape still closes). */
  closeLabel?: string;
}

/** Radix Dialog: focus is trapped while open and returned to the trigger on close (UX §9). */
export function DialogContent({
  className,
  style,
  children,
  closeLabel,
  ...props
}: DialogContentProps) {
  // The portal mounts under <body>, outside a ThemeProvider's element (as in SheetContent).
  const theme = useThemeScopeProps();
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay data-slot="dialog-overlay" className={modalOverlayClasses} />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(modalPanelClasses, closeLabel ? 'pe-14' : null, className)}
        {...theme}
        style={{ ...theme?.style, ...style }}
        {...props}
      >
        {children}
        {closeLabel ? (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            className="absolute end-2 top-2 inline-flex size-11 items-center justify-center rounded-button text-muted hover:bg-line/40 hover:text-ink"
          >
            <X aria-hidden="true" className="size-5" />
            <span className="sr-only">{closeLabel}</span>
          </DialogPrimitive.Close>
        ) : null}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function DialogTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn('text-title font-semibold', className)}
      {...props}
    />
  );
}

export function DialogDescription({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn('text-body text-muted', className)}
      {...props}
    />
  );
}

/** Actions at the end: stacked full width on a phone (primary on top), in a row from `sm`. */
export function DialogFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
      {...props}
    />
  );
}
