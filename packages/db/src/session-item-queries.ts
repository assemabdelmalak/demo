import { and, asc, eq, isNull, sql } from 'drizzle-orm';

import {
  type LocalizedText,
  type OrderingMode,
  type SessionItemStatus,
  type SessionItemView,
} from '@radd/shared';

import { type DbExecutor } from './client.js';
import {
  kitchenStations,
  menuCategories,
  menuItems,
  menuVersions,
  modifierGroups,
  modifierOptions,
} from './schema/menu.js';
import { restaurants } from './schema/restaurants.js';
import {
  type OptionSnapshot,
  type RemovedIngredientSnapshot,
  sessionItems,
  sessionItemShares,
} from './schema/sessions.js';

/**
 * A table's order lines while they are drafts (P4-T05.a, ADR-062; GROUP_ORDERING §5.1). Every
 * function runs in the caller's tenant transaction, after it locked the session's row, so two
 * changes to one table never interleave.
 */

export interface SessionItemRow {
  id: string;
  sessionId: string;
  participantId: string;
  menuItemId: string;
  variantId: string | null;
  quantity: number;
  optionIds: string[];
  removedIngredientIds: string[];
  note: string | null;
  unitPriceMinor: number;
  optionsPriceMinor: number;
  lineTotalMinor: number;
  name: LocalizedText;
  variantName: LocalizedText | null;
  optionsSnapshot: OptionSnapshot[];
  removedIngredients: RemovedIngredientSnapshot[];
  status: SessionItemStatus;
  roundId: string | null;
  priceChangedFromMinor: number | null;
  rejectionReason: string | null;
  voidedReason: string | null;
}

/** The columns a line is read with, for the phone (`SessionItemView`) and the server alike. */
export const sessionItemColumns = {
  id: sessionItems.id,
  sessionId: sessionItems.sessionId,
  participantId: sessionItems.participantId,
  menuItemId: sessionItems.menuItemId,
  variantId: sessionItems.variantId,
  quantity: sessionItems.quantity,
  optionIds: sessionItems.optionIds,
  removedIngredientIds: sessionItems.removedIngredientIds,
  note: sessionItems.note,
  unitPriceMinor: sessionItems.unitPriceMinor,
  optionsPriceMinor: sessionItems.optionsPriceMinor,
  lineTotalMinor: sessionItems.lineTotalMinor,
  name: sessionItems.nameSnapshot,
  variantName: sessionItems.variantNameSnapshot,
  optionsSnapshot: sessionItems.optionsSnapshot,
  removedIngredients: sessionItems.removedIngredientsSnapshot,
  status: sessionItems.status,
  roundId: sessionItems.roundId,
  priceChangedFromMinor: sessionItems.priceChangedFromMinor,
  rejectionReason: sessionItems.rejectionReason,
  voidedReason: sessionItems.voidedReason,
};

export interface ItemShare {
  participantId: string;
  weight: number;
}

/**
 * A line as the phone sees it. `price_changed` comes from a send that re-priced the line (E6,
 * P4-T08.a); `unavailable` is worked out on the phone from the live sold-out sets (P4-T05.b), and
 * the send's own check is the final word on it (E5).
 */
export function toSessionItemView(
  row: SessionItemRow,
  shares: readonly ItemShare[] = [],
): SessionItemView {
  const { sessionId: _sessionId, ...view } = row;
  return {
    ...view,
    shares: [...shares],
    flags: row.priceChangedFromMinor === null ? [] : ['price_changed'],
  };
}

/** One line of the session; `forUpdate` locks it until the transaction ends. */
export async function findSessionItem(
  tx: DbExecutor,
  sessionId: string,
  itemId: string,
): Promise<SessionItemRow | undefined> {
  const [row] = await tx
    .select(sessionItemColumns)
    .from(sessionItems)
    .where(and(eq(sessionItems.id, itemId), eq(sessionItems.sessionId, sessionId)));
  return row;
}

/** The line a person added with this Idempotency-Key, if they did. */
export async function findSessionItemByMutation(
  tx: DbExecutor,
  participantId: string,
  clientMutationId: string,
): Promise<SessionItemRow | undefined> {
  const [row] = await tx
    .select(sessionItemColumns)
    .from(sessionItems)
    .where(
      and(
        eq(sessionItems.participantId, participantId),
        eq(sessionItems.clientMutationId, clientMutationId),
      ),
    );
  return row;
}

/** A line's three prices, in minor units. */
export interface LinePriceValues {
  unitPriceMinor: number;
  optionsPriceMinor: number;
  lineTotalMinor: number;
}

/** What a draft line is made of, as `validateOrderLine` priced it. */
export interface DraftLineValues {
  variantId: string | null;
  quantity: number;
  optionIds: string[];
  removedIngredientIds: string[];
  note: string | null;
  unitPriceMinor: number;
  optionsPriceMinor: number;
  lineTotalMinor: number;
  name: LocalizedText;
  variantName: LocalizedText | null;
  optionsSnapshot: OptionSnapshot[];
  removedIngredients: RemovedIngredientSnapshot[];
  kitchenStationId: string | null;
  kitchenStationName: LocalizedText | null;
}

export interface NewDraftLine extends DraftLineValues {
  organizationId: string;
  restaurantId: string;
  sessionId: string;
  participantId: string;
  menuItemId: string;
  clientMutationId: string | null;
}

export function lineColumns(values: DraftLineValues) {
  return {
    variantId: values.variantId,
    quantity: values.quantity,
    optionIds: values.optionIds,
    removedIngredientIds: values.removedIngredientIds,
    note: values.note,
    unitPriceMinor: values.unitPriceMinor,
    optionsPriceMinor: values.optionsPriceMinor,
    lineTotalMinor: values.lineTotalMinor,
    nameSnapshot: values.name,
    variantNameSnapshot: values.variantName,
    optionsSnapshot: values.optionsSnapshot,
    removedIngredientsSnapshot: values.removedIngredients,
    kitchenStationId: values.kitchenStationId,
    kitchenStationNameSnapshot: values.kitchenStationName,
  };
}

/**
 * Adds a draft. Undefined when this person already added a line with the same
 * `clientMutationId`: the caller answers with that line instead (GROUP_ORDERING E12).
 */
export async function insertDraftLine(
  tx: DbExecutor,
  line: NewDraftLine,
): Promise<SessionItemRow | undefined> {
  const [row] = await tx
    .insert(sessionItems)
    .values({
      organizationId: line.organizationId,
      restaurantId: line.restaurantId,
      sessionId: line.sessionId,
      participantId: line.participantId,
      menuItemId: line.menuItemId,
      clientMutationId: line.clientMutationId,
      status: 'draft',
      ...lineColumns(line),
    })
    .onConflictDoNothing({
      target: [sessionItems.participantId, sessionItems.clientMutationId],
      where: sql`${sessionItems.clientMutationId} is not null`,
    })
    .returning(sessionItemColumns);
  return row;
}

/** Replaces a draft's choices and prices, and clears a pending price change. */
export async function updateDraftLine(
  tx: DbExecutor,
  itemId: string,
  values: DraftLineValues,
): Promise<SessionItemRow> {
  const [row] = await tx
    .update(sessionItems)
    // A person who changed the line saw its price as it is now: no "price updated" any more.
    .set({ ...lineColumns(values), priceChangedFromMinor: null, updatedAt: sql`now()` })
    .where(eq(sessionItems.id, itemId))
    .returning(sessionItemColumns);
  if (!row) throw new Error('line to update not found');
  return row;
}

/** Takes a draft off the order: it stays as `removed` for the record, out of every view. */
export async function removeDraftLine(tx: DbExecutor, itemId: string): Promise<SessionItemRow> {
  const [row] = await tx
    .update(sessionItems)
    .set({ status: 'removed', statusChangedAt: sql`now()`, updatedAt: sql`now()` })
    .where(eq(sessionItems.id, itemId))
    .returning(sessionItemColumns);
  if (!row) throw new Error('line to remove not found');
  return row;
}

/** Hands a draft to someone else at the table. */
export async function moveDraftLine(
  tx: DbExecutor,
  itemId: string,
  toParticipantId: string,
): Promise<SessionItemRow> {
  const [row] = await tx
    .update(sessionItems)
    .set({ participantId: toParticipantId, updatedAt: sql`now()` })
    .where(eq(sessionItems.id, itemId))
    .returning(sessionItemColumns);
  if (!row) throw new Error('line to move not found');
  return row;
}

/** A line's shares, by participant; empty when its owner pays it all. */
export async function listItemShares(tx: DbExecutor, itemId: string): Promise<ItemShare[]> {
  return tx
    .select({ participantId: sessionItemShares.participantId, weight: sessionItemShares.weight })
    .from(sessionItemShares)
    .where(eq(sessionItemShares.sessionItemId, itemId))
    .orderBy(asc(sessionItemShares.participantId));
}

/** Adds a sharer with weight 1, unless they already share the line. */
export async function addItemShare(
  tx: DbExecutor,
  share: { organizationId: string; restaurantId: string; itemId: string; participantId: string },
): Promise<void> {
  await tx
    .insert(sessionItemShares)
    .values({
      organizationId: share.organizationId,
      restaurantId: share.restaurantId,
      sessionItemId: share.itemId,
      participantId: share.participantId,
      weight: 1,
    })
    .onConflictDoNothing();
}

/**
 * Replaces a line's whole split with `shares` (already normalised: the owner in it, or empty to
 * stop sharing). P4-T06, GROUP_ORDERING §5.2.
 */
export async function replaceItemShares(
  tx: DbExecutor,
  line: { organizationId: string; restaurantId: string; itemId: string },
  shares: readonly ItemShare[],
): Promise<void> {
  await tx.delete(sessionItemShares).where(eq(sessionItemShares.sessionItemId, line.itemId));
  if (shares.length === 0) return;
  await tx.insert(sessionItemShares).values(
    shares.map((share) => ({
      organizationId: line.organizationId,
      restaurantId: line.restaurantId,
      sessionItemId: line.itemId,
      participantId: share.participantId,
      weight: share.weight,
    })),
  );
}

// ── The menu a line is checked against ───────────────────────────────────────────────────────

/** How the restaurant orders now, and the version diners see. */
export interface RestaurantOrdering {
  orderingMode: OrderingMode;
  publishedMenuVersionId: string | null;
}

export async function findRestaurantOrdering(
  tx: DbExecutor,
  restaurantId: string,
): Promise<RestaurantOrdering | undefined> {
  const [row] = await tx
    .select({
      orderingMode: restaurants.orderingMode,
      publishedMenuVersionId: restaurants.publishedMenuVersionId,
    })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId));
  return row;
}

/** A published version's snapshot, unparsed. */
export async function findMenuVersionSnapshot(
  tx: DbExecutor,
  menuVersionId: string,
): Promise<unknown> {
  const [row] = await tx
    .select({ snapshot: menuVersions.snapshot })
    .from(menuVersions)
    .where(eq(menuVersions.id, menuVersionId));
  return row?.snapshot;
}

/**
 * Dishes and options the kitchen switched off right now ("86"), as the public menu shows them
 * (`public_unavailable_menu_ids`, ADR-042): deleted rows are left out, since the published
 * version decides whether diners see them.
 */
export async function listSwitchedOffMenuIds(
  tx: DbExecutor,
  restaurantId: string,
): Promise<{ itemIds: string[]; optionIds: string[] }> {
  const items = await tx
    .select({ id: menuItems.id })
    .from(menuItems)
    .where(
      and(
        eq(menuItems.restaurantId, restaurantId),
        eq(menuItems.isAvailable, false),
        isNull(menuItems.deletedAt),
      ),
    );
  const options = await tx
    .select({ id: modifierOptions.id })
    .from(modifierOptions)
    .innerJoin(modifierGroups, eq(modifierGroups.id, modifierOptions.groupId))
    .where(
      and(
        eq(modifierOptions.restaurantId, restaurantId),
        eq(modifierOptions.isAvailable, false),
        isNull(modifierOptions.deletedAt),
        isNull(modifierGroups.deletedAt),
      ),
    );
  return { itemIds: items.map((row) => row.id), optionIds: options.map((row) => row.id) };
}

/**
 * The kitchen station that makes a dish now: the dish's own, else its category's, with its name.
 * Null when neither has one. The line keeps both, because stations are hard-deleted (ADR-038).
 */
export async function findDishStation(
  tx: DbExecutor,
  menuItemId: string,
): Promise<{ id: string; name: LocalizedText } | null> {
  const [row] = await tx
    .select({ id: kitchenStations.id, name: kitchenStations.name })
    .from(menuItems)
    .innerJoin(menuCategories, eq(menuCategories.id, menuItems.categoryId))
    .innerJoin(
      kitchenStations,
      eq(
        kitchenStations.id,
        sql`coalesce(${menuItems.kitchenStationId}, ${menuCategories.kitchenStationId})`,
      ),
    )
    .where(eq(menuItems.id, menuItemId));
  return row ?? null;
}
