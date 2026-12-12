/**
 * The DOM ID of a dish row's link, which takes the focus back when the dish sheet closes (UX §9).
 * Shared by the row (a server component) and the sheet (a client one).
 */
export function dishLinkId(dishId: string): string {
  return `dish-link-${dishId}`;
}

/** The same dish's link in the search results (P3-T05.a), which shows above the hidden menu. */
export function searchResultLinkId(dishId: string): string {
  return `search-${dishLinkId(dishId)}`;
}
