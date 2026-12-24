import {
  type PaymentMethod,
  type SessionItemView,
  type SessionState,
  type SessionStateParticipant,
  shareFraction,
  type TableBill,
  tableBillSchema,
} from '@radd/shared';
import { type BillPerson, type BillPersonStatus } from '@radd/shared/billing';
import { type Locale } from '@radd/shared/i18n';
import {
  type CurrencyDisplay,
  formatMoney,
  type FormattedPrice,
  formatPrice,
  sumMinor,
} from '@radd/shared/money';

import { orderRequestId } from './order-request-id';

/**
 * The phone's side of the bill (P5-T02.b, ADR-070, ADR-071; GROUP_ORDERING §8, UX §6.6): reading
 * it, asking for it, the host's split and "I'll pay for…", and what the Bill tab shows of an
 * answer. Every amount is the server's (`computeBill`), never worked out here. Loaded only at a
 * table, with the rest of the table's code (ADR-061).
 */

type FetchImpl = typeof fetch;

// ── The calls ───────────────────────────────────────────────────────────────────────────────────

/** Why the bill could not be read or changed, each with its own words on the tab. */
export type BillProblem =
  /** Nothing was sent at the table yet. */
  | 'NOTHING_TO_BILL'
  | 'ORDERING_DISABLED'
  | 'HOST_ONLY'
  /** Somebody paid, so the split stays as it is. */
  | 'SPLIT_LOCKED'
  /** Someone named has no part of the bill any more. */
  | 'BILL_PERSON_INVALID'
  | 'RATE_LIMITED'
  | 'NOT_AT_TABLE'
  | 'OFFLINE'
  | 'FAILED';

export interface BillFailure {
  ok: false;
  problem: BillProblem;
  /** Seconds to wait, for `RATE_LIMITED`; 0 otherwise. */
  retryAfter: number;
}

export type BillAnswer = { ok: true; bill: TableBill } | BillFailure;

const OWN_WORDS: ReadonlySet<string> = new Set<BillProblem>([
  'NOTHING_TO_BILL',
  'ORDERING_DISABLED',
  'HOST_ONLY',
  'SPLIT_LOCKED',
  'BILL_PERSON_INVALID',
]);

/** A minute, the limits' window (API §8), when the answer does not say how long to wait. */
const DEFAULT_WAIT_SECONDS = 60;

async function failureOf(res: Response): Promise<BillFailure> {
  const body = (await res.json().catch(() => null)) as { code?: unknown } | null;
  const code = typeof body?.code === 'string' ? body.code : '';
  if (OWN_WORDS.has(code)) return { ok: false, problem: code as BillProblem, retryAfter: 0 };
  if (res.status === 429) {
    const seconds = Number(res.headers.get('retry-after'));
    const known = Number.isFinite(seconds) && seconds > 0;
    return {
      ok: false,
      problem: 'RATE_LIMITED',
      retryAfter: known ? Math.ceil(seconds) : DEFAULT_WAIT_SECONDS,
    };
  }
  const gone = res.status === 401 || res.status === 403 || res.status === 410;
  return { ok: false, problem: gone ? 'NOT_AT_TABLE' : 'FAILED', retryAfter: 0 };
}

export interface BillCalls {
  read(): Promise<BillAnswer>;
  /** Asks for the bill for the whole table; asking again changes nothing. */
  ask(): Promise<BillAnswer>;
  /** The host's split; `includeEveryone` counts for `equal` only. */
  split(mode: 'by_person' | 'equal', includeEveryone: boolean): Promise<BillAnswer>;
  /** "I'll pay for…": takes the place of this person's note before. */
  payFor(participantIds: string[], methodHint: PaymentMethod | null): Promise<BillAnswer>;
  takeNoteBack(): Promise<BillAnswer>;
}

/**
 * The bill's routes for this phone's person (API §3). The participant token and the device cookie
 * travel as cookies. Every change sent twice is the same change, so each tap has its own key.
 */
export function billCalls({
  apiUrl,
  sessionId,
  fetchImpl = fetch,
  newKey = () => orderRequestId(),
}: {
  apiUrl: string;
  sessionId: string;
  fetchImpl?: FetchImpl;
  newKey?: () => string;
}): BillCalls {
  const send = async (path: string, method: string, body?: unknown): Promise<BillAnswer> => {
    let res: Response;
    try {
      res = await fetchImpl(
        `${apiUrl}/v1/public/sessions/${encodeURIComponent(sessionId)}/${path}`,
        {
          method,
          credentials: 'include',
          cache: 'no-store',
          headers: {
            accept: 'application/json',
            ...(method === 'GET' ? {} : { 'idempotency-key': newKey() }),
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
      );
    } catch {
      return { ok: false, problem: 'OFFLINE', retryAfter: 0 };
    }
    if (!res.ok) return failureOf(res);
    const parsed = tableBillSchema.safeParse(await res.json().catch(() => null));
    return parsed.success
      ? { ok: true, bill: parsed.data }
      : { ok: false, problem: 'FAILED', retryAfter: 0 };
  };
  return {
    read: () => send('bill', 'GET'),
    ask: () => send('bill-request', 'POST', {}),
    split: (mode, includeEveryone) =>
      send('split-mode', 'PUT', {
        mode,
        ...(mode === 'equal' ? { includeEveryone } : {}),
      }),
    payFor: (payForParticipantIds, methodHint) =>
      send('payment-notes', 'POST', { payForParticipantIds, methodHint }),
    takeNoteBack: () => send('payment-notes/mine', 'DELETE'),
  };
}

// ── The bill on screen ──────────────────────────────────────────────────────────────────────────

/** One change often sends several events: one read answers them all. */
export const BILL_READ_WAIT_MS = 150;

export interface BillView {
  bill: TableBill | null;
  /** Why the last read failed. The bill read before it stays on screen. */
  failure: BillFailure | null;
  /** This person had settled their part, and more came on the bill since (E9). */
  addedSincePaid: boolean;
}

export interface BillTimers {
  set(run: () => void, ms: number): unknown;
  clear(timer: unknown): void;
}

const EMPTY: BillView = { bill: null, failure: null, addedSincePaid: false };

const browserTimers: BillTimers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (timer) => {
    clearTimeout(timer as ReturnType<typeof setTimeout>);
  },
};

/**
 * Keeps an open Bill tab on the table's latest bill. The table's events say that the bill moved on
 * and to which version (`follow`); the bill is then read again, once for a burst of events, and
 * not at all when an answer the phone already holds is as new. While the tab is closed (`rest`)
 * nothing is read.
 */
export class TableBillStore {
  private view: BillView = EMPTY;
  private following = false;
  /** This phone's person, known once the table's state is read. */
  private meId = '';
  /** The table's version the screen wants a bill of, and the one the last good read answered. */
  private wanted = 0;
  private answered = 0;
  private reading = false;
  private timer: unknown = null;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly read: () => Promise<BillAnswer>,
    private readonly timers: BillTimers = browserTimers,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  get = (): BillView => this.view;

  /** The Bill tab of `meId`'s phone is open and the table is at `version`. */
  follow(version: number, meId: string): void {
    this.following = true;
    this.meId = meId;
    this.wanted = Math.max(this.wanted, version);
    const held = this.view.bill?.session.version ?? 0;
    if (this.view.bill && !this.view.failure && this.wanted <= Math.max(held, this.answered)) {
      return;
    }
    this.schedule(BILL_READ_WAIT_MS);
  }

  /** The Bill tab closed: what was read stays, nothing more is read. */
  rest(): void {
    this.following = false;
    this.stopTimer();
  }

  /** Reads now: the person asked again, or a refusal said the screen is behind. */
  refresh(): void {
    this.stopTimer();
    this.schedule(0);
  }

  /** The bill as a read or a change answered it, unless a newer one is already shown. */
  put(bill: TableBill): void {
    const before = this.view.bill;
    if (before && bill.session.version < before.session.version) return;
    const mine = (from: TableBill | null) =>
      from?.people.find((card) => card.participantId === this.meId);
    const was = mine(before);
    const now = mine(bill);
    const owes = (now?.dueMinor ?? 0) > 0;
    const hadSettled = was !== undefined && was.paidMinor > 0 && was.dueMinor === 0;
    this.show({
      bill,
      failure: null,
      addedSincePaid: owes && (hadSettled || this.view.addedSincePaid),
    });
  }

  private stopTimer(): void {
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = null;
  }

  private schedule(ms: number): void {
    if (this.timer !== null || this.reading) return;
    this.timer = this.timers.set(() => {
      this.timer = null;
      void this.run();
    }, ms);
  }

  private async run(): Promise<void> {
    this.reading = true;
    const asked = this.wanted;
    const answer = await this.read();
    this.reading = false;
    if (answer.ok) {
      this.answered = Math.max(this.answered, asked);
      this.put(answer.bill);
      // The table moved on while the read was on its way.
      if (this.following && this.wanted > Math.max(asked, answer.bill.session.version)) {
        this.schedule(BILL_READ_WAIT_MS);
      }
      return;
    }
    this.show({ ...this.view, failure: answer });
    if (this.following && answer.problem === 'RATE_LIMITED') {
      this.schedule(answer.retryAfter * 1_000);
    }
  }

  private show(view: BillView): void {
    this.view = view;
    for (const listener of this.listeners) listener();
  }
}

/**
 * What of the table's state the bill hangs on besides its own event: who is at the table, whether
 * the bill was asked for, the split and the locked rate. A change of it means reading again.
 */
export function billSignature(state: SessionState | null): string {
  if (!state) return '';
  const { status, splitMode, lbpRateSnapshot } = state.session;
  const people = state.participants.map((person) => `${person.id}:${person.status}`);
  return [status, splitMode, String(lbpRateSnapshot), ...people].join();
}

// ── What the tab shows ──────────────────────────────────────────────────────────────────────────

export interface BillCardLine {
  itemId: string;
  /** The dish as the table's state holds it; missing for a moment when the bill is ahead of it. */
  item: SessionItemView | null;
  /** "⅓" of a shared dish; null when it is theirs alone. */
  part: string | null;
  amountMinor: number;
}

export interface BillCard {
  card: BillPerson;
  /** Null for someone the table's state no longer lists. */
  person: SessionStateParticipant | null;
  isMe: boolean;
  lines: BillCardLine[];
  /** Null for someone with nothing to pay and nothing paid. */
  status: BillPersonStatus | null;
}

/**
 * The person cards (UX §6.6): mine first, always, then the others in the order they joined, each
 * only when they have something on the bill or a part to pay.
 */
export function billCards(
  bill: Pick<TableBill, 'people'>,
  state: Pick<SessionState, 'me' | 'participants' | 'items'>,
): BillCard[] {
  const items = new Map(state.items.map((item) => [item.id, item]));
  const people = new Map(state.participants.map((person) => [person.id, person]));
  const cards = bill.people
    .map((card): BillCard => {
      const settles = card.totalMinor > 0 || card.paidMinor > 0;
      return {
        card,
        person: people.get(card.participantId) ?? null,
        isMe: card.participantId === state.me.participantId,
        lines: card.items.map(({ itemId, weight, totalWeight, amountMinor }) => ({
          itemId,
          item: items.get(itemId) ?? null,
          part: weight === totalWeight ? null : shareFraction(weight, totalWeight).text,
          amountMinor,
        })),
        status: settles ? card.status : null,
      };
    })
    .filter(({ isMe, lines, status }) => isMe || lines.length > 0 || status !== null);
  return [...cards.filter((card) => card.isMe), ...cards.filter((card) => !card.isMe)];
}

/** Dishes of the table that are not on the bill yet: not sent, or waiting for staff's yes. */
export function notOnBillYet(state: Pick<SessionState, 'items'>): {
  drafts: number;
  waiting: number;
} {
  const quantityOf = (status: SessionItemView['status']) =>
    state.items
      .filter((item) => item.status === status)
      .reduce((sum, item) => sum + item.quantity, 0);
  return { drafts: quantityOf('draft'), waiting: quantityOf('pending_approval') };
}

/** Who still has something to pay, for "I'll pay for…": the reader first. */
export function payablePeople(cards: readonly BillCard[]): BillCard[] {
  return cards.filter(({ card }) => card.dueMinor > 0);
}

/** Money on the bill, in the bill's own currencies and at the bill's own rate. */
export interface BillMoney {
  /** One amount in the base currency. */
  base(minor: number): string;
  /** An amount the server gave in both currencies. */
  both(amount: Pick<BillPerson, 'totalMinor' | 'secondary'>): FormattedPrice;
  /** What the chosen people still owe, together. */
  dueOf(cards: readonly BillCard[]): FormattedPrice;
}

export function billMoney({ money }: Pick<TableBill, 'money'>, locale: Locale): BillMoney {
  const display: CurrencyDisplay = {
    base: money.currency,
    showSecondary: money.showSecondary,
    rounding: { step: money.lbpRoundingStep, mode: money.lbpRoundingMode },
  };
  const base = (minor: number) => formatMoney(minor, money.currency, locale);
  return {
    base,
    both: ({ totalMinor, secondary }) => ({
      primary: base(totalMinor),
      secondary: secondary ? formatMoney(secondary.minor, secondary.currency, locale) : null,
    }),
    dueOf: (cards) =>
      formatPrice(sumMinor(cards.map(({ card }) => card.dueMinor)), display, money.lbpRate, locale),
  };
}

/** Basis points as a percentage with no more digits than it needs: 1000 is "10%", 1250 "12.5%". */
export function percentText(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const rest = String(bps % 100)
    .padStart(2, '0')
    .replace(/0+$/, '');
  return `${String(whole)}${rest === '' ? '' : `.${rest}`}%`;
}
