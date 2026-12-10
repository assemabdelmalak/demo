import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { type LocalizedText } from '@radd/shared';
import { generateQrToken } from '@radd/shared/node';

import { restaurants } from '../schema/restaurants.js';
import { diningAreas, diningTables } from '../schema/tables.js';
import { BaseTenantRepository } from '../tenant.js';

export interface DiningAreaRow {
  id: string;
  restaurantId: string;
  name: LocalizedText;
  position: number;
  /** Live tables in the area. */
  tableCount: number;
}

export interface DiningTableRow {
  id: string;
  restaurantId: string;
  areaId: string | null;
  label: string;
  seats: number | null;
  qrToken: string;
  isActive: boolean;
  position: number;
  /** A session is `open` or `bill_requested` at this table. */
  hasLiveSession: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface DiningTableChanges {
  label?: string;
  seats?: number | null;
  areaId?: string | null;
  isActive?: boolean;
}

/** What a write that may clash with a unique index came to. */
export type DiningTableWrite =
  { status: 'ok'; row: DiningTableRow } | { status: 'not_found' } | { status: 'label_taken' };

/** Attempts at a fresh token before giving up; a clash among 58^12 tokens is practically never. */
const TOKEN_ATTEMPTS = 5;

function pgError(error: unknown): { code?: unknown; constraint?: unknown } | undefined {
  for (const value of [error, error instanceof Error ? error.cause : undefined]) {
    if (typeof value === 'object' && value !== null && 'code' in value) {
      return value;
    }
  }
  return undefined;
}

/** Which unique index a `unique_violation` (23505) hit, if that is what `error` is. */
function uniqueViolation(error: unknown): 'qr_token' | 'label' | 'other' | undefined {
  const pg = pgError(error);
  if (pg?.code !== '23505') return undefined;
  if (pg.constraint === 'dining_tables_qr_token_unique') return 'qr_token';
  if (pg.constraint === 'dining_tables_restaurant_label_uq') return 'label';
  return 'other';
}

// Columns render without their table inside `sql`, so the correlated subqueries name it by hand.
const tableCount = sql<number>`(
  select count(*)::int from dining_tables t
   where t.area_id = "dining_areas"."id" and t.deleted_at is null
)`;
const hasLiveSession = sql<boolean>`exists (
  select 1 from table_sessions s
   where s.table_id = "dining_tables"."id" and s.status in ('open', 'bill_requested')
)`;

const areaColumns = {
  id: diningAreas.id,
  restaurantId: diningAreas.restaurantId,
  name: diningAreas.name,
  position: diningAreas.position,
  tableCount,
};

const tableColumns = {
  id: diningTables.id,
  restaurantId: diningTables.restaurantId,
  areaId: diningTables.areaId,
  label: diningTables.label,
  seats: diningTables.seats,
  qrToken: diningTables.qrToken,
  isActive: diningTables.isActive,
  position: diningTables.position,
  hasLiveSession,
  createdAt: diningTables.createdAt,
  updatedAt: diningTables.updatedAt,
};

/**
 * Dining areas and tables of the current tenant (P2-T10, ADR-043). Both are soft-deleted: a
 * deleted table's printed code stops resolving, and its token is never handed out again (the
 * unique index covers deleted rows). Writes that place or rename rows take the restaurant's row
 * lock first (`lockRestaurant`), so positions and labels never clash between two requests.
 * Every query also names the organisation; RLS is the backstop.
 */
export class DiningRepository extends BaseTenantRepository {
  private areasOf(restaurantId: string) {
    return and(
      eq(diningAreas.organizationId, this.organizationId),
      eq(diningAreas.restaurantId, restaurantId),
      isNull(diningAreas.deletedAt),
    );
  }

  private tablesOf(restaurantId: string) {
    return and(
      eq(diningTables.organizationId, this.organizationId),
      eq(diningTables.restaurantId, restaurantId),
      isNull(diningTables.deletedAt),
    );
  }

  /** Locks the live restaurant's row for the rest of the transaction; false when there is none. */
  async lockRestaurant(restaurantId: string): Promise<boolean> {
    const rows = await this.tx
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(
        and(
          eq(restaurants.organizationId, this.organizationId),
          eq(restaurants.id, restaurantId),
          isNull(restaurants.deletedAt),
        ),
      )
      .for('update');
    return rows.length > 0;
  }

  // ── Areas ─────────────────────────────────────────────────────────────────────────────────

  async listAreas(restaurantId: string): Promise<DiningAreaRow[]> {
    return this.tx
      .select(areaColumns)
      .from(diningAreas)
      .where(this.areasOf(restaurantId))
      .orderBy(asc(diningAreas.position), asc(diningAreas.id));
  }

  async findArea(restaurantId: string, areaId: string): Promise<DiningAreaRow | undefined> {
    const [row] = await this.tx
      .select(areaColumns)
      .from(diningAreas)
      .where(and(this.areasOf(restaurantId), eq(diningAreas.id, areaId)))
      .limit(1);
    return row;
  }

  /** At the end of the list. Call `lockRestaurant` first. */
  async createArea(restaurantId: string, name: LocalizedText): Promise<DiningAreaRow> {
    const [last] = await this.tx
      .select({ position: sql<number | null>`max(${diningAreas.position})` })
      .from(diningAreas)
      .where(this.areasOf(restaurantId));
    const [created] = await this.tx
      .insert(diningAreas)
      .values({
        organizationId: this.organizationId,
        restaurantId,
        name,
        position: (last?.position ?? -1) + 1,
      })
      .returning({ id: diningAreas.id });
    if (!created) throw new Error('area insert returned no row');
    const row = await this.findArea(restaurantId, created.id);
    if (!row) throw new Error('created area not found');
    return row;
  }

  async renameArea(
    restaurantId: string,
    areaId: string,
    name: LocalizedText,
  ): Promise<DiningAreaRow | undefined> {
    const updated = await this.tx
      .update(diningAreas)
      .set({ name })
      .where(and(this.areasOf(restaurantId), eq(diningAreas.id, areaId)))
      .returning({ id: diningAreas.id });
    return updated.length > 0 ? this.findArea(restaurantId, areaId) : undefined;
  }

  /**
   * Soft-deletes the area; its tables stay, without an area. Returns the IDs of the tables that
   * lost it, or undefined when the area does not exist.
   */
  async deleteArea(restaurantId: string, areaId: string): Promise<string[] | undefined> {
    const deleted = await this.tx
      .update(diningAreas)
      .set({ deletedAt: sql`now()` })
      .where(and(this.areasOf(restaurantId), eq(diningAreas.id, areaId)))
      .returning({ id: diningAreas.id });
    if (deleted.length === 0) return undefined;
    const moved = await this.tx
      .update(diningTables)
      .set({ areaId: null })
      .where(and(this.tablesOf(restaurantId), eq(diningTables.areaId, areaId)))
      .returning({ id: diningTables.id });
    return moved.map((row) => row.id);
  }

  // ── Tables ────────────────────────────────────────────────────────────────────────────────

  /** Every live table in floor order: by area (none last), then position and label. */
  async listTables(restaurantId: string, tableIds?: readonly string[]): Promise<DiningTableRow[]> {
    return this.tx
      .select(tableColumns)
      .from(diningTables)
      .leftJoin(
        diningAreas,
        and(eq(diningAreas.id, diningTables.areaId), isNull(diningAreas.deletedAt)),
      )
      .where(
        and(
          this.tablesOf(restaurantId),
          tableIds === undefined ? undefined : inArray(diningTables.id, [...tableIds]),
        ),
      )
      .orderBy(
        sql`${diningAreas.position} asc nulls last`,
        asc(diningTables.position),
        asc(diningTables.label),
        asc(diningTables.id),
      );
  }

  async findTable(
    restaurantId: string,
    tableId: string,
    { forUpdate = false }: { forUpdate?: boolean } = {},
  ): Promise<DiningTableRow | undefined> {
    const query = this.tx
      .select(tableColumns)
      .from(diningTables)
      .where(and(this.tablesOf(restaurantId), eq(diningTables.id, tableId)))
      .limit(1);
    const [row] = forUpdate ? await query.for('update') : await query;
    return row;
  }

  /** Whether the area is a live area of this restaurant: a table may only use its own. */
  async areaExists(restaurantId: string, areaId: string): Promise<boolean> {
    const [row] = await this.tx
      .select({ id: diningAreas.id })
      .from(diningAreas)
      .where(and(this.areasOf(restaurantId), eq(diningAreas.id, areaId)))
      .limit(1);
    return row !== undefined;
  }

  /**
   * A new table at the end of the floor with a fresh token (ADR-043), retried on the rare token
   * clash. Each attempt runs in a savepoint, so a clash leaves the request's transaction usable.
   * Call `lockRestaurant` first.
   */
  async createTable(
    restaurantId: string,
    input: Required<DiningTableChanges> & { label: string },
  ): Promise<DiningTableWrite> {
    const [last] = await this.tx
      .select({ position: sql<number | null>`max(${diningTables.position})` })
      .from(diningTables)
      .where(this.tablesOf(restaurantId));
    for (let attempt = 1; ; attempt += 1) {
      try {
        const [created] = await this.tx.transaction((savepoint) =>
          savepoint
            .insert(diningTables)
            .values({
              organizationId: this.organizationId,
              restaurantId,
              areaId: input.areaId,
              label: input.label,
              seats: input.seats,
              isActive: input.isActive,
              qrToken: generateQrToken(),
              position: (last?.position ?? -1) + 1,
            })
            .returning({ id: diningTables.id }),
        );
        if (!created) throw new Error('table insert returned no row');
        const row = await this.findTable(restaurantId, created.id);
        if (!row) throw new Error('created table not found');
        return { status: 'ok', row };
      } catch (error) {
        const clash = uniqueViolation(error);
        if (clash === 'label') return { status: 'label_taken' };
        if (clash !== 'qr_token' || attempt >= TOKEN_ATTEMPTS) throw error;
      }
    }
  }

  async updateTable(
    restaurantId: string,
    tableId: string,
    changes: DiningTableChanges,
  ): Promise<DiningTableWrite> {
    try {
      const updated = await this.tx.transaction((savepoint) =>
        savepoint
          .update(diningTables)
          .set({ ...changes })
          .where(and(this.tablesOf(restaurantId), eq(diningTables.id, tableId)))
          .returning({ id: diningTables.id }),
      );
      if (updated.length === 0) return { status: 'not_found' };
    } catch (error) {
      if (uniqueViolation(error) === 'label') return { status: 'label_taken' };
      throw error;
    }
    const row = await this.findTable(restaurantId, tableId);
    return row ? { status: 'ok', row } : { status: 'not_found' };
  }

  /**
   * Gives the table a fresh token; the old one stops resolving at once and is never reused.
   * Undefined when the table does not exist.
   */
  async regenerateToken(
    restaurantId: string,
    tableId: string,
  ): Promise<DiningTableRow | undefined> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const updated = await this.tx.transaction((savepoint) =>
          savepoint
            .update(diningTables)
            .set({ qrToken: generateQrToken() })
            .where(and(this.tablesOf(restaurantId), eq(diningTables.id, tableId)))
            .returning({ id: diningTables.id }),
        );
        if (updated.length === 0) return undefined;
        return await this.findTable(restaurantId, tableId);
      } catch (error) {
        if (uniqueViolation(error) !== 'qr_token' || attempt >= TOKEN_ATTEMPTS) throw error;
      }
    }
  }

  /** Soft-deletes the table. False when it does not exist. */
  async deleteTable(restaurantId: string, tableId: string): Promise<boolean> {
    const deleted = await this.tx
      .update(diningTables)
      .set({ deletedAt: sql`now()` })
      .where(and(this.tablesOf(restaurantId), eq(diningTables.id, tableId)))
      .returning({ id: diningTables.id });
    return deleted.length > 0;
  }
}
