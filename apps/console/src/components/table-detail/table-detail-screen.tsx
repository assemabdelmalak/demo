'use client';

import { MoreVertical } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

import { type Currency, formatMoney, staffCanRemove } from '@radd/shared';
import {
  Alert,
  Avatar,
  Button,
  buttonVariants,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  StatusChip,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useToast,
} from '@radd/ui';

import { AddDishDialog } from './add-dish-dialog';
import { BillPanel } from './bill-panel';
import { CloseDialog } from './close-dialog';
import { type LineAction, LineDialog } from './line-dialogs';
import { PrintBill } from './print-bill';
import { GuestDialog, RemoveDialog, TransferDialog } from './table-dialogs';
import { useLetIn, useRefreshStaffMenu, useRefreshTable, useTableDetail } from './use-table-api';

import { useFloorFailure } from '@/components/floor/use-floor-failure';
import { type BillPowers } from '@/lib/bill-changes';
import { lineDetails, localized, minutesSince, removedNames, waitsForBill } from '@/lib/floor';
import { floorLinks } from '@/lib/navigation';
import {
  concernsSession,
  type DetailLine,
  type DetailPerson,
  isLive,
  lineTone,
  personColumns,
  personName,
  type TableDetail,
  voidNeeds,
} from '@/lib/table-detail';
import { useStaffSocket } from '@/lib/use-staff-socket';

const TICK_MS = 15_000;
const REFRESH_DELAY_MS = 80;

export interface TableDetailScreenProps {
  restaurantId: string;
  currency: Currency;
  /** The restaurant's, for the times payments were recorded at. */
  timeZone: string;
  initial: TableDetail;
  apiUrl: string;
  pinSession: boolean;
  billPowers: BillPowers;
}

/**
 * A table's detail for staff (P4-T09.b, ADR-064; GROUP_ORDERING §12, UX §7): one column per
 * person with their dishes, statuses and part of the shared ones, and what staff do there: add a
 * dish for anyone, add a guest without a phone, move, share or void a dish, and move the table to
 * a free one. The `/staff` channel says when the table changed and the screen reads it again.
 * The **Bill** tab (P5-T03.b, P5-T03.c) holds what each person owes and records what staff are
 * paid; a table that has asked for its bill opens on it.
 */
export function TableDetailScreen({
  restaurantId,
  currency,
  timeZone,
  initial,
  apiUrl,
  pinSession,
  billPowers,
}: TableDetailScreenProps) {
  const t = useTranslations('floor.detail');
  const pathname = usePathname();
  const sid = initial.session.id;
  const query = useTableDetail(restaurantId, sid, pinSession, initial);
  const refresh = useRefreshTable(restaurantId, sid);
  const refreshMenu = useRefreshStaffMenu(restaurantId);
  const detail = query.data;
  const [now, setNow] = useState(() => Date.now());
  const [tab, setTab] = useState(() => (waitsForBill(initial.session) ? 'bill' : 'order'));
  const [addFor, setAddFor] = useState<DetailPerson | null>(null);
  const [lineAction, setLineAction] = useState<{ line: DetailLine; action: LineAction } | null>(
    null,
  );
  const [guestOpen, setGuestOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [removing, setRemoving] = useState<DetailPerson | null>(null);
  const [lettingIn, setLettingIn] = useState<string | null>(null);
  const letInCall = useLetIn(restaurantId, sid, pinSession);
  const failed = useFloorFailure(refresh);
  const { toast } = useToast();
  const pending = useRef<number | undefined>(undefined);

  // Someone waiting at a locked table (ADR-059): staff let them in as the host can, in one tap.
  const letIn = async (person: DetailPerson) => {
    if (lettingIn) return;
    setLettingIn(person.id);
    const result = await letInCall(person.id);
    setLettingIn(null);
    if (result.ok) {
      toast({ title: t('letIn.done', { name: person.displayName }), tone: 'success' });
      await refresh();
      return;
    }
    failed(result.failure);
  };

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, TICK_MS);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(pending.current);
    };
  }, []);

  const live = useStaffSocket({
    apiUrl,
    restaurantId,
    pinSession,
    onEvent: (type, envelope) => {
      if (type === 'menu.availability_changed') void refreshMenu();
      if (!concernsSession(type, envelope.payload, sid)) return;
      window.clearTimeout(pending.current);
      pending.current = window.setTimeout(() => {
        void refresh();
      }, REFRESH_DELAY_MS);
    },
    resync: refresh,
  });

  const open = detail.session.status === 'open';
  const liveSession = open || detail.session.status === 'bill_requested';
  const columns = personColumns(detail);
  const active = columns.filter((column) => column.person.status === 'active').length;

  return (
    <div
      data-testid="table-detail"
      data-live={live.status.state}
      data-table={detail.table.label}
      className="flex flex-col gap-4"
    >
      <header className="flex flex-col gap-2">
        <Link
          href={floorLinks(pathname, restaurantId).floor}
          className={buttonVariants({ variant: 'ghost', className: 'self-start' })}
        >
          {t('back')}
        </Link>
        <h1 className="text-title font-semibold">
          <bdi>{t('title', { label: detail.table.label })}</bdi>
        </h1>
        <p className="text-small text-muted">
          {t(`status.${detail.session.status}`)} · {t('people', { count: active })} ·{' '}
          {t('seatedFor', { minutes: minutesSince(detail.session.openedAt, now) })}
          {detail.session.groupOrdering ? null : <> · {t('eachOnOwn')}</>}
        </p>
        {/* Staff-entry (P4-T13, ADR-065): phones only follow; every dish is added here. */}
        {detail.session.orderingMode === 'staff_entry' ? (
          <p className="text-small font-semibold" data-testid="detail-staff-entry">
            {t('staffEntry')}
          </p>
        ) : null}
        {liveSession ? (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setGuestOpen(true);
              }}
            >
              {t('addGuest')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setTransferOpen(true);
              }}
            >
              {t('moveTable')}
            </Button>
            <Button
              type="button"
              variant="danger"
              data-testid="close-table"
              onClick={() => {
                setCloseOpen(true);
              }}
            >
              {t('closeTable')}
            </Button>
          </div>
        ) : null}
      </header>
      {query.isError ? <Alert tone="danger">{t('stale')}</Alert> : null}
      {liveSession ? null : <Alert tone="info">{t('ended')}</Alert>}
      {/* The bill is kept when a table closes (ADR-073); one let go empty has none. */}
      {detail.session.status === 'closed' && detail.items.some(isLive) ? (
        <PrintBill
          apiUrl={apiUrl}
          restaurantId={restaurantId}
          sessionId={sid}
          pinSession={pinSession}
        />
      ) : null}

      {/* A visit that ended has no bill to read: its order stays in view. */}
      <Tabs value={liveSession ? tab : 'order'} onValueChange={setTab}>
        <TabsList aria-label={t('tabs.label')}>
          <TabsTrigger value="order" data-testid="tab-order">
            {t('tabs.order')}
          </TabsTrigger>
          <TabsTrigger value="bill" data-testid="tab-bill" disabled={!liveSession}>
            {t('tabs.bill')}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="order">
          <ul className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {columns.map((column) => (
              <li key={column.person.id}>
                <PersonCard
                  column={column}
                  detail={detail}
                  currency={currency}
                  canAdd={
                    open &&
                    column.person.status === 'active' &&
                    !detail.billAskedIds.includes(column.person.id)
                  }
                  canChange={liveSession}
                  canRemove={liveSession && staffCanRemove(column.person, detail.items)}
                  onRemove={() => {
                    setRemoving(column.person);
                  }}
                  canLetIn={liveSession && column.person.status === 'pending_approval'}
                  letInBusy={lettingIn === column.person.id}
                  onLetIn={() => {
                    void letIn(column.person);
                  }}
                  onAdd={() => {
                    setAddFor(column.person);
                  }}
                  onLineAction={(line, action) => {
                    setLineAction({ line, action });
                  }}
                />
              </li>
            ))}
          </ul>
        </TabsContent>
        <TabsContent value="bill">
          <BillPanel
            apiUrl={apiUrl}
            restaurantId={restaurantId}
            detail={detail}
            timeZone={timeZone}
            pinSession={pinSession}
            powers={billPowers}
            onChanged={refresh}
          />
        </TabsContent>
      </Tabs>

      <AddDishDialog
        person={addFor}
        sessionId={sid}
        restaurantId={restaurantId}
        currency={currency}
        pinSession={pinSession}
        onClose={() => {
          setAddFor(null);
        }}
        onChanged={refresh}
      />
      <LineDialog
        open={lineAction}
        detail={detail}
        restaurantId={restaurantId}
        pinSession={pinSession}
        onClose={() => {
          setLineAction(null);
        }}
        onChanged={refresh}
      />
      <GuestDialog
        open={guestOpen}
        detail={detail}
        restaurantId={restaurantId}
        pinSession={pinSession}
        onClose={() => {
          setGuestOpen(false);
        }}
        onChanged={refresh}
      />
      <TransferDialog
        open={transferOpen}
        detail={detail}
        restaurantId={restaurantId}
        pinSession={pinSession}
        onClose={() => {
          setTransferOpen(false);
        }}
        onChanged={refresh}
      />
      <CloseDialog
        open={closeOpen}
        detail={detail}
        restaurantId={restaurantId}
        pinSession={pinSession}
        powers={billPowers}
        onShowBill={() => {
          setTab('bill');
        }}
        onClose={() => {
          setCloseOpen(false);
        }}
        onChanged={refresh}
      />
      <RemoveDialog
        open={removing !== null}
        person={removing}
        detail={detail}
        restaurantId={restaurantId}
        pinSession={pinSession}
        onClose={() => {
          setRemoving(null);
        }}
        onChanged={refresh}
      />
    </div>
  );
}

function PersonCard({
  column,
  detail,
  currency,
  canAdd,
  canChange,
  canRemove,
  canLetIn,
  letInBusy,
  onAdd,
  onRemove,
  onLetIn,
  onLineAction,
}: {
  column: ReturnType<typeof personColumns>[number];
  detail: TableDetail;
  currency: Currency;
  canAdd: boolean;
  canChange: boolean;
  /** Nothing sent is theirs or shared with them: staff may take them off (P4-T12). */
  canRemove: boolean;
  /** Waiting to be let in at a locked table: staff may let them in (ADR-059). */
  canLetIn: boolean;
  letInBusy: boolean;
  onAdd: () => void;
  onRemove: () => void;
  onLetIn: () => void;
  onLineAction: (line: DetailLine, action: LineAction) => void;
}) {
  const t = useTranslations('floor.detail.column');
  const locale = useLocale();
  const { person } = column;
  const money = (minor: number) => formatMoney(minor, currency, locale === 'ar' ? 'ar' : 'en');
  const titleId = `person-${person.id}`;
  const badges = [
    person.role === 'host' ? t('host') : null,
    person.addedByStaff ? t('addedByStaff') : null,
    person.status === 'left' ? t('left') : null,
    person.status === 'removed' ? t('removed') : null,
    person.status === 'pending_approval' ? t('waiting') : null,
    detail.billAskedIds.includes(person.id) ? t('billAsked') : null,
  ].filter((badge): badge is string => badge !== null);

  return (
    <section
      data-testid="detail-person"
      data-person={person.displayName}
      aria-labelledby={titleId}
      className="flex flex-col gap-3 rounded-sheet border border-border bg-card p-4"
    >
      <header className="flex items-center gap-3">
        <Avatar name={person.displayName} color={person.color} />
        <div className="flex min-w-0 flex-col">
          <h2 id={titleId} className="truncate text-body font-semibold">
            <bdi>{person.displayName}</bdi>
          </h2>
          {badges.length > 0 ? (
            <p className="text-caption text-muted">{badges.join(' · ')}</p>
          ) : null}
        </div>
      </header>
      {column.own.length === 0 && column.sharedWith.length === 0 ? (
        <p className="text-small text-muted">{t('none')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {column.own.map((line) => (
            <LineRow
              key={line.id}
              line={line}
              detail={detail}
              money={money}
              canChange={canChange}
              onLineAction={onLineAction}
            />
          ))}
          {column.sharedWith.map(({ line, part }) => (
            <li key={line.id} className="py-2 text-small">
              <p>
                <span className="font-semibold tabular-nums">{part}</span>{' '}
                <bdi>{localized(line.name, locale)}</bdi>
              </p>
              <p className="text-caption text-muted">
                {t('sharedWith', { name: personName(detail, line.participantId) })}
              </p>
            </li>
          ))}
        </ul>
      )}
      <p className="flex justify-between text-small">
        <span>{t('subtotal')}</span>
        <span className="font-semibold tabular-nums">{money(column.subtotalMinor)}</span>
      </p>
      {canAdd ? (
        <Button type="button" variant="secondary" onClick={onAdd}>
          {t('addDish', { name: person.displayName })}
        </Button>
      ) : null}
      {canLetIn ? (
        <Button type="button" data-testid="let-in-person" disabled={letInBusy} onClick={onLetIn}>
          {t('letIn', { name: person.displayName })}
        </Button>
      ) : null}
      {canRemove ? (
        <Button type="button" variant="ghost" data-testid="remove-person" onClick={onRemove}>
          {person.status === 'pending_approval'
            ? t('turnAway', { name: person.displayName })
            : t('remove', { name: person.displayName })}
        </Button>
      ) : null}
    </section>
  );
}

function LineRow({
  line,
  detail,
  money,
  canChange,
  onLineAction,
}: {
  line: DetailLine;
  detail: TableDetail;
  money: (minor: number) => string;
  canChange: boolean;
  onLineAction: (line: DetailLine, action: LineAction) => void;
}) {
  const t = useTranslations('floor.detail.line');
  const locale = useLocale();
  const name = localized(line.name, locale);
  const details = lineDetails(line, locale);
  const removed = removedNames(line, locale);
  const tone = lineTone(line.status);
  const sharers = line.shares
    .filter((share) => share.participantId !== line.participantId)
    .map((share) => personName(detail, share.participantId));
  const live = canChange && isLive(line);
  const voidable = live && voidNeeds(line) !== null;
  const reason =
    line.status === 'voided' && line.voidedReason
      ? t('voided', { reason: line.voidedReason })
      : line.status === 'rejected' && line.rejectionReason
        ? t('refused', { reason: line.rejectionReason })
        : null;

  return (
    <li
      data-testid="detail-line"
      data-item={line.id}
      data-status={line.status}
      className="flex items-start gap-2 py-2"
    >
      <span className="min-w-8 font-semibold tabular-nums">
        {t('quantity', { quantity: line.quantity })}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="flex flex-wrap items-center gap-2 font-semibold">
          <bdi>{name}</bdi>
          {tone ? <StatusChip tone={tone}>{t(`status.${line.status}`)}</StatusChip> : null}
        </p>
        {details.length > 0 ? (
          <p className="text-caption text-muted">{details.join(' · ')}</p>
        ) : null}
        {removed.length > 0 ? (
          <p className="text-caption">{t('without', { names: removed.join(', ') })}</p>
        ) : null}
        {line.note ? (
          <p className="text-caption">
            {t('note')} <q>{line.note}</q>
          </p>
        ) : null}
        {sharers.length > 0 ? (
          <p className="text-caption text-muted">{t('sharedBy', { names: sharers.join(', ') })}</p>
        ) : null}
        {reason ? <p className="text-caption text-danger-text">{reason}</p> : null}
      </div>
      <span className={`text-small tabular-nums ${isLive(line) ? '' : 'text-muted line-through'}`}>
        {money(line.lineTotalMinor)}
      </span>
      {live ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={t('menu', { name })}>
              <MoreVertical aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onSelect={() => {
                onLineAction(line, 'move');
              }}
            >
              {t('move')}
            </DropdownMenuItem>
            {detail.session.groupOrdering ? (
              <DropdownMenuItem
                onSelect={() => {
                  onLineAction(line, 'share');
                }}
              >
                {t('share')}
              </DropdownMenuItem>
            ) : null}
            {voidable ? (
              <DropdownMenuItem
                onSelect={() => {
                  onLineAction(line, 'void');
                }}
              >
                {t('void')}
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </li>
  );
}
