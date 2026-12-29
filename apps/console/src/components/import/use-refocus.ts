'use client';

import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';

/** How long a button that was pressed may take to go. */
const WAIT_MS = 1_000;

const headingIn = (part: Element | null | undefined) =>
  part?.querySelector<HTMLElement>('[data-focus-heading]');

/**
 * Moves the focus on when the button that had it is gone (P6-T03.b): to the dish or category it was about
 * (`anchor`, an element's ID), else to the dish that took its `place` in the list, else to the page's
 * heading. Only a dish further on may scroll the page. A focus that is still somewhere is left alone.
 */
export function useRefocus(
  list: RefObject<HTMLElement | null>,
  fallback: RefObject<HTMLElement | null>,
): (anchor: string | null, place?: number) => void {
  const wanted = useRef<{ anchor: string | null; place: number | undefined } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [, setAsked] = useState(0);

  // After every render: the answer that takes the button away can be drawn a moment later.
  useEffect(() => {
    const active = document.activeElement;
    if (!wanted.current || (active && active !== document.body)) return;
    const { anchor, place } = wanted.current;
    wanted.current = null;
    const own = anchor ? headingIn(document.getElementById(anchor)) : null;
    const dishes = [...(list.current?.querySelectorAll('[data-dish]') ?? [])];
    const next = place === undefined ? null : headingIn(dishes[Math.min(place, dishes.length - 1)]);
    if (own) own.focus({ preventScroll: true });
    else if (next) next.focus();
    else fallback.current?.focus({ preventScroll: true });
  });
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );

  return useCallback((anchor, place) => {
    wanted.current = { anchor, place };
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      wanted.current = null;
    }, WAIT_MS);
    setAsked((times) => times + 1);
  }, []);
}
