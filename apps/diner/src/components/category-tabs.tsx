'use client';

import Link from 'next/link';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { type MenuLayout } from '@radd/shared';
import { cn } from '@radd/ui';

import { useCategoryViewEvent } from '@/components/menu-analytics';
import { categoryHref, pickActiveSection } from '@/lib/menu-page';

/**
 * How far under the tabs a category must start to count as the one being read. A tab's jump
 * leaves its category 64 px from the top (the page's `scroll-padding-top`), under the 45 px tabs:
 * inside the line.
 */
const SPY_LINE_PX = 24;

const tabClass = (active: boolean) =>
  cn(
    'inline-flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 text-small font-semibold',
    active ? 'border-primary text-ink' : 'border-transparent text-muted',
  );

/**
 * The sticky category tabs (UX §6.2, ADR-050). Server-rendered links, so they work with no
 * JavaScript; this component only adds what needs it.
 * - One list: each tab jumps to its category; the underline follows the scroll (scroll-spy:
 *   the last category that starts just under the tabs, measured once per frame).
 * - One category at a time: each tab is the category's own address; after a switch made further
 *   down the page, the page returns to the top of the new category, just under the tabs.
 * The underlined tab is scrolled into view within the row, and reported as looked at once it
 * stays a second (P3-T07.b).
 */
export function CategoryTabs({
  tabs,
  layout,
  activeId,
  path,
  label,
  search,
}: {
  tabs: readonly { id: string; name: string }[];
  layout: MenuLayout;
  /** The category the page opened on (one list: the first; one at a time: the one shown). */
  activeId: string | null;
  /** The page's path, for the category addresses. */
  path: string;
  label: string;
  /** The search button (P3-T05.a) at the row's end; while it is open the tabs hide (CSS). */
  search?: ReactNode;
}) {
  const [spied, setSpied] = useState(activeId);
  const active = layout === 'list' ? spied : activeId;
  const anchorRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const lastActive = useRef(active);
  const shownCategory = useRef(activeId);
  const order = tabs.map((tab) => tab.id).join(' ');
  useCategoryViewEvent(active);

  // Scroll-spy, one list only: measured once per frame while the page scrolls.
  useEffect(() => {
    if (layout !== 'list') return;
    const ids = order.split(' ');
    let frame = 0;
    const measure = () => {
      frame = 0;
      const sections = ids.flatMap((id) => {
        const section = document.getElementById(`category-${id}`);
        return section ? [{ id, top: section.getBoundingClientRect().top }] : [];
      });
      const line = (navRef.current?.getBoundingClientRect().bottom ?? 0) + SPY_LINE_PX;
      const root = document.documentElement;
      const atEnd =
        window.scrollY > 0 && window.innerHeight + window.scrollY >= root.scrollHeight - 2;
      setSpied(pickActiveSection(sections, line, atEnd));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [layout, order]);

  // Keep the underlined tab visible in the row (not on first paint: nothing has moved yet).
  useEffect(() => {
    if (lastActive.current === active) return;
    lastActive.current = active;
    const row = listRef.current;
    const tab = row?.querySelector('[data-active="true"]');
    if (!row || !tab) return;
    // Scroll the row itself, not `scrollIntoView`: that also scrolls the page, which counts the
    // sticky row as hidden under the page's scroll padding and would move the reader up.
    const rowBox = row.getBoundingClientRect();
    const tabBox = tab.getBoundingClientRect();
    if (tabBox.left < rowBox.left) row.scrollLeft -= rowBox.left - tabBox.left;
    else if (tabBox.right > rowBox.right) row.scrollLeft += tabBox.right - rowBox.right;
  }, [active]);

  // One category at a time: a switch made below the header starts the new category at its top.
  useEffect(() => {
    if (layout !== 'category' || shownCategory.current === activeId) return;
    shownCategory.current = activeId;
    const anchor = anchorRef.current;
    // `scrollTo`, not `scrollIntoView`: the page's scroll padding would leave the header showing.
    const top = anchor?.getBoundingClientRect().top;
    if (top !== undefined && top < 0) window.scrollTo({ top: window.scrollY + top });
  }, [layout, activeId]);

  return (
    <>
      <div ref={anchorRef} aria-hidden="true" />
      <nav
        ref={navRef}
        aria-label={label}
        className="sticky top-0 z-10 flex items-center border-b border-line bg-surface"
        data-testid="category-tabs"
        data-search-bar
      >
        <ul
          ref={listRef}
          className="flex min-w-0 flex-1 overflow-x-auto px-2 [scrollbar-width:none]"
          data-tabs
        >
          {tabs.map((tab) => {
            const isActive = tab.id === active;
            const href = categoryHref(layout, tab.id, path);
            return (
              <li key={tab.id} className="shrink-0">
                {layout === 'category' ? (
                  <Link
                    href={href}
                    scroll={false}
                    // Every category is a fresh page from the API: fetch the one tapped, not all.
                    prefetch={false}
                    aria-current={isActive ? 'page' : undefined}
                    data-active={isActive}
                    className={tabClass(isActive)}
                  >
                    {tab.name}
                  </Link>
                ) : (
                  <a
                    href={href}
                    aria-current={isActive ? 'true' : undefined}
                    data-active={isActive}
                    className={tabClass(isActive)}
                  >
                    {tab.name}
                  </a>
                )}
              </li>
            );
          })}
        </ul>
        {search}
      </nav>
    </>
  );
}
