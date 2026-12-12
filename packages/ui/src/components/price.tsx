import { type ComponentProps } from 'react';

import { cn } from '../lib/cn.js';

export interface PriceProps extends ComponentProps<'span'> {
  /** Already formatted base-currency amount, e.g. "$6.50" (`formatPrice` in shared/money). */
  primary: string;
  /**
   * Already formatted other currency, e.g. "580,000 LBP"; null or omitted when the restaurant
   * hides it or the rate is unknown (ADR-051).
   */
  secondary?: string | null | undefined;
}

/**
 * Base currency on top, the other one below in muted 13 px (UX §6.2). Each amount is isolated with <bdi> so Western
 * digits and currency symbols keep their order inside Arabic (RTL) text.
 */
export function Price({ primary, secondary, className, ...props }: PriceProps) {
  return (
    <span
      data-slot="price"
      className={cn('inline-flex flex-col items-end tabular-nums', className)}
      {...props}
    >
      <bdi className="font-semibold text-ink">{primary}</bdi>
      {secondary ? <bdi className="text-caption text-muted">{secondary}</bdi> : null}
    </span>
  );
}
