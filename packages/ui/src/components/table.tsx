import { type ComponentProps } from 'react';

import { cn } from '../lib/cn.js';

/**
 * Plain semantic table parts (screens build behaviour on top, e.g. with TanStack Table). The
 * wrapper scrolls sideways on a narrow phone instead of the page. With an `aria-label` it is a
 * named region and a Tab stop, so keyboard users can scroll a table with no controls in it
 * (axe: scrollable-region-focusable).
 */
export function Table({
  className,
  wrapperClassName,
  'aria-label': ariaLabel,
  ...props
}: ComponentProps<'table'> & { wrapperClassName?: string }) {
  return (
    <div
      data-slot="table-wrapper"
      {...(ariaLabel ? { role: 'region', 'aria-label': ariaLabel, tabIndex: 0 } : {})}
      className={cn('relative w-full overflow-x-auto rounded-button', wrapperClassName)}
    >
      <table
        data-slot="table"
        className={cn('w-full border-collapse text-start text-small', className)}
        {...props}
      />
    </div>
  );
}

export function TableHeader({ className, ...props }: ComponentProps<'thead'>) {
  return (
    <thead data-slot="table-header" className={cn('border-b border-line', className)} {...props} />
  );
}

export function TableBody({ className, ...props }: ComponentProps<'tbody'>) {
  return (
    <tbody
      data-slot="table-body"
      className={cn('[&_tr:last-child]:border-0', className)}
      {...props}
    />
  );
}

export function TableRow({ className, ...props }: ComponentProps<'tr'>) {
  return (
    <tr
      data-slot="table-row"
      className={cn('border-b border-line data-[state=selected]:bg-line/40', className)}
      {...props}
    />
  );
}

export function TableHead({ className, scope = 'col', ...props }: ComponentProps<'th'>) {
  return (
    <th
      data-slot="table-head"
      scope={scope}
      className={cn('h-11 px-3 text-start align-middle font-semibold text-muted', className)}
      {...props}
    />
  );
}

export function TableCell({ className, ...props }: ComponentProps<'td'>) {
  return (
    <td data-slot="table-cell" className={cn('px-3 py-2 align-middle', className)} {...props} />
  );
}

export function TableCaption({ className, ...props }: ComponentProps<'caption'>) {
  return (
    <caption
      data-slot="table-caption"
      className={cn('mt-2 caption-bottom text-caption text-muted', className)}
      {...props}
    />
  );
}
