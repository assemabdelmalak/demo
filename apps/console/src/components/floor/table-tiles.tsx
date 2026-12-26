'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';

import { cn } from '@radd/ui';

import {
  floorSections,
  type FloorTable,
  isLongOpen,
  type LiveFloor,
  localized,
  minutesSince,
  readyCountBySession,
  tileState,
  type TileState,
  waitsForBill,
} from '@/lib/floor';
import { floorLinks } from '@/lib/navigation';

/** The colour only repeats what the words say (WCAG 1.4.1); the system colours, as the chips. */
const STATE_CLASSES: Record<TileState, string> = {
  call: 'border-s-danger',
  pending: 'border-s-warning',
  bill: 'border-s-info',
  seated: 'border-s-success',
  free: 'border-s-line',
};

/** The floor's tables by area (UX §7): each tile's state, people, timers and badges. */
export function TableTiles({
  floor,
  now,
  restaurantId,
}: {
  floor: LiveFloor;
  now: number;
  restaurantId: string;
}) {
  const t = useTranslations('floor.tables');
  const locale = useLocale();
  const sections = floorSections(floor);
  const ready = readyCountBySession(floor.readyLines);
  if (sections.length === 0) return <p className="text-small text-muted">{t('none')}</p>;
  return (
    <div className="flex flex-col gap-4">
      {sections.map((section) => {
        const heading = section.area ? localized(section.area.name, locale) : t('noArea');
        return (
          <div key={section.area?.id ?? 'none'} className="flex flex-col gap-2">
            <h3 className="text-small font-semibold text-muted">{heading}</h3>
            <ul
              aria-label={heading}
              className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4"
            >
              {section.tables.map((table) => (
                <li key={table.id}>
                  <TableTile
                    table={table}
                    now={now}
                    restaurantId={restaurantId}
                    ready={table.session ? (ready.get(table.session.id) ?? 0) : 0}
                  />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/** A table with a live session opens its detail (P4-T09.b): the whole tile is the link. */
function TableTile({
  table,
  now,
  restaurantId,
  ready,
}: {
  table: FloorTable;
  now: number;
  restaurantId: string;
  ready: number;
}) {
  const pathname = usePathname();
  const state = tileState(table);
  const session = table.session;
  const tile = <TileBody table={table} now={now} state={state} ready={ready} />;
  if (!session) return tile;
  return (
    <Link
      href={floorLinks(pathname, restaurantId).table(session.id)}
      data-testid="floor-table-link"
      className="block h-full rounded-sheet focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      {tile}
    </Link>
  );
}

function TileBody({
  table,
  now,
  state,
  ready,
}: {
  table: FloorTable;
  now: number;
  state: TileState;
  /** Dishes the kitchen finished for this table, waiting to be served (P4-T10). */
  ready: number;
}) {
  const t = useTranslations('floor.tables');
  const session = table.session;
  return (
    <div
      data-testid="floor-table"
      data-table={table.label}
      data-state={state}
      className={cn(
        'flex h-full flex-col gap-1 rounded-sheet border border-s-4 border-border bg-card p-3',
        STATE_CLASSES[state],
      )}
    >
      <p className="flex items-baseline justify-between gap-2">
        <span className="text-title font-semibold">
          <span className="sr-only">{t('table')} </span>
          <bdi>{table.label}</bdi>
        </span>
        <span className="text-caption font-semibold">{t(`state.${state}`)}</span>
      </p>
      {session ? (
        <>
          <p className="text-caption text-muted">
            {t('people', { count: session.participantCount })} ·{' '}
            {t('seatedFor', { minutes: minutesSince(session.openedAt, now) })}
          </p>
          <ul className="flex flex-wrap gap-1 text-caption">
            {session.pendingRoundCount > 0 && session.oldestPendingAt ? (
              <li className="rounded-chip bg-warning px-2 py-0.5 font-semibold text-white">
                {t('pending', {
                  count: session.pendingRoundCount,
                  minutes: minutesSince(session.oldestPendingAt, now),
                })}
              </li>
            ) : null}
            {ready > 0 ? (
              <li className="rounded-chip bg-success px-2 py-0.5 font-semibold text-white">
                {t('ready', { count: ready })}
              </li>
            ) : null}
            {session.waitingCount > 0 ? (
              <li className="rounded-chip border border-line px-2 py-0.5">
                {t('joinRequests', { count: session.waitingCount })}
              </li>
            ) : null}
            {session.openCallCount > 0 ? (
              <li className="rounded-chip bg-danger px-2 py-0.5 font-semibold text-white">
                {t('calls', { count: session.openCallCount })}
              </li>
            ) : null}
            {/* Said beside a call or an order that takes the tile's first word (P5-T03.b). */}
            {waitsForBill(session) && state !== 'bill' ? (
              <li
                className="rounded-chip bg-info px-2 py-0.5 font-semibold text-white"
                data-testid="tile-bill-asked"
              >
                {t('state.bill')}
              </li>
            ) : null}
            {!session.groupOrdering ? (
              <li className="rounded-chip border border-line px-2 py-0.5">{t('eachOnOwn')}</li>
            ) : null}
            {session.orderingMode === 'staff_entry' ? (
              <li
                className="rounded-chip border border-line px-2 py-0.5"
                data-testid="tile-staff-entry"
              >
                {t('staffEntry')}
              </li>
            ) : null}
            {isLongOpen(session, now) ? (
              <li className="rounded-chip border border-line px-2 py-0.5">{t('longOpen')}</li>
            ) : null}
          </ul>
        </>
      ) : null}
    </div>
  );
}
