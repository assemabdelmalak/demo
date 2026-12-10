import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  type DiningAreaRow,
  DiningRepository,
  type DiningTableRow,
  RestaurantsRepository,
} from '@radd/db';
import {
  assertCan,
  type CreateDiningTable,
  type DiningAreaInput,
  type DiningAreaView,
  diningAreaSchema,
  type DiningFloor,
  type DiningTableView,
  diningTableSchema,
  DomainError,
  logoPngKey,
  type MemberActor,
  type QrPdfQuery,
  tableUrl,
  type UpdateDiningTable,
} from '@radd/shared';
import { type ObjectStorage } from '@radd/storage';

import { AuditService } from '../audit/audit.service';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { canonical } from '../menu/menu-views';
import { QueueProducer } from '../queues/queue-producer';
import { enqueueLogoPng } from '../restaurants/restaurants.service';
import { OBJECT_STORAGE } from '../storage/storage.module';
import { renderQrPdf } from './qr-pdf';
import { qrSvg } from './qr-svg';

/** A logo copy is at most 600 px a side; anything far bigger is not ours. */
const LOGO_PNG_MAX_BYTES = 2 * 1024 * 1024;

const areaNotFound = () => new DomainError('NOT_FOUND', { detail: 'Area not found' });
const tableNotFound = () => new DomainError('NOT_FOUND', { detail: 'Table not found' });
const labelTaken = () => new DomainError('TABLE_LABEL_TAKEN');
const liveSession = (action: string) =>
  new DomainError('TABLE_HAS_LIVE_SESSION', {
    detail: `Close the table's session before ${action} it`,
  });

export function toAreaView(row: DiningAreaRow): DiningAreaView {
  return diningAreaSchema.parse(row);
}

export function toTableView(row: DiningTableRow): DiningTableView {
  return diningTableSchema.parse({
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

/** A table in the audit log: never its token, which is what lets a phone join the table. */
function audited(row: DiningTableRow) {
  return {
    label: row.label,
    seats: row.seats,
    areaId: row.areaId,
    isActive: row.isActive,
  };
}

/**
 * Tables, areas and their QR codes (P2-T10, ADR-043), owners and managers (`tables.manage`).
 * A table with a session open or waiting for its bill cannot be deleted or deactivated
 * (`409 TABLE_HAS_LIVE_SESSION`); its row is locked while that is checked, and the Phase 4 join
 * must take the same lock before it opens a session.
 */
@Injectable()
export class TablesService {
  constructor(
    private readonly dining: DiningRepository,
    private readonly restaurants: RestaurantsRepository,
    private readonly audit: AuditService,
    private readonly queues: QueueProducer,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  private readonly logger = new Logger(TablesService.name);

  private async lock(restaurantId: string): Promise<void> {
    if (!(await this.dining.lockRestaurant(restaurantId))) {
      throw new DomainError('NOT_FOUND', { detail: 'Restaurant not found' });
    }
  }

  async floor(actor: MemberActor, restaurantId: string): Promise<DiningFloor> {
    assertCan(actor, 'tables.manage');
    const [areas, tables] = await Promise.all([
      this.dining.listAreas(restaurantId),
      this.dining.listTables(restaurantId),
    ]);
    return { areas: areas.map(toAreaView), tables: tables.map(toTableView) };
  }

  // ── Areas ─────────────────────────────────────────────────────────────────────────────────

  async createArea(
    actor: MemberActor,
    restaurantId: string,
    input: DiningAreaInput,
  ): Promise<DiningAreaView> {
    assertCan(actor, 'tables.manage');
    await this.lock(restaurantId);
    const view = toAreaView(await this.dining.createArea(restaurantId, input.name));
    await this.audit.record(
      { action: 'tables.area.create', entityType: 'dining_area', entityId: view.id, after: view },
      { restaurantId },
    );
    return view;
  }

  async renameArea(
    actor: MemberActor,
    restaurantId: string,
    areaId: string,
    input: DiningAreaInput,
  ): Promise<DiningAreaView> {
    assertCan(actor, 'tables.manage');
    const current = await this.dining.findArea(restaurantId, areaId);
    if (!current) throw areaNotFound();
    if (canonical(current.name) === canonical(input.name)) return toAreaView(current);
    const row = await this.dining.renameArea(restaurantId, areaId, input.name);
    if (!row) throw areaNotFound();
    await this.audit.record(
      {
        action: 'tables.area.update',
        entityType: 'dining_area',
        entityId: areaId,
        before: { name: current.name },
        after: { name: row.name },
      },
      { restaurantId },
    );
    return toAreaView(row);
  }

  /** Its tables stay on the floor, without an area. */
  async deleteArea(actor: MemberActor, restaurantId: string, areaId: string): Promise<void> {
    assertCan(actor, 'tables.manage');
    await this.lock(restaurantId);
    const current = await this.dining.findArea(restaurantId, areaId);
    if (!current) throw areaNotFound();
    const moved = await this.dining.deleteArea(restaurantId, areaId);
    if (!moved) throw areaNotFound();
    await this.audit.record(
      {
        action: 'tables.area.delete',
        entityType: 'dining_area',
        entityId: areaId,
        before: toAreaView(current),
        after: { tablesWithoutArea: moved },
      },
      { restaurantId },
    );
  }

  // ── Tables ────────────────────────────────────────────────────────────────────────────────

  private async assertArea(restaurantId: string, areaId: string | null | undefined) {
    if (areaId && !(await this.dining.areaExists(restaurantId, areaId))) {
      throw new DomainError('VALIDATION_FAILED', {
        errors: [{ path: 'areaId', message: 'Unknown area' }],
      });
    }
  }

  async createTable(
    actor: MemberActor,
    restaurantId: string,
    input: CreateDiningTable,
  ): Promise<DiningTableView> {
    assertCan(actor, 'tables.manage');
    await this.lock(restaurantId);
    await this.assertArea(restaurantId, input.areaId);
    const result = await this.dining.createTable(restaurantId, input);
    if (result.status === 'label_taken') throw labelTaken();
    if (result.status !== 'ok') throw tableNotFound();
    await this.audit.record(
      {
        action: 'tables.table.create',
        entityType: 'dining_table',
        entityId: result.row.id,
        after: audited(result.row),
      },
      { restaurantId },
    );
    return toTableView(result.row);
  }

  async updateTable(
    actor: MemberActor,
    restaurantId: string,
    tableId: string,
    input: UpdateDiningTable,
  ): Promise<DiningTableView> {
    assertCan(actor, 'tables.manage');
    await this.lock(restaurantId);
    const current = await this.dining.findTable(restaurantId, tableId, { forUpdate: true });
    if (!current) throw tableNotFound();
    const changes = Object.fromEntries(
      Object.entries(input).filter(
        ([key, value]: [string, unknown]) =>
          value !== undefined && current[key as keyof typeof current] !== value,
      ),
    ) as UpdateDiningTable;
    if (Object.keys(changes).length === 0) return toTableView(current);
    if (changes.isActive === false && current.hasLiveSession) throw liveSession('deactivating');
    await this.assertArea(restaurantId, changes.areaId);
    const result = await this.dining.updateTable(restaurantId, tableId, changes);
    if (result.status === 'label_taken') throw labelTaken();
    if (result.status !== 'ok') throw tableNotFound();
    await this.audit.record(
      {
        action: 'tables.table.update',
        entityType: 'dining_table',
        entityId: tableId,
        before: audited(current),
        after: audited(result.row),
      },
      { restaurantId },
    );
    return toTableView(result.row);
  }

  async deleteTable(actor: MemberActor, restaurantId: string, tableId: string): Promise<void> {
    assertCan(actor, 'tables.manage');
    const current = await this.dining.findTable(restaurantId, tableId, { forUpdate: true });
    if (!current) throw tableNotFound();
    if (current.hasLiveSession) throw liveSession('deleting');
    if (!(await this.dining.deleteTable(restaurantId, tableId))) throw tableNotFound();
    await this.audit.record(
      {
        action: 'tables.table.delete',
        entityType: 'dining_table',
        entityId: tableId,
        before: audited(current),
      },
      { restaurantId },
    );
  }

  /**
   * A fresh token: codes already printed for this table stop working at once ("This QR code is
   * no longer active", UX §6.1). The console asks before calling this. A session already open
   * at the table carries on; only new scans need the new code.
   */
  async regenerateQr(
    actor: MemberActor,
    restaurantId: string,
    tableId: string,
  ): Promise<DiningTableView> {
    assertCan(actor, 'tables.manage');
    const row = await this.dining.regenerateToken(restaurantId, tableId);
    if (!row) throw tableNotFound();
    await this.audit.record(
      {
        action: 'tables.table.regenerate_qr',
        entityType: 'dining_table',
        entityId: tableId,
        after: { label: row.label },
      },
      { restaurantId },
    );
    return toTableView(row);
  }

  /** The table's code as SVG, pointing at `{DINER_PUBLIC_URL}/t/{qrToken}`. */
  async qrSvg(
    actor: MemberActor,
    restaurantId: string,
    tableId: string,
  ): Promise<{ svg: string; label: string }> {
    assertCan(actor, 'tables.manage');
    const row = await this.dining.findTable(restaurantId, tableId);
    if (!row) throw tableNotFound();
    return { svg: qrSvg(tableUrl(this.env.DINER_PUBLIC_URL, row.qrToken)), label: row.label };
  }

  /**
   * The printable tents: the chosen tables (any live table of the restaurant, active or not), or
   * every active table when none is chosen, in floor order. `400` for an unknown table;
   * `409 CONFLICT` when there is nothing to print.
   */
  async qrPdf(actor: MemberActor, restaurantId: string, query: QrPdfQuery): Promise<Buffer> {
    assertCan(actor, 'tables.manage');
    const restaurant = await this.restaurants.findDetail(restaurantId);
    if (!restaurant) throw new DomainError('NOT_FOUND', { detail: 'Restaurant not found' });
    const wanted = query.tableIds === undefined ? undefined : [...new Set(query.tableIds)];
    const rows = await this.dining.listTables(restaurantId, wanted);
    if (wanted !== undefined && rows.length !== wanted.length) {
      throw new DomainError('VALIDATION_FAILED', {
        errors: [{ path: 'tableIds', message: 'Unknown table' }],
      });
    }
    const tables = wanted === undefined ? rows.filter((row) => row.isActive) : rows;
    if (tables.length === 0) {
      throw new DomainError('CONFLICT', { detail: 'Add a table before printing its code' });
    }
    const logo = restaurant.logoAssetId
      ? await this.logoPng(restaurant.organizationId, restaurant.logoAssetId)
      : undefined;
    return renderQrPdf({
      layout: query.layout,
      restaurantName: restaurant.name,
      logo,
      dinerPublicUrl: this.env.DINER_PUBLIC_URL,
      tables: tables.map((row) => ({ label: row.label, qrToken: row.qrToken })),
    });
  }

  /**
   * The logo's PNG copy (ADR-043). Without one (a logo attached before copies were made, or the
   * worker not done yet) the tents print without it and the copy is queued for the next print;
   * a storage problem never stops the print.
   */
  private async logoPng(organizationId: string, assetId: string): Promise<Buffer | undefined> {
    try {
      const bytes = await this.storage.get(
        this.env.S3_BUCKET_PUBLIC,
        logoPngKey(organizationId, assetId),
        LOGO_PNG_MAX_BYTES,
      );
      if (bytes) return Buffer.from(bytes);
      await enqueueLogoPng(this.queues, organizationId, assetId);
    } catch (error) {
      this.logger.warn({ assetId, err: error }, 'tents printed without the logo');
    }
    return undefined;
  }
}
