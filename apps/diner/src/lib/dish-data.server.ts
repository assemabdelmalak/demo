import { type RestaurantTheme } from '@radd/shared';
import { type UiLocale } from '@radd/shared/i18n';

import { dishCta, type DishCta, PHASE_3_FEATURES } from '@/lib/dish-cta';
import { type DishDetail, dishDetail } from '@/lib/dish-detail';
import { dishState, type DishState, menuAvailability } from '@/lib/menu-availability';
import {
  getAvailability,
  getRestaurant,
  getSnapshot,
  MenuRetryError,
} from '@/lib/menu-data.server';
import { pickText, rateDisclosure, type RateDisclosure } from '@/lib/preview';

export interface DishPageData {
  /** The restaurant's ID, for the dish's analytics event (ADR-056). */
  restaurantId: string;
  detail: DishDetail;
  /** Whether it can be ordered now, from the live answer (ADR-042). */
  state: DishState;
  /** The bottom button (UX §6.3); always `none` in Phase 3 (ADR-052). */
  cta: DishCta;
  disclosure: RateDisclosure | null;
  /** The live rate for the second price line, or null to show base prices alone (ADR-051). */
  lbpRate: number | null;
  restaurantName: string;
  timeZone: string;
  theme: RestaurantTheme;
}

/**
 * One dish of a restaurant's current menu, for its page and for the sheet over the menu: the
 * same reads as the menu page (cached per request), so opening a dish costs no extra API call
 * beyond them. Null when the restaurant or the dish is not on the menu now.
 */
export async function loadDish(
  slug: string,
  dishId: string,
  locale: UiLocale,
): Promise<DishPageData | null> {
  const found = await getRestaurant(slug);
  if (found.kind !== 'ok') return null;
  const { restaurant, menuVersion } = found.value;
  const [loaded, answer] = await Promise.all([
    getSnapshot(restaurant.id, menuVersion),
    getAvailability(restaurant.id),
  ]);
  if (loaded.kind === 'retry') throw new MenuRetryError();
  if (loaded.kind === 'unavailable') return null;
  const lbpRate = answer?.lbpRate ?? null;
  const availability = menuAvailability(answer, loaded.snapshot);
  const detail = dishDetail(
    loaded.snapshot,
    dishId,
    locale,
    lbpRate,
    availability.soldOutOptionIds,
  );
  if (!detail) return null;
  const state = dishState(dishId, availability);
  return {
    restaurantId: restaurant.id,
    detail,
    state,
    // The dish's address names no table, so a diner here is not seated yet; P4 reads the table
    // and the join from the diner's session.
    cta: dishCta({
      orderingMode: loaded.snapshot.restaurant.orderingMode,
      seat: { kind: 'noTable' },
      dishState: state,
      features: PHASE_3_FEATURES,
    }),
    disclosure: rateDisclosure(loaded.snapshot, lbpRate),
    lbpRate,
    restaurantName: pickText(restaurant.name, locale, restaurant.defaultLocale),
    timeZone: restaurant.timezone,
    theme: loaded.snapshot.restaurant.theme,
  };
}
