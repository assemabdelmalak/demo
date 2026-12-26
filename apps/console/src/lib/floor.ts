import { type components } from '@radd/api-client';

/**
 * The live floor's rules (P4-T09.a, ADR-064; UX §7): which tables go under which area, how long
 * something has waited, what a line says, and the decision staff start from. Pure, so the screen
 * and the tests read them the same way.
 */

export type LiveFloor = components['schemas']['LiveFloorDto'];
export type FloorTable = LiveFloor['tables'][number];
export type FloorSession = NonNullable<FloorTable['session']>;
export type FloorArea = LiveFloor['areas'][number];
export type PendingRound = LiveFloor['pendingRounds'][number];
export type PendingLine = PendingRound['items'][number];
export type FloorPerson = PendingRound['people'][number];
/** A dish the kitchen marked ready, waiting to be taken to its table (P4-T10). */
export type ReadyLine = LiveFloor['readyLines'][number];
export type FloorCall = LiveFloor['calls'][number];

/** A table open this long gets the "Long-open table" badge (GROUP_ORDERING §3.1). */
export const LONG_OPEN_HOURS = 4;
/** Where each tablet keeps its sound switch; on unless turned off on that tablet. */
export const FLOOR_SOUND_KEY = 'radd.floor.sound';

export type TileState = 'call' | 'pending' | 'bill' | 'seated' | 'free';

/**
 * Whether the table waits for its bill: the whole table, or somebody of a table where each phone
 * orders on its own, whose status stays open for the others (ADR-070).
 */
export function waitsForBill(session: Pick<FloorSession, 'status' | 'billRequestedAt'>): boolean {
  return session.status === 'bill_requested' || session.billRequestedAt !== null;
}

/** What a tile says first, most urgent first (same order as `floorTileState` in the API's rules). */
export function tileState(table: Pick<FloorTable, 'session'>): TileState {
  const session = table.session;
  if (!session) return 'free';
  if (session.openCallCount > 0) return 'call';
  if (session.pendingRoundCount > 0) return 'pending';
  if (waitsForBill(session)) return 'bill';
  return 'seated';
}

/** Whole minutes since `since` at `now`, never below zero (a tablet's clock may run behind). */
export function minutesSince(since: string, now: number): number {
  return Math.max(0, Math.floor((now - Date.parse(since)) / 60_000));
}

export function isLongOpen(session: Pick<FloorSession, 'openedAt'>, now: number): boolean {
  return now - Date.parse(session.openedAt) >= LONG_OPEN_HOURS * 60 * 60 * 1000;
}

export interface FloorSection {
  /** Null for tables in no area. */
  area: FloorArea | null;
  tables: FloorTable[];
}

/** Tables under their area, areas in their order, tables with no area last; empty areas left out. */
export function floorSections(floor: Pick<LiveFloor, 'areas' | 'tables'>): FloorSection[] {
  const known = new Set(floor.areas.map((area) => area.id));
  const sections: FloorSection[] = floor.areas.map((area) => ({
    area,
    tables: floor.tables.filter((table) => table.areaId === area.id),
  }));
  sections.push({
    area: null,
    tables: floor.tables.filter((table) => table.areaId === null || !known.has(table.areaId)),
  });
  return sections.filter((section) => section.tables.length > 0);
}

type Localized = Partial<Record<string, string>>;

/** A name in the reader's language, else English, else any. */
export function localized(text: Localized | null | undefined, locale: string): string {
  if (!text) return '';
  return text[locale] ?? text.en ?? Object.values(text).find((value) => value) ?? '';
}

/** What a line says under its name: the size, the choices, what is left out. */
export function lineDetails(
  line: Pick<PendingLine, 'variantName' | 'optionsSnapshot'>,
  locale: string,
): string[] {
  const details: string[] = [];
  if (line.variantName) details.push(localized(line.variantName, locale));
  for (const option of line.optionsSnapshot) details.push(localized(option.name, locale));
  return details.filter((detail) => detail !== '');
}

export function removedNames(
  line: Pick<PendingLine, 'removedIngredients'>,
  locale: string,
): string[] {
  return line.removedIngredients.map((ingredient) => localized(ingredient.name, locale));
}

/** Whose line it is, by name; a line of someone no longer listed shows no name. */
export function ownerName(round: PendingRound, line: PendingLine): string | null {
  return round.people.find((person) => person.id === line.participantId)?.displayName ?? null;
}

/** Who sent the round: their name, or null when staff sent it for the table. */
export function senderName(round: PendingRound): string | null {
  const id = round.round.submittedByParticipantId;
  if (!id) return null;
  return round.people.find((person) => person.id === id)?.displayName ?? null;
}

export function isSoldOut(line: PendingLine): boolean {
  return line.flags.includes('unavailable');
}

/** One line's choice in the decision dialog. */
export interface LineChoice {
  itemId: string;
  accept: boolean;
  reason: string;
}

/**
 * Where a decision starts: every line accepted, except a line switched off since it was sent,
 * which starts declined with the sold-out reason filled in (GROUP_ORDERING §5.4).
 */
export function startingChoices(round: PendingRound, soldOutReason: string): LineChoice[] {
  return round.items.map((line) =>
    isSoldOut(line)
      ? { itemId: line.id, accept: false, reason: soldOutReason }
      : { itemId: line.id, accept: true, reason: '' },
  );
}

/** Every line declined with one reason ("Decline all"). */
export function declineAll(choices: readonly LineChoice[], reason: string): LineChoice[] {
  return choices.map((choice) => ({ ...choice, accept: false, reason }));
}

/** The lines declined without a reason yet: the decision cannot be sent until each has one. */
export function missingReasons(choices: readonly LineChoice[]): string[] {
  return choices
    .filter((choice) => !choice.accept && choice.reason.trim() === '')
    .map((choice) => choice.itemId);
}

export type DecisionBody = components['schemas']['DecideRoundBodyDto'];

export function decisionBody(choices: readonly LineChoice[], kitchenNote = ''): DecisionBody {
  const note = kitchenNote.trim();
  return {
    decisions: choices.map((choice) =>
      choice.accept
        ? { itemId: choice.itemId, accept: true }
        : { itemId: choice.itemId, accept: false, reason: choice.reason.trim() },
    ),
    ...(note === '' ? {} : { kitchenNote: note }),
  };
}

/** Accept every line as it is. */
export function acceptAllBody(round: PendingRound): DecisionBody {
  return { decisions: round.items.map((line) => ({ itemId: line.id, accept: true })) };
}

/** What the decision comes to: all accepted, some, or none. */
export function decisionOutcome(choices: readonly LineChoice[]): 'all' | 'some' | 'none' {
  const accepted = choices.filter((choice) => choice.accept).length;
  if (accepted === choices.length) return 'all';
  return accepted === 0 ? 'none' : 'some';
}

/** The round's total as sent, in minor units of the restaurant's currency. */
export function roundTotal(round: PendingRound): number {
  return round.items.reduce((sum, line) => sum + line.lineTotalMinor, 0);
}

/** Reads the tablet's sound switch: on unless this tablet turned it off. */
export function readSoundOn(storage: Pick<Storage, 'getItem'> | undefined): boolean {
  try {
    return storage?.getItem(FLOOR_SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function writeSoundOn(storage: Pick<Storage, 'setItem'> | undefined, on: boolean): void {
  try {
    storage?.setItem(FLOOR_SOUND_KEY, on ? 'on' : 'off');
  } catch {
    // A private window may refuse; the switch still works for this visit.
  }
}

/**
 * Whether an event means a new round waits for staff: a `round.submitted` whose round is
 * `pending_approval` (a round sent straight to the kitchen is the kitchen's).
 */
export function isNewPendingRound(type: string, payload: unknown): boolean {
  if (type !== 'round.submitted' || typeof payload !== 'object' || payload === null) return false;
  const round = (payload as { round?: { status?: unknown } }).round;
  return round?.status === 'pending_approval';
}

/**
 * Whether an event means the kitchen just marked a dish ready (P4-T10): the floor rings, so staff
 * take it to the table.
 */
export function isReadyAlert(type: string, payload: unknown): boolean {
  if (type !== 'item.upserted' || typeof payload !== 'object' || payload === null) return false;
  return (payload as { item?: { status?: unknown } }).item?.status === 'ready';
}

/**
 * Whether an event means a table just called staff (P4-T11, ADR-065): a `waiter_call.updated`
 * for a call still `open`. "On my way" and "Done" change a call too, but ring nothing.
 */
export function isNewCall(type: string, payload: unknown): boolean {
  if (type !== 'waiter_call.updated' || typeof payload !== 'object' || payload === null) {
    return false;
  }
  return (payload as { call?: { status?: unknown } }).call?.status === 'open';
}

/**
 * Whether an event means a table just asked for its bill (P5-T03.b, ADR-070). Staff asking for it
 * themselves name nobody, and ring nothing: they are at it already.
 */
export function isBillAsked(type: string, payload: unknown): boolean {
  if (type !== 'bill.requested' || typeof payload !== 'object' || payload === null) return false;
  return typeof (payload as { participantId?: unknown }).participantId === 'string';
}

/** The tables with dishes ready to take to them, and how many each. */
export function readyCountBySession(lines: readonly ReadyLine[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of lines) counts.set(line.sessionId, (counts.get(line.sessionId) ?? 0) + 1);
  return counts;
}

/** The events that change what the floor shows; anything else is not the floor's. */
export const FLOOR_EVENTS: ReadonlySet<string> = new Set([
  'session.opened',
  'session.updated',
  'participant.joined',
  'participant.updated',
  'participant.join_requested',
  'participant.left',
  'item.upserted',
  'item.removed',
  'round.submitted',
  'round.decided',
  'menu.availability_changed',
  'waiter_call.updated',
  // A table closed or let go (P4-T12): its tile is free again.
  'session.closed',
  // A table asked for its bill (P5-T03.b).
  'bill.requested',
]);

/** The restaurant the floor shows: the one asked for, else the one used last, else the first. */
export function pickRestaurant(
  restaurants: readonly { id: string }[],
  asked: string | null | undefined,
  lastUsed: string | null | undefined,
): string | null {
  const ids = restaurants.map((restaurant) => restaurant.id);
  if (asked && ids.includes(asked.toLowerCase())) return asked.toLowerCase();
  if (lastUsed && ids.includes(lastUsed)) return lastUsed;
  return ids[0] ?? null;
}
