'use client';

import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';

import { Sheet, SheetClose, SheetContent } from '@radd/ui';

import { dishLinkId } from '@/lib/dish-link';

function focusDishLink(dishId: string): void {
  document.getElementById(dishLinkId(dishId))?.focus({ preventScroll: true });
}

/**
 * The dish sheet over the menu (UX §6.3, ADR-052). Opening a dish from the menu is a navigation
 * to the dish's own address, which the `@sheet` slot shows here while the menu stays underneath:
 * the address can be shared or reloaded (it then opens the dish's page), and the phone's back
 * gesture closes the sheet like any page. Closing it here (the close button, Escape, a tap
 * outside) goes back the same way. Radix traps the focus inside and announces the title; when
 * the sheet goes, by either way, the focus returns to the dish's row.
 */
export function DishSheet({
  dishId,
  closeLabel,
  children,
}: {
  dishId: string;
  closeLabel: string;
  children: ReactNode;
}) {
  const router = useRouter();
  // The back gesture unmounts the sheet without closing it, so Radix has nothing to return the
  // focus to: put it back on the row once the menu is the page again.
  useEffect(
    () => () => {
      requestAnimationFrame(() => {
        focusDishLink(dishId);
      });
    },
    [dishId],
  );

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) router.back();
      }}
    >
      <SheetContent
        side="bottom"
        aria-describedby={undefined}
        className="mx-auto max-w-md"
        data-testid="dish-sheet"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusDishLink(dishId);
        }}
      >
        <div className="flex justify-end">
          <SheetClose
            className="-me-2 -mt-2 inline-flex size-11 items-center justify-center rounded-button text-title"
            aria-label={closeLabel}
          >
            <span aria-hidden>×</span>
          </SheetClose>
        </div>
        {children}
      </SheetContent>
    </Sheet>
  );
}
