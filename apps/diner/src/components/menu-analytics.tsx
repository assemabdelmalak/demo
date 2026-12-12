'use client';

import { createContext, type ReactNode, use, useCallback, useEffect, useMemo, useRef } from 'react';

import { type MenuEventDetail } from '@/lib/analytics';
import { menuEvents, shownFromSavedCopy } from '@/lib/analytics.client';

/**
 * Menu analytics on the page (P3-T07.b, ADR-056). `MenuAnalytics` wraps a diner's menu (never the
 * owner's preview) and reports the visit; the parts inside report what the diner does through
 * `useMenuTrack()`, which does nothing outside it.
 */

type Track = (detail: MenuEventDetail) => void;

const noTrack: Track = () => undefined;

/** Null outside a diner's menu (the owner's preview). */
const MenuTrackContext = createContext<Track | null>(null);

/** Reports one event of this menu's restaurant; a no-op on the preview. */
export function useMenuTrack(): Track {
  return use(MenuTrackContext) ?? noTrack;
}

/** How long a category must stay the one shown before it counts as looked at. */
export const CATEGORY_VIEW_DWELL_MS = 1_000;

/** Categories reported this page load: each counts once, however often the diner comes back. */
const reportedCategories = new Set<string>();

/**
 * Reports `category_view` for the category the diner is reading (the tab underlined), once it has
 * stayed for a second and is on screen: a fast scroll past a category is not a look at it.
 */
export function useCategoryViewEvent(categoryId: string | null): void {
  const track = use(MenuTrackContext);
  useEffect(() => {
    if (!track || categoryId === null || reportedCategories.has(categoryId)) return;
    const timer = window.setTimeout(() => {
      // Hidden while the search results take the menu's place.
      const section = document.getElementById(`category-${categoryId}`);
      if (!section || section.getClientRects().length === 0) return;
      reportedCategories.add(categoryId);
      track({ type: 'category_view', categoryId });
    }, CATEGORY_VIEW_DWELL_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [track, categoryId]);
}

/**
 * Visits reported this page load: the restaurant's ID for its menu view, `scan <id>` for its
 * scan. A category switch in the one-at-a-time layout, or the dish page's way back to the menu,
 * mounts the menu again: still the same visit. A reload is a new one.
 */
const reportedVisits = new Set<string>();

export function MenuAnalytics({
  restaurantId,
  apiUrl,
  locale,
  scan,
  children,
}: {
  restaurantId: string;
  apiUrl: string;
  locale: string;
  /** Opened from a table's QR code (`/t/…`): also a scan. The API counts one a day per phone. */
  scan: boolean;
  children: ReactNode;
}) {
  const track = useCallback<Track>(
    (detail) => {
      menuEvents(apiUrl).track(restaurantId, detail, locale);
    },
    [apiUrl, restaurantId, locale],
  );

  useEffect(() => {
    // A saved copy shown offline was counted when it was first opened (P3-T06).
    if (shownFromSavedCopy()) return;
    const scanKey = `scan ${restaurantId}`;
    if (scan && !reportedVisits.has(scanKey)) {
      reportedVisits.add(scanKey);
      track({ type: 'scan' });
    }
    if (!reportedVisits.has(restaurantId)) {
      reportedVisits.add(restaurantId);
      track({ type: 'menu_view' });
    }
  }, [restaurantId, scan, track]);

  return <MenuTrackContext value={track}>{children}</MenuTrackContext>;
}

/** Reports a dish opened, on its sheet or its own page. Renders nothing. */
export function DishViewEvent({
  restaurantId,
  dishId,
  apiUrl,
  locale,
}: {
  restaurantId: string;
  dishId: string;
  apiUrl: string;
  locale: string;
}) {
  const detail = useMemo(() => ({ type: 'dish_view' as const, dishId }), [dishId]);
  useEffect(() => {
    menuEvents(apiUrl).track(restaurantId, detail, locale);
  }, [apiUrl, restaurantId, detail, locale]);
  return null;
}

/** How long the search must rest before it counts: the words once the diner stops typing. */
export const SEARCH_SETTLE_MS = 1_500;
/** How long the filters must rest: several chips ticked in a row are one choice. */
export const FILTER_SETTLE_MS = 1_000;

/**
 * Reports `search` once the diner stops typing: the words as typed (the API normalises them and
 * keeps no more) and how many dishes they found. The same words again are not a new search.
 */
export function useSearchEvent(query: string, results: number): void {
  const track = use(MenuTrackContext);
  const lastSent = useRef('');
  useEffect(() => {
    const words = query.trim().toLocaleLowerCase();
    if (!track || words === '' || words === lastSent.current) return;
    const timer = window.setTimeout(() => {
      lastSent.current = words;
      track({ type: 'search', query: query.trim(), results });
    }, SEARCH_SETTLE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [track, query, results]);
}

/**
 * Reports `filter` when the diner changes the filters, with all of them as they now stand; the
 * filters the page opened with are not a change.
 */
export function useFilterEvent(filters: {
  diets: readonly string[];
  avoid: readonly string[];
  maxPrice: number | null;
  maxSpice: number | null;
}): void {
  const track = use(MenuTrackContext);
  const key = JSON.stringify(filters);
  const lastSent = useRef(key);
  useEffect(() => {
    if (!track || key === lastSent.current) return;
    const timer = window.setTimeout(() => {
      lastSent.current = key;
      const { diets, avoid, maxPrice, maxSpice } = JSON.parse(key) as typeof filters;
      track({ type: 'filter', diets: [...diets], avoid: [...avoid], maxPrice, maxSpice });
    }, FILTER_SETTLE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [track, key]);
}
