import { hostname } from 'node:os';

import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Redis } from 'ioredis';

import { type DbHandle, ensureMenuEventPartitions, insertMenuEvents } from '@radd/db';
import { decodeMenuEventRecord, MENU_EVENTS_STREAM, type MenuEventRecord } from '@radd/shared';

import { WORKER_DB } from '../db/db.module';

/** Injection tokens of the flush's Valkey connection and its settings. */
export const EVENTS_FLUSH_VALKEY = Symbol('EVENTS_FLUSH_VALKEY');
export const EVENTS_FLUSH_OPTIONS = Symbol('EVENTS_FLUSH_OPTIONS');

export interface EventsFlushOptions {
  /** How often the scheduler runs a flush (ADR-056: 10 s). */
  everyMs: number;
  /** Stream entries read per batch. */
  batchSize: number;
  /** Upper bound on batches per run, so one run cannot hold the queue for long. */
  maxBatches: number;
  /** An entry read but not acknowledged for this long belonged to a run that failed or died. */
  reclaimIdleMs: number;
  /** How often the partitions of the coming months are checked. */
  partitionsEveryMs: number;
}

export const DEFAULT_EVENTS_FLUSH: EventsFlushOptions = {
  everyMs: 10_000,
  batchSize: 1_000,
  maxBatches: 10,
  reclaimIdleMs: 60_000,
  partitionsEveryMs: 6 * 60 * 60 * 1000,
};

export interface FlushResult {
  /** Stream entries handled. */
  read: number;
  /** Rows written to `menu_events`. */
  inserted: number;
  /** Entries that were not records, or rows no partition could take; acknowledged and gone. */
  dropped: number;
}

type StreamEntry = [id: string, fields: string[]];

/** Postgres's "no partition of relation found for row" (a check violation). */
const NO_PARTITION = '23514';
/** Errors a retry cannot fix: no partition for the row's month, or its restaurant is gone. */
const PERMANENT = new Set([NO_PARTITION, '23503']);

function pgCode(error: unknown): string | undefined {
  for (let current = error; current instanceof Object;) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

function errorFields(error: unknown) {
  return error instanceof Error ? { name: error.name, message: error.message } : error;
}

function recordOf(entry: StreamEntry): MenuEventRecord | undefined {
  const [, fields] = entry;
  const index = fields.indexOf(MENU_EVENTS_STREAM.field);
  return index >= 0 && index % 2 === 0 ? decodeMenuEventRecord(fields[index + 1]) : undefined;
}

/**
 * Moves analytics events from the Valkey stream into `menu_events` (ADR-056, P3-T07.a). It reads
 * as one consumer of the `events-flush` group, inserts each organisation's rows in one statement
 * in that organisation's tenant transaction, then acknowledges and deletes what it stored. Rows
 * that failed stay unacknowledged; a later run takes them back once they have waited a minute.
 * A run that dies between the insert and the acknowledgement can store that batch twice (at
 * least once; the API already counts a phone's repeated batch once).
 */
@Injectable()
export class MenuEventsFlusher {
  private readonly logger = new Logger(MenuEventsFlusher.name);
  private readonly consumer = `${hostname()}:${String(process.pid)}`;
  private groupReady = false;
  private partitionsCheckedAt = Number.NEGATIVE_INFINITY;

  constructor(
    @Inject(WORKER_DB) private readonly handle: DbHandle,
    @Inject(EVENTS_FLUSH_VALKEY) private readonly valkey: Redis,
    @Inject(EVENTS_FLUSH_OPTIONS) private readonly options: EventsFlushOptions,
  ) {}

  async run(now = Date.now()): Promise<FlushResult> {
    await this.ensureGroup();
    await this.keepPartitions(now);
    const total: FlushResult = { read: 0, inserted: 0, dropped: 0 };
    let failure: unknown;
    const handle = async (entries: StreamEntry[]) => {
      const result = await this.store(entries);
      total.read += entries.length;
      total.inserted += result.inserted;
      total.dropped += result.dropped;
      failure ??= result.failure;
    };

    const reclaimed = await this.reclaim();
    if (reclaimed.length > 0) await handle(reclaimed);
    for (let batch = 0; batch < this.options.maxBatches; batch += 1) {
      const entries = await this.readNew();
      if (entries.length > 0) await handle(entries);
      if (entries.length < this.options.batchSize) break;
    }

    if (total.read > 0) this.logger.log(total, 'analytics events flushed');
    if (failure !== undefined) {
      throw new Error(`analytics flush stored ${String(total.inserted)} rows, then failed`, {
        cause: failure,
      });
    }
    return total;
  }

  /** Creates the consumer group (and the stream) once per process; it may exist already. */
  private async ensureGroup(): Promise<void> {
    if (this.groupReady) return;
    try {
      await this.valkey.xgroup(
        'CREATE',
        MENU_EVENTS_STREAM.key,
        MENU_EVENTS_STREAM.group,
        '0',
        'MKSTREAM',
      );
    } catch (error) {
      if (!(error instanceof Error && error.message.startsWith('BUSYGROUP'))) throw error;
    }
    this.groupReady = true;
  }

  /**
   * The current month's and the next two months' partitions, on the first run and every few
   * hours after. A failure is logged and the flush goes on: the partitions exist months ahead.
   */
  private async keepPartitions(now: number, force = false): Promise<void> {
    if (!force && now - this.partitionsCheckedAt < this.options.partitionsEveryMs) return;
    try {
      await ensureMenuEventPartitions(this.handle.db);
      this.partitionsCheckedAt = now;
    } catch (error) {
      this.logger.warn({ err: errorFields(error) }, 'could not check menu_events partitions');
    }
  }

  private async reclaim(): Promise<StreamEntry[]> {
    const answer = (await this.valkey.xautoclaim(
      MENU_EVENTS_STREAM.key,
      MENU_EVENTS_STREAM.group,
      this.consumer,
      this.options.reclaimIdleMs,
      '0-0',
      'COUNT',
      this.options.batchSize,
    )) as [string, (StreamEntry | null)[], string[]?];
    return answer[1].filter((entry): entry is StreamEntry => entry !== null);
  }

  private async readNew(): Promise<StreamEntry[]> {
    const answer = (await this.valkey.xreadgroup(
      'GROUP',
      MENU_EVENTS_STREAM.group,
      this.consumer,
      'COUNT',
      this.options.batchSize,
      'STREAMS',
      MENU_EVENTS_STREAM.key,
      '>',
    )) as [string, StreamEntry[]][] | null;
    return answer?.[0]?.[1] ?? [];
  }

  private async store(
    entries: StreamEntry[],
  ): Promise<{ inserted: number; dropped: number; failure: unknown }> {
    const done: string[] = [];
    let dropped = 0;
    let inserted = 0;
    let failure: unknown;
    const byOrganization = new Map<string, { ids: string[]; records: MenuEventRecord[] }>();
    for (const entry of entries) {
      const record = recordOf(entry);
      if (!record) {
        // Never written by the API's ingest; it would be read again forever.
        done.push(entry[0]);
        dropped += 1;
        continue;
      }
      const group = byOrganization.get(record.organizationId) ?? { ids: [], records: [] };
      group.ids.push(entry[0]);
      group.records.push(record);
      byOrganization.set(record.organizationId, group);
    }

    for (const [organizationId, group] of byOrganization) {
      try {
        inserted += await this.insert(organizationId, group.records, (lost) => {
          dropped += lost;
        });
        done.push(...group.ids);
      } catch (error) {
        // Left unacknowledged: a later run takes them back. Other organisations go on.
        this.logger.warn(
          { err: errorFields(error), organizationId, events: group.records.length },
          'could not store analytics events',
        );
        failure ??= error;
      }
    }

    if (done.length > 0) {
      await this.valkey.xack(MENU_EVENTS_STREAM.key, MENU_EVENTS_STREAM.group, ...done);
      await this.valkey.xdel(MENU_EVENTS_STREAM.key, ...done);
    }
    return { inserted, dropped, failure };
  }

  /**
   * One organisation's rows in one statement. When a row can never be stored (no partition for
   * its month even after the partitions were checked, or its restaurant no longer exists), the
   * rows are tried one by one and only those are dropped, never the batch; otherwise one bad row
   * would come back every minute and hold every other row of its organisation.
   */
  private async insert(
    organizationId: string,
    records: MenuEventRecord[],
    onDropped: (count: number) => void,
  ): Promise<number> {
    try {
      return await insertMenuEvents(this.handle.db, organizationId, records);
    } catch (error) {
      if (!PERMANENT.has(pgCode(error) ?? '')) throw error;
      if (pgCode(error) === NO_PARTITION) await this.keepPartitions(Date.now(), true);
    }
    let inserted = 0;
    let lost = 0;
    for (const record of records) {
      try {
        inserted += await insertMenuEvents(this.handle.db, organizationId, [record]);
      } catch (error) {
        if (!PERMANENT.has(pgCode(error) ?? '')) throw error;
        lost += 1;
      }
    }
    if (lost > 0) {
      this.logger.warn({ organizationId, lost }, 'analytics events that cannot be stored dropped');
    }
    onDropped(lost);
    return inserted;
  }
}
