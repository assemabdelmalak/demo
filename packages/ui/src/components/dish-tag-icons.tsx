import { Flame, Leaf, type LucideProps, Star } from 'lucide-react';

import { cn } from '../lib/cn.js';

/*
 * The small icons in a dish row (UX §6.2): a leaf for vegan, one chilli per spice level, a star
 * for the chef's pick. They are decoration: the row writes each one's meaning for screen readers
 * beside it.
 */

export function VeganIcon({ className, ...props }: LucideProps) {
  return <Leaf aria-hidden className={cn('size-4 text-success', className)} {...props} />;
}

export function SpiceIcon({ className, ...props }: LucideProps) {
  return <Flame aria-hidden className={cn('size-4 text-danger', className)} {...props} />;
}

export function ChefPickIcon({ className, ...props }: LucideProps) {
  return (
    <Star aria-hidden className={cn('size-4 fill-current text-warning', className)} {...props} />
  );
}
