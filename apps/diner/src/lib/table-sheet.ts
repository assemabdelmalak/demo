import {
  type Currency,
  type SessionItemStatus,
  type SessionItemView,
  type SessionState,
  type SessionStateParticipant,
} from '@radd/shared';
import { computeBill } from '@radd/shared/billing';

/**
 * What the table bar and the Table sheet show (P4-T07, GROUP_ORDERING §11, UX §6.5), worked out
 * from the table's state as pure functions, so the screens stay small and the rules are tested
 * without a browser.
 *
 * Money here is what each person has on the order so far, before service and tax: their own lines
 * and their exact part of the shared ones, as the billing engine splits them (`computeBill`,
 * P5-T02.b), so nothing here divides money. The bill itself is the server's (`table-bill.ts`).
 */

/** The six chips of UX §6.5, in the words' order: what a diner sees on each line. */
export type LineChip = 'draft' | 'waiting' | 'kitchen' | 'ready' | 'served' | 'notAccepted';

const CHIPS: Record<SessionItemStatus, LineChip | null> = {
  draft: 'draft',
  pending_approval: 'waiting',
  accepted: 'kitchen',
  preparing: 'kitchen',
  ready: 'ready',
  served: 'served',
  rejected: 'notAccepted',
  // Staff took it off after accepting it (GO §3.2): to the diner it is not coming either.
  voided: 'notAccepted',
  removed: null,
};

/**
 * Whether each phone at this table orders on its own (P4-T08.c, ADR-067): the restaurant had group
 * ordering off when the session opened. The sheet then shows Mine only, with no Table tab, no
 * "I'm ready", no **Share** and no host's lock or send; the server refuses those anyway.
 */
export function ordersAlone(state: Pick<SessionState, 'session'> | null): boolean {
  return state?.session.groupOrdering === false;
}

/**
 * Whether staff take this table's order (P4-T13, ADR-065): the restaurant was in staff-entry mode
 * when the session opened, and a mode change since leaves it so. Phones join to follow their own
 * lines: no adding, no "I'm ready" and no send; the waiter adds each dish for its person from the
 * table's detail. The server refuses the phone's adds, ready and sends anyway.
 */
export function staffTakesOrders(state: Pick<SessionState, 'session'> | null): boolean {
  return state?.session.orderingMode === 'staff_entry';
}

/**
 * Whether somebody asked for the bill (P5-T02.b, ADR-070): no phone at the table adds, changes or
 * sends dishes until staff open the table again. Where each phone orders on its own, the server
 * says so to the phone that asked and to no other, unless staff asked for the whole table.
 */
export function billAsked(state: Pick<SessionState, 'session'> | null): boolean {
  return state?.session.status === 'bill_requested';
}

/** A line's chip; none for a line taken off as a draft (it is not on the order). */
export function chipOf(status: SessionItemStatus): LineChip | null {
  return CHIPS[status];
}

/** Lines that are still on someone's order: not taken off, not refused, not voided. */
export function counts(item: Pick<SessionItemView, 'status'>): boolean {
  const chip = chipOf(item.status);
  return chip !== null && chip !== 'notAccepted';
}

/**
 * Why a line was not accepted, as staff gave it: the line's own reason (P4-T08.a), else its
 * round's when staff turned the whole round down with one. A voided line, or one with no reason,
 * has none.
 */
export function refusalReason(
  state: Pick<SessionState, 'rounds'>,
  item: Pick<SessionItemView, 'status' | 'roundId' | 'rejectionReason'>,
): string | null {
  if (item.status !== 'rejected') return null;
  const own = item.rejectionReason?.trim();
  if (own) return own;
  if (item.roundId === null) return null;
  const round = state.rounds.find((entry) => entry.id === item.roundId);
  const reason = round?.rejectionReason?.trim();
  return reason ? reason : null;
}

type Lines = Pick<SessionState, 'items'>;

/** A person's own lines, drafts first, then the sent ones; each group in the state's order. */
export function linesOf(state: Lines, participantId: string): SessionItemView[] {
  const own = state.items.filter(
    (item) => item.participantId === participantId && chipOf(item.status) !== null,
  );
  return [
    ...own.filter((item) => item.status === 'draft'),
    ...own.filter((item) => item.status !== 'draft'),
  ];
}

/** Lines someone else added that this person shares (any status), for "Shared with you". */
export function sharedWith(state: Lines, participantId: string): SessionItemView[] {
  return state.items.filter(
    (item) =>
      item.participantId !== participantId &&
      chipOf(item.status) !== null &&
      item.shares.some((share) => share.participantId === participantId),
  );
}

/**
 * What each person has on the order so far (minor units), before service and tax: their own lines,
 * and their exact part of each shared one. Lines still to be sent or approved count too, unlike on
 * the bill. The parts of a dish always add up to its price.
 */
export function runningTotals(
  state: Pick<SessionState, 'session' | 'items' | 'participants'>,
  currency: Currency,
): Map<string, number> {
  const lines = state.items.filter(counts);
  const known = new Set(state.participants.map((person) => person.id));
  const named = lines.flatMap((line) => [
    line.participantId,
    ...line.shares.map((share) => share.participantId),
  ]);
  const { people } = computeBill({
    currency,
    participants: [
      ...state.participants.map(({ id, joinedAt, status }) => ({ id, joinedAt, status })),
      // The state no longer lists someone who was removed, but a dish may still name them.
      ...[...new Set(named)]
        .filter((id) => !known.has(id))
        .map((id) => ({ id, joinedAt: state.session.openedAt, status: 'removed' as const })),
    ],
    items: lines.map((line) => ({
      id: line.id,
      ownerId: line.participantId,
      lineTotalMinor: line.lineTotalMinor,
      status: 'accepted' as const,
      shares: line.shares,
    })),
    discounts: [],
    serviceBps: 0,
    taxBps: 0,
    taxInclusive: true,
    taxAppliesToService: false,
    secondary: null,
    splitMode: 'by_person',
    includeEveryone: false,
    customAmounts: null,
    payments: [],
  });
  return new Map(people.map((person) => [person.participantId, person.itemsMinor]));
}

/** How many dishes a person has on the order (quantities added up), for the bar's badge. */
export function itemCountOf(state: Lines, participantId: string): number {
  return state.items
    .filter((item) => item.participantId === participantId && counts(item))
    .reduce((sum, item) => sum + item.quantity, 0);
}

/** A person's own drafts not yet sent. */
export function draftCountOf(state: Lines, participantId: string): number {
  return state.items.filter(
    (item) => item.participantId === participantId && item.status === 'draft',
  ).length;
}

/** People who can say they are ready: at the table with a phone (a staff-added guest has none). */
function canBeReady(person: SessionStateParticipant): boolean {
  return person.status === 'active' && !person.addedByStaff;
}

/** "3 of 4 ready" (GO §5.3): people at the table with a phone, and how many of them are ready. */
export function readiness(state: Pick<SessionState, 'participants'>): {
  ready: number;
  of: number;
} {
  const people = state.participants.filter(canBeReady);
  return { ready: people.filter((person) => person.isReady).length, of: people.length };
}

export interface PersonGroup {
  person: SessionStateParticipant;
  /** Their own lines, drafts first. */
  lines: SessionItemView[];
  /** Lines others added that they share, each shown under them with their part. */
  shared: SessionItemView[];
  subtotalMinor: number;
}

/**
 * The Table tab (GO §11): everyone at the table in join order, this phone's person first, each
 * with their lines, the lines they share and what they have so far. Someone who left stays while
 * they have anything on the order (what they ordered is still theirs, GO §3.4); someone waiting
 * to be let in is not at the table yet.
 */
export function tableGroups(state: SessionState, currency: Currency): PersonGroup[] {
  const meId = state.me.participantId;
  const totals = runningTotals(state, currency);
  const groups = state.participants
    .filter((person) => person.status === 'active' || person.status === 'left')
    .map((person) => ({
      person,
      lines: linesOf(state, person.id),
      shared: sharedWith(state, person.id),
      subtotalMinor: totals.get(person.id) ?? 0,
    }))
    .filter(
      (group) =>
        group.person.status === 'active' || group.lines.length > 0 || group.shared.length > 0,
    );
  const mine = groups.filter((group) => group.person.id === meId);
  return [...mine, ...groups.filter((group) => group.person.id !== meId)];
}

// ── What the live region says (UX §6.5, WCAG 4.1.3) ─────────────────────────────────────────────

/** One change worth saying out loud, in data; the screen puts it into words. */
export type TableAnnouncement =
  | { kind: 'line'; itemId: string; name: SessionItemView['name']; chip: LineChip }
  | { kind: 'ready'; name: string; ready: boolean }
  | { kind: 'joined'; name: string }
  | { kind: 'left'; name: string }
  /** Somebody asked for the bill, or staff opened the table again (P5-T02.b). */
  | { kind: 'billAsked' }
  | { kind: 'reopened' };

/**
 * What changed between two states that the person should hear without looking: a status change
 * of a line of theirs or one they share (sent → in the kitchen → ready), someone else saying they
 * are ready or not, people coming and going, and the bill asked for or the table open again. Their own taps are not repeated (the screen
 * already says what they did), drafts added or changed are not status changes, and nothing is
 * said on the first read.
 */
export function announcements(
  before: SessionState | null,
  after: SessionState | null,
): TableAnnouncement[] {
  if (!before || !after || before.session.id !== after.session.id) return [];
  const meId = after.me.participantId;
  const said: TableAnnouncement[] = [];

  const mine = (item: SessionItemView) =>
    item.participantId === meId || item.shares.some((share) => share.participantId === meId);
  const was = new Map(before.items.map((item) => [item.id, item]));
  for (const item of after.items) {
    const old = was.get(item.id);
    if (!old || old.status === item.status || !mine(item)) continue;
    const chip = chipOf(item.status);
    if (chip === null || chip === 'draft' || chip === chipOf(old.status)) continue;
    said.push({ kind: 'line', itemId: item.id, name: item.name, chip });
  }

  const people = new Map(before.participants.map((person) => [person.id, person]));
  for (const person of after.participants) {
    if (person.id === meId) continue;
    const old = people.get(person.id);
    if (person.status === 'active' && old?.status !== 'active') {
      said.push({ kind: 'joined', name: person.displayName });
    } else if (person.status === 'left' && old?.status === 'active') {
      said.push({ kind: 'left', name: person.displayName });
    } else if (old?.status === 'active' && person.status === 'active') {
      if (old.isReady !== person.isReady) {
        said.push({ kind: 'ready', name: person.displayName, ready: person.isReady });
      }
    }
  }

  if (billAsked(after) && !billAsked(before)) said.push({ kind: 'billAsked' });
  if (after.session.status === 'open' && billAsked(before)) said.push({ kind: 'reopened' });
  return said;
}
