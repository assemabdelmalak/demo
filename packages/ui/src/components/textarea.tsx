import { type ComponentProps } from 'react';

import { inputClasses } from './input.js';
import { cn } from '../lib/cn.js';

/** Multi-line text with the Input look; grows by hand only (no auto-resize that jumps the page). */
export function Textarea({ className, rows = 4, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      rows={rows}
      className={cn(inputClasses, 'min-h-24 resize-y py-2 leading-relaxed', className)}
      {...props}
    />
  );
}
