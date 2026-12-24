'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';

import { hostCanRemove, participantInitial, type SessionState } from '@radd/shared';
import { type Locale } from '@radd/shared/i18n';
import { formatPrice } from '@radd/shared/money';
import {
  Button,
  Price,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  StatusChip,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@radd/ui';

import { BillTab } from '@/components/bill-tab';
import { Confirming } from '@/components/confirming';
import { MineLists, OrderLine, type People, peopleOf, SharedLine } from '@/components/my-drafts';
import { SendControls } from '@/components/send-sheet';
import { PersonDot } from '@/components/share-sheet';
import { type TableOrderInfo } from '@/components/table-join';
import { type PillPerson } from '@/components/table-pill';
import { menuEvents } from '@/lib/analytics.client';
import { callStore } from '@/lib/call-store';
import { type Optimistic } from '@/lib/draft-items';
import { pickText } from '@/lib/preview';
import { leaveTable, removeFromTable, setLocked, setReady } from '@/lib/table-actions';
import { tableOrder, type TableOrderHandle, useTableOrder } from '@/lib/table-order';
import {
  announcements,
  billAsked,
  itemCountOf,
  ordersAlone,
  readiness,
  refusalReason,
  runningTotals,
  staffTakesOrders,
  type TableAnnouncement,
  tableGroups,
} from '@/lib/table-sheet';
import { useTableBill } from '@/lib/use-table-bill';

/** At most this many avatars on the bar; the rest are counted ("+3", UX §6.5). */
const MAX_AVATARS = 5;

export interface TableBarProps {
  apiUrl: string;
  sessionId: string;
  label: string;
  handle: TableOrderHandle;
  order: TableOrderInfo;
  optimistic: Optimistic;
}

/**
 * The table bar and the Table sheet (P4-T07, GROUP_ORDERING §11, UX §6.5). The bar sits at the
 * bottom of the menu once the phone is at the table: the people's avatars, "Table 5", how many
 * dishes are on this person's order and their running total (their own dishes and their exact part
 * of shared ones, before service and tax). Tapping it
 * opens the Table sheet: **Mine** (one's own drafts to change, share or remove, "I'm ready", sent
 * lines with their live status, lines shared with one) and **Table** (everyone's lines by person,
 * with "3 of 4 ready" and, for the host, whether newcomers wait for a yes) and **Bill** (P5-T02.b,
 * `BillTab`). Once the bill was asked for, nothing about ordering is offered until staff open the
 * table again (ADR-070). **Send my order** sits under the drafts in Mine, and the host's **Send everyone's
 * ready orders** under "1 of 2 ready" (P4-T08.b, `SendControls`).
 *
 * One live region says what changed: the person's own taps ("Fattoush added") and what others did
 * that concerns them (a line of theirs now "In the kitchen", "Nour is ready"). While the sheet is
 * open the page behind it is hidden from screen readers, so the region moves into the sheet.
 */
export function TableBar({ apiUrl, sessionId, label, handle, order, optimistic }: TableBarProps) {
  const t = useTranslations('table');
  const locale = useLocale() as Locale;
  const [open, setOpen] = useState(false);
  const [chosenTab, setTab] = useState('mine');
  const state = handle.state;
  const meId = state?.me.participantId ?? '';
  // Each phone on its own (P4-T08.c, ADR-067): the sheet is this person's order and part of the
  // bill only, with no Table tab, no "I'm ready" and no host's lock or send.
  const solo = ordersAlone(state);
  const tab = solo && chosenTab === 'table' ? 'mine' : chosenTab;
  const billOpen = open && tab === 'bill';
  const bill = useTableBill({ apiUrl, sessionId, state, open: billOpen });
  // Staff-entry (P4-T13, ADR-065): the waiter adds the dishes, so no "I'm ready" and no ready
  // count; the phone follows its lines.
  const staffOrders = staffTakesOrders(state);
  const description =
    tab === 'bill'
      ? solo
        ? 'bill.soloDescription'
        : 'bill.description'
      : staffOrders
        ? solo
          ? 'order.staffSoloDescription'
          : 'order.staffDescription'
        : solo
          ? 'order.soloDescription'
          : 'order.description';

  // The page keeps room at its bottom for the bar.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.tableBar = '';
    return () => {
      delete root.dataset.tableBar;
    };
  }, []);

  // "Request the bill" in the call sheet opens this tab for a phone at the table (P5-T02.b).
  useEffect(
    () =>
      callStore.offerBill(() => {
        setTab('bill');
        setOpen(true);
      }),
    [],
  );

  const { restaurantId } = order;
  useEffect(() => {
    if (billOpen) menuEvents(apiUrl).track(restaurantId, { type: 'bill_view' }, locale);
  }, [billOpen, apiUrl, restaurantId, locale]);

  const said = useSaid(state, locale, order.defaultLocale);

  const people: PillPerson[] = (state?.participants ?? [])
    .filter((person) => person.status === 'active')
    .map((person) => ({
      color: person.color,
      initial: person.emoji ?? participantInitial(person.displayName),
    }));
  const shown = people.slice(0, MAX_AVATARS);
  const more = people.length - shown.length;
  const count = state ? itemCountOf(state, meId) : 0;
  const total = formatPrice(
    state ? (runningTotals(state, order.currency.base).get(meId) ?? 0) : 0,
    order.currency,
    order.lbpRate,
    locale,
  );

  const announcer = <Announcer said={said} />;
  const mineLists = (
    <MineLists
      handle={handle}
      order={order}
      onNavigate={() => {
        setOpen(false);
      }}
      afterDrafts={
        state ? (
          <SendControls
            mode="mine"
            state={state}
            order={order}
            apiUrl={apiUrl}
            sessionId={sessionId}
            optimistic={optimistic}
          />
        ) : null
      }
    />
  );

  return (
    <>
      {open ? null : announcer}
      <div
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]"
        data-testid="table-bar"
      >
        <button
          type="button"
          className="mx-auto flex h-16 w-full max-w-md items-center gap-3 px-4 text-start hover:bg-line/40"
          aria-haspopup="dialog"
          onClick={() => {
            setOpen(true);
          }}
          data-testid="table-bar-button"
          data-count={count}
        >
          {shown.length > 0 ? (
            <span className="flex shrink-0 -space-x-2 rtl:space-x-reverse" aria-hidden>
              {shown.map((person, index) => (
                <PersonDot key={index} color={person.color} initial={person.initial} />
              ))}
              {more > 0 ? (
                <span className="inline-flex size-7 items-center justify-center rounded-full border-2 border-surface bg-line text-caption font-semibold text-ink">
                  +{more}
                </span>
              ) : null}
            </span>
          ) : null}
          {/* The button's name is its own words, with what the badge and the total mean for a
              screen reader: "Table 12, 2 dishes on your order, $13.00 so far, before…". */}
          <span className="min-w-0 flex-1 truncate text-small font-semibold">
            {t('bar.table', { label })}
            <span className="sr-only">, </span>
          </span>
          <span
            className="inline-flex min-w-7 items-center justify-center rounded-chip bg-primary px-2 py-0.5 text-caption font-semibold text-on-primary tabular-nums"
            data-testid="table-bar-count"
          >
            {count}
          </span>
          <span className="sr-only">{t('bar.dishes', { count })}, </span>
          <span className="font-semibold tabular-nums" data-testid="table-bar-total">
            <bdi>{total.primary}</bdi>
          </span>
          <span className="sr-only">{t('bar.soFar')}</span>
        </button>
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          className="mx-auto max-w-md"
          data-testid="table-sheet"
          data-tab={tab}
          data-staff-orders={staffOrders ? 'true' : 'false'}
        >
          <SheetTitle>{t('order.title', { label })}</SheetTitle>
          <SheetDescription className="text-caption text-muted">{t(description)}</SheetDescription>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="self-start"
            data-testid="table-call-staff"
            onClick={() => {
              // One sheet at a time: the call sheet opens over the menu (P4-T11).
              setOpen(false);
              callStore.open();
            }}
          >
            {t('order.callStaff')}
          </Button>
          {open ? announcer : null}
          <Tabs value={tab} onValueChange={setTab} className="flex flex-col">
            <TabsList className="w-full">
              <TabsTrigger value="mine" data-testid="tab-mine">
                {t('order.mine')}
              </TabsTrigger>
              {solo ? null : (
                <TabsTrigger value="table" data-testid="tab-table">
                  {t('order.table')}
                </TabsTrigger>
              )}
              <TabsTrigger value="bill" data-testid="tab-bill">
                {t('bill.tab')}
              </TabsTrigger>
            </TabsList>
            <TabsContent
              value="mine"
              className="flex flex-col gap-4"
              data-testid="mine-tab"
              data-solo={solo ? 'true' : 'false'}
            >
              {billAsked(state) ? (
                <p
                  className="rounded-image border border-line p-3 text-small"
                  data-testid="mine-bill-asked"
                >
                  {t(solo ? 'order.billAskedAlone' : 'order.billAsked')}
                </p>
              ) : null}
              {solo || staffOrders || billAsked(state) ? null : (
                <ReadySwitch
                  apiUrl={apiUrl}
                  sessionId={sessionId}
                  state={state}
                  optimistic={optimistic}
                />
              )}
              {mineLists}
            </TabsContent>
            {solo ? null : (
              <TabsContent value="table" className="flex flex-col gap-4" data-testid="table-tab">
                {state ? (
                  <TableTab
                    apiUrl={apiUrl}
                    sessionId={sessionId}
                    state={state}
                    order={order}
                    locale={locale}
                    optimistic={optimistic}
                  />
                ) : null}
              </TabsContent>
            )}
            <TabsContent value="bill" data-testid="bill-tab">
              {state ? (
                <BillTab
                  apiUrl={apiUrl}
                  state={state}
                  order={order}
                  locale={locale}
                  bill={bill}
                  optimistic={optimistic}
                />
              ) : null}
            </TabsContent>
          </Tabs>
          {state ? <LeaveTable apiUrl={apiUrl} sessionId={sessionId} /> : null}
        </SheetContent>
      </Sheet>
    </>
  );
}

interface Said {
  /** The person's own last tap, as `tableOrder` tells it. */
  mine: string;
  /** What others changed that concerns the person. */
  table: string;
}

/**
 * The words for the live region. Only what changes while the table is on screen is said: the
 * notice from before this mounted and the first read of the state are not.
 */
function useSaid(state: SessionState | null, locale: Locale, defaultLocale: Locale): Said {
  const tDrafts = useTranslations('table.drafts');
  const tSaid = useTranslations('table.said');
  const tStatus = useTranslations('table.status');
  const { notice } = useTableOrder();
  const [firstSerial] = useState(() => tableOrder.get().notice?.serial ?? 0);
  const before = useRef<SessionState | null>(null);
  const [table, setTable] = useState('');

  useEffect(() => {
    const said = announcements(before.current, state);
    before.current = state;
    if (said.length === 0) return;
    const words = said.map((entry: TableAnnouncement) => {
      switch (entry.kind) {
        case 'line':
          return tSaid('line', {
            name: pickText(entry.name, locale, defaultLocale),
            status: tStatus(entry.chip),
          });
        case 'ready':
          return tSaid(entry.ready ? 'ready' : 'notReady', { name: entry.name });
        case 'joined':
          return tSaid('joined', { name: entry.name });
        case 'left':
          return tSaid('left', { name: entry.name });
        case 'billAsked':
        case 'reopened':
          return tSaid(entry.kind);
      }
    });
    setTable(words.join('. '));
  }, [state, locale, defaultLocale, tSaid, tStatus]);

  const announced = notice && notice.serial > firstSerial ? notice : null;
  return { mine: announced ? tDrafts(announced.kind, { name: announced.name }) : '', table };
}

function Announcer({ said }: { said: Said }) {
  return (
    <>
      <p role="status" className="sr-only" data-testid="draft-notice">
        {said.mine}
      </p>
      <p role="status" className="sr-only" data-testid="table-notice">
        {said.table}
      </p>
    </>
  );
}

/** "I'm ready to order" (GO §5.3): the host may then send this person's drafts with theirs. */
function ReadySwitch({
  apiUrl,
  sessionId,
  state,
  optimistic,
}: {
  apiUrl: string;
  sessionId: string;
  state: SessionState | null;
  optimistic: Optimistic;
}) {
  const t = useTranslations('table.order');
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const me = state?.participants.find((person) => person.id === state.me.participantId);
  const ready = me?.isReady ?? false;
  return (
    <div className="flex flex-col gap-1 rounded-image border border-line p-3">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-body font-semibold">
          {t('ready')}
        </label>
        <Switch
          id={id}
          checked={ready}
          disabled={busy || !me}
          aria-describedby={`${id}-hint`}
          data-testid="ready-switch"
          onCheckedChange={(next) => {
            setBusy(true);
            setFailed(false);
            void setReady({ apiUrl, sessionId, optimistic }, next).then((done) => {
              setBusy(false);
              if (!done) setFailed(true);
            });
          }}
        />
      </div>
      <p id={`${id}-hint`} className="text-caption text-muted">
        {t('readyHint')}
      </p>
      {failed ? (
        <p role="alert" className="text-caption font-semibold text-danger-text">
          {t('failed')}
        </p>
      ) : null}
    </div>
  );
}

/** The host's switch: newcomers wait for a yes, or come straight in (GO §3.4). */
function LockSwitch({
  apiUrl,
  sessionId,
  locked,
  optimistic,
}: {
  apiUrl: string;
  sessionId: string;
  locked: boolean;
  optimistic: Optimistic;
}) {
  const t = useTranslations('table.order');
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <div className="flex flex-col gap-1 rounded-image border border-line p-3">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-body font-semibold">
          {t('lock')}
        </label>
        <Switch
          id={id}
          checked={locked}
          disabled={busy}
          aria-describedby={`${id}-hint`}
          data-testid="lock-switch"
          onCheckedChange={(next) => {
            setBusy(true);
            setFailed(false);
            void setLocked({ apiUrl, sessionId, optimistic }, next).then((done) => {
              setBusy(false);
              if (!done) setFailed(true);
            });
          }}
        />
      </div>
      <p id={`${id}-hint`} className="text-caption text-muted">
        {t('lockHint')}
      </p>
      {failed ? (
        <p role="alert" className="text-caption font-semibold text-danger-text">
          {t('failed')}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The **Table** tab (GO §11): "3 of 4 ready", the host's lock, then everyone in join order (this
 * phone's person first): their colour, name, whether they are ready, their lines with live status,
 * the lines they share with their part, and what they have so far.
 */
function TableTab({
  apiUrl,
  sessionId,
  state,
  order,
  locale,
  optimistic,
}: {
  apiUrl: string;
  sessionId: string;
  state: SessionState;
  order: TableOrderInfo;
  locale: Locale;
  optimistic: Optimistic;
}) {
  const t = useTranslations('table.order');
  const counted = readiness(state);
  const people = peopleOf(state);
  const isHost = state.session.hostParticipantId === state.me.participantId;
  const nobodySends = staffTakesOrders(state) || billAsked(state);
  return (
    <>
      {nobodySends ? null : (
        <p className="text-small font-semibold" data-testid="ready-count">
          {t('readyCount', { ready: String(counted.ready), of: String(counted.of) })}
        </p>
      )}
      {isHost ? (
        <SendControls
          mode="all_ready"
          state={state}
          order={order}
          apiUrl={apiUrl}
          sessionId={sessionId}
          optimistic={optimistic}
        />
      ) : null}
      {isHost ? (
        <LockSwitch
          apiUrl={apiUrl}
          sessionId={sessionId}
          locked={state.session.isLocked}
          optimistic={optimistic}
        />
      ) : null}
      {tableGroups(state, order.currency.base).map((group) => (
        <PersonCard
          key={group.person.id}
          group={group}
          state={state}
          order={order}
          locale={locale}
          people={people}
          apiUrl={apiUrl}
          sessionId={sessionId}
        />
      ))}
      <p className="text-caption text-muted">{t('sharedNote')}</p>
    </>
  );
}

function PersonCard({
  group,
  state,
  order,
  locale,
  people,
  apiUrl,
  sessionId,
}: {
  group: ReturnType<typeof tableGroups>[number];
  state: SessionState;
  order: TableOrderInfo;
  locale: Locale;
  people: People;
  apiUrl: string;
  sessionId: string;
}) {
  const t = useTranslations('table.order');
  const { person } = group;
  const isMe = person.id === state.me.participantId;
  const isHost = person.id === state.session.hostParticipantId;
  // The host may take someone with nothing sent off the table (GO §3.4, P4-T12).
  const removable =
    state.session.hostParticipantId === state.me.participantId &&
    hostCanRemove(person, state.session.hostParticipantId, state.items);
  const subtotal = formatPrice(group.subtotalMinor, order.currency, order.lbpRate, locale);
  const headingId = `person-${person.id}`;
  const empty = group.lines.length === 0 && group.shared.length === 0;
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-2"
      data-testid="person-group"
      data-person-id={person.id}
      data-ready={person.isReady ? 'true' : 'false'}
    >
      <div className="flex items-center gap-2">
        <PersonDot
          color={person.color}
          initial={person.emoji ?? participantInitial(person.displayName)}
        />
        <h3 id={headingId} className="min-w-0 flex-1 text-body font-semibold">
          <bdi data-testid="person-name">
            {isMe ? t('you', { name: person.displayName }) : person.displayName}
          </bdi>
          {isHost ? <span className="sr-only">, {t('host')}</span> : null}
        </h3>
        {isHost ? (
          <span className="text-caption text-muted" aria-hidden>
            {t('host')}
          </span>
        ) : null}
        {person.status === 'left' ? (
          <StatusChip tone="served">{t('left')}</StatusChip>
        ) : staffTakesOrders(state) || billAsked(state) ? null : person.isReady ? (
          <StatusChip tone="ready" data-testid="person-ready">
            {t('isReady')}
          </StatusChip>
        ) : (
          <span className="text-caption text-muted" data-testid="person-not-ready">
            {t('notReady')}
          </span>
        )}
      </div>
      {empty ? (
        <p className="text-small text-muted">{t('nothing')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line rounded-image border border-line">
          {group.lines.map((item) => (
            <OrderLine
              key={item.id}
              item={item}
              order={order}
              locale={locale}
              people={people}
              meId={person.id}
              reason={refusalReason(state, item)}
            />
          ))}
          {group.shared.map((item) => (
            <SharedLine
              key={item.id}
              item={item}
              order={order}
              locale={locale}
              people={people}
              forId={person.id}
              mine={isMe}
            />
          ))}
        </ul>
      )}
      <p
        className="flex items-center justify-between gap-3 text-small"
        data-testid="person-subtotal"
      >
        <span className="text-muted">{t('subtotal')}</span>
        <Price primary={subtotal.primary} secondary={subtotal.secondary} />
      </p>
      {removable ? (
        <RemovePerson
          apiUrl={apiUrl}
          sessionId={sessionId}
          name={person.displayName}
          id={person.id}
        />
      ) : null}
    </section>
  );
}

/**
 * "Leave the table" (P4-T12, GROUP_ORDERING §3.4): what the person sent stays on their order; the
 * table's event then ends this phone's view and the pill offers to join again.
 */
function LeaveTable({ apiUrl, sessionId }: { apiUrl: string; sessionId: string }) {
  const t = useTranslations('table.leave');
  return (
    <Confirming
      button={t('button')}
      title={t('title')}
      body={t('body')}
      confirm={t('confirm')}
      cancel={t('cancel')}
      testId="leave-table"
      onConfirm={async () => ((await leaveTable({ apiUrl, sessionId })).ok ? null : t('failed'))}
    />
  );
}

/** The host's "Remove Nour" under a person with nothing sent (GROUP_ORDERING §3.4). */
function RemovePerson({
  apiUrl,
  sessionId,
  name,
  id,
}: {
  apiUrl: string;
  sessionId: string;
  name: string;
  id: string;
}) {
  const t = useTranslations('table.remove');
  return (
    <Confirming
      button={t('button', { name })}
      title={t('title', { name })}
      body={t('body')}
      confirm={t('confirm')}
      cancel={t('cancel')}
      testId="remove-person"
      onConfirm={async () =>
        (await removeFromTable({ apiUrl, sessionId }, id)).ok ? null : t('failed')
      }
    />
  );
}
