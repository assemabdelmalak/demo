'use client';

import { useRouter } from 'next/navigation';

import { type OrderingMode } from '@radd/shared';
import { Button, cn } from '@radd/ui';

import { dishCta, PHASE_4_FEATURES } from '@/lib/dish-cta';
import { type DishState } from '@/lib/menu-availability';
import { seatStore, useSeat } from '@/lib/seat';

/**
 * The dish sheet's bottom button (UX §6.3, ADR-052), worked out on the phone: the sheet's address
 * names no table, so where the diner sits comes from the table page underneath (`seatStore`).
 *
 * - **join** ("Join table to order"): closes the sheet and asks the table page to open its join
 *   sheet (P4-T02.b);
 * - **add** ("Add to my order"): `DishChoices` shows it with the quantity (P4-T05.b), so nothing
 *   shows here;
 * - **ask** (the assistant, Phase 7) and **none**: nothing.
 *
 * `data-cta` names the button the diner gets, for tests. `inBar` puts the button inside the
 * sheet's sticky price bar; without one the button brings its own sticky bar.
 */
export function DishCtaButton({
  orderingMode,
  dishState,
  joinLabel,
  inBar,
}: {
  /** The published menu's mode; the table's own mode wins when the diner is at a table. */
  orderingMode: OrderingMode;
  dishState: DishState;
  joinLabel: string;
  inBar: boolean;
}) {
  const router = useRouter();
  const { seat, orderingMode: tableMode } = useSeat();
  const cta = dishCta({
    orderingMode: tableMode ?? orderingMode,
    seat,
    dishState,
    features: PHASE_4_FEATURES,
  });
  if (cta.kind !== 'join') {
    return <div hidden data-testid="dish-cta" data-cta={cta.kind} />;
  }
  return (
    <div
      data-testid="dish-cta"
      data-cta={cta.kind}
      className={cn(
        !inBar &&
          'sticky bottom-0 -mx-4 border-t border-line bg-surface px-4 py-3 [&>button]:w-full',
        inBar && '[&>button]:w-full',
      )}
    >
      <Button
        type="button"
        onClick={() => {
          // The sheet goes first: the join sheet opens over the table's menu, not over the dish.
          seatStore.askToJoin();
          router.back();
        }}
      >
        {joinLabel}
      </Button>
    </div>
  );
}
