'use client';

import { AlertDialog as AlertDialogPrimitive } from 'radix-ui';
import { type ComponentProps } from 'react';

import { buttonVariants } from './button.js';
import { modalOverlayClasses, modalPanelClasses } from './dialog.js';
import { cn } from '../lib/cn.js';
import { useThemeScopeProps } from '../theme/theme-scope.js';

/**
 * A confirmation that must be answered (e.g. "Old printed codes will stop working"): it does not
 * close on an outside click, and focus starts on Cancel, so Enter never confirms by accident.
 */
export const AlertDialog = AlertDialogPrimitive.Root;
export const AlertDialogTrigger = AlertDialogPrimitive.Trigger;

export function AlertDialogContent({
  className,
  style,
  ...props
}: ComponentProps<typeof AlertDialogPrimitive.Content>) {
  const theme = useThemeScopeProps();
  return (
    <AlertDialogPrimitive.Portal>
      <AlertDialogPrimitive.Overlay
        data-slot="alert-dialog-overlay"
        className={modalOverlayClasses}
      />
      <AlertDialogPrimitive.Content
        data-slot="alert-dialog-content"
        className={cn(modalPanelClasses, className)}
        {...theme}
        style={{ ...theme?.style, ...style }}
        {...props}
      />
    </AlertDialogPrimitive.Portal>
  );
}

export function AlertDialogTitle({
  className,
  ...props
}: ComponentProps<typeof AlertDialogPrimitive.Title>) {
  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      className={cn('text-title font-semibold', className)}
      {...props}
    />
  );
}

export function AlertDialogDescription({
  className,
  ...props
}: ComponentProps<typeof AlertDialogPrimitive.Description>) {
  return (
    <AlertDialogPrimitive.Description
      data-slot="alert-dialog-description"
      className={cn('text-body text-muted', className)}
      {...props}
    />
  );
}

export function AlertDialogFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-dialog-footer"
      className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
      {...props}
    />
  );
}

export interface AlertDialogActionProps extends ComponentProps<typeof AlertDialogPrimitive.Action> {
  /** `danger` for actions that destroy or retire something. */
  tone?: 'primary' | 'danger';
}

export function AlertDialogAction({
  className,
  tone = 'primary',
  ...props
}: AlertDialogActionProps) {
  return (
    <AlertDialogPrimitive.Action
      data-slot="alert-dialog-action"
      className={cn(buttonVariants({ variant: tone }), className)}
      {...props}
    />
  );
}

export function AlertDialogCancel({
  className,
  ...props
}: ComponentProps<typeof AlertDialogPrimitive.Cancel>) {
  return (
    <AlertDialogPrimitive.Cancel
      data-slot="alert-dialog-cancel"
      className={cn(buttonVariants({ variant: 'secondary' }), className)}
      {...props}
    />
  );
}
