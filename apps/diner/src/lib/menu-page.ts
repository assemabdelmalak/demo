import { type Locale, type MenuLayout } from '@radd/shared';
import { type UiLocale, UI_LOCALES } from '@radd/shared/i18n';

/**
 * How the menu page lays out its categories (ADR-050). The owner chooses, diners get no switch:
 * - `list`: every category on one page; the tabs jump to a category and follow the scroll.
 * - `category`: one category at a time, named in the address (`?c=<categoryId>`), so the back
 *   button, a reload and a visit with no JavaScript all keep it; the first category opens.
 * Pure, for unit tests.
 */

export interface MenuPageView<S extends { id: string }> {
  layout: MenuLayout;
  /** The tab underlined when the page opens: the chosen category, else the first one. */
  activeId: string | null;
  /** The categories rendered: all of them, or the chosen one alone. */
  shown: S[];
}

/**
 * The category the address asks for, if the menu has it; anything else opens the first category
 * that is being served now (`closed`: categories outside their serving hours), or the first one
 * when every category is closed. A category the address names opens even while closed: the diner
 * chose it, and it shows its hours.
 */
export function chosenCategoryId(
  sectionIds: readonly string[],
  requested: string | string[] | undefined,
  closed: ReadonlySet<string> = new Set(),
): string | null {
  const wanted = Array.isArray(requested) ? requested[0] : requested;
  if (wanted && sectionIds.includes(wanted)) return wanted;
  return sectionIds.find((id) => !closed.has(id)) ?? sectionIds[0] ?? null;
}

export function menuPageView<S extends { id: string }>(
  sections: readonly S[],
  layout: MenuLayout,
  requested: string | string[] | undefined,
  closed: ReadonlySet<string> = new Set(),
): MenuPageView<S> {
  const ids = sections.map((section) => section.id);
  // One list starts at the top, so its first tab is underlined whatever is open.
  const activeId =
    layout === 'category'
      ? chosenCategoryId(ids, requested, closed)
      : chosenCategoryId(ids, undefined);
  return {
    layout,
    activeId,
    shown:
      layout === 'category' ? sections.filter((section) => section.id === activeId) : [...sections],
  };
}

/**
 * Where a tab leads: a jump within the page (one list), or the category's own address on the
 * page's path (one category at a time).
 */
export function categoryHref(layout: MenuLayout, categoryId: string, path: string): string {
  return layout === 'category'
    ? `${path}?c=${encodeURIComponent(categoryId)}`
    : `#category-${categoryId}`;
}

/**
 * Scroll-spy (one list): the category to underline. `tops` are the category sections' top edges
 * in menu order, measured from the top of the screen; `line` is just under the sticky tabs. The
 * last category that starts above the line is the one being read; above the first one, the first.
 * At the end of the page the last category wins even if it is too short to reach the line, so its
 * tab is underlined after a tap on it.
 */
export function pickActiveSection(
  tops: readonly { id: string; top: number }[],
  line: number,
  atEnd: boolean,
): string | null {
  const last = tops.at(-1);
  if (atEnd && last) return last.id;
  let active = tops[0]?.id ?? null;
  for (const { id, top } of tops) {
    if (top > line) break;
    active = id;
  }
  return active;
}

/**
 * The languages the switch offers (UX §6.1): the interface languages the restaurant publishes its
 * menu in, in the switch's order, plus the one the page is in, so a diner can always switch back.
 * The switch is left out when this has fewer than two.
 */
export function languageOptions(enabled: readonly Locale[], current: UiLocale): UiLocale[] {
  return UI_LOCALES.filter((locale) => locale === current || enabled.includes(locale));
}
