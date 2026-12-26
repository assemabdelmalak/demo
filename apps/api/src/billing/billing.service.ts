import { Injectable } from '@nestjs/common';

import {
  bumpTableSession,
  clearPersonBillRequests,
  currentTenantScope,
  type DbTransaction,
  findSessionParticipant,
  findTableSession,
  hasOrderedSessionLines,
  insertPaymentNote,
  isLiveSession,
  listPaymentNotes,
  listSessionParticipants,
  type ParticipantRow,
  readBillMoneySettings,
  readSessionBill,
  resolveBillCalls,
  type SessionChanges,
  type SessionRow,
  sessionSeenBy,
  toPaymentNote,
  toSessionView,
  toStaffDiscount,
  toStaffPayment,
  toWaiterCallView,
  updateSessionParticipant,
  withdrawPaymentNote,
} from '@radd/db';
import {
  assertCan,
  type Bill,
  billFor,
  DomainError,
  type MemberActor,
  owesAgain,
  type PaymentNote,
  type PaymentNoteBody,
  type SetSplitModeBody,
  type SplitMode,
  type StaffSetSplitModeBody,
  type TableBill,
  withoutBillCard,
} from '@radd/shared';

import { AuditService } from '../audit/audit.service';
import { type ParticipantClaims } from '../sessions/participant-token';
import {
  requireGroupOrdering,
  requireHost,
  type SessionScope,
  SessionsService,
} from '../sessions/sessions.service';
import { BillLimit } from './bill-limit';

/** Asking for the bill from a phone may be turned back by its limit (`429` with Retry-After). */
export type BillRequestOutcome =
  { kind: 'bill'; bill: TableBill } | { kind: 'limited'; retryAfter: number };

/** How the table splits its bill, as the session's row keeps it. */
interface SplitChoice {
  splitMode: SplitMode;
  splitIncludeEveryone: boolean;
  customSplit: Record<string, number> | null;
}

export function scopeTx(): DbTransaction {
  const scope = currentTenantScope();
  if (!scope) throw new Error('the bill needs the request transaction');
  return scope.tx;
}

const sameAmounts = (a: SplitChoice['customSplit'], b: SplitChoice['customSplit']): boolean => {
  const left = Object.entries(a ?? {});
  const right = b ?? {};
  return (
    (a === null) === (b === null) &&
    left.length === Object.keys(right).length &&
    left.every(([id, amount]) => right[id] === amount)
  );
};

/**
 * Asking for the bill and reading it (P5-T02.a, ADR-070), and "I'll pay for…" notes (ADR-071).
 *
 * The amounts always come from `computeBill()` over what the database holds. Each change locks the
 * session's row, bumps its version once, sends its events (`bill.updated` with the new totals
 * among them) and is audited. Every change answers the bill as it is after it. At a table where
 * each phone orders on its own (ADR-067) a phone reads only its own card, the bill always goes by
 * person, nobody pays for anybody else, and a phone that asks for the bill stops ordering alone
 * (the owner, 2026-12-24).
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly sessions: SessionsService,
    private readonly audit: AuditService,
    private readonly limit: BillLimit,
  ) {}

  // ── The table's phones ──────────────────────────────────────────────────────────────────────

  /** `GET /public/sessions/{sid}/bill`: the table's bill, or only the reader's card. */
  async read(claims: ParticipantClaims): Promise<TableBill> {
    return this.sessions.inSession(
      claims,
      { requireActive: true, lock: 'share' },
      ({ tx, session, me }) => this.view(tx, session, me.id),
    );
  }

  /**
   * `POST /public/sessions/{sid}/bill-request`: anyone at the table asks for the bill
   * (GROUP_ORDERING §8). Where each phone orders on its own they ask for their own part, and the
   * others go on ordering. Asking again changes nothing.
   */
  async request(claims: ParticipantClaims): Promise<BillRequestOutcome> {
    return this.sessions.inSession(claims, { requireActive: true }, async ({ tx, session, me }) => {
      if (session.status === 'bill_requested') {
        return { kind: 'bill', bill: await this.view(tx, session, me.id) } as const;
      }
      const alone = !session.groupOrdering;
      await this.requireSomethingToBill(tx, session, alone ? me.id : undefined);
      const decision = await this.limit.take('request', me.id);
      if (!decision.allowed) return { kind: 'limited', retryAfter: decision.retryAfter } as const;
      const bumped = alone
        ? await this.askAlone(tx, session, me)
        : await this.ask(tx, session, { type: 'diner', id: me.id });
      return { kind: 'bill', bill: await this.view(tx, bumped, me.id) } as const;
    });
  }

  /** `PUT /public/sessions/{sid}/split-mode`: the host switches between by person and equal. */
  async setSplit(claims: ParticipantClaims, body: SetSplitModeBody): Promise<TableBill> {
    return this.sessions.inSession(claims, { requireActive: true }, async ({ tx, session, me }) => {
      requireGroupOrdering(session);
      requireHost(session, me);
      const after = await this.applySplit(tx, session, body, { type: 'diner', id: me.id });
      return this.view(tx, after, me.id);
    });
  }

  /**
   * `POST /public/sessions/{sid}/payment-notes`: "I'll pay for…" (ADR-071). It tells the table and
   * staff who means to pay for whom; nothing is paid by it. A new note takes the place of the
   * person's one before; the same note again changes nothing.
   */
  async addNote(claims: ParticipantClaims, body: PaymentNoteBody): Promise<TableBill> {
    return this.sessions.inSession(claims, { requireActive: true }, async (scope) => {
      const { tx, session, me } = scope;
      requireGroupOrdering(session);
      const { bill } = await readSessionBill(tx, session);
      this.requireOnBill(bill, body.payForParticipantIds);
      const named = new Set(body.payForParticipantIds);
      const forParticipantIds = bill.people
        .map((card) => card.participantId)
        .filter((id) => named.has(id));
      const methodHint = body.methodHint ?? null;

      const standing = (await listPaymentNotes(tx, session.id)).find(
        (note) => note.payerParticipantId === me.id,
      );
      if (
        standing?.methodHint === methodHint &&
        standing.forParticipantIds.length === named.size &&
        standing.forParticipantIds.every((id) => named.has(id))
      ) {
        return this.view(tx, session, me.id);
      }
      await this.limit.takeChange(me.id);
      if (standing) await withdrawPaymentNote(tx, session.id, me.id);
      const note = await insertPaymentNote(tx, {
        organizationId: claims.oid,
        restaurantId: session.restaurantId,
        sessionId: session.id,
        payerParticipantId: me.id,
        forParticipantIds,
        methodHint,
      });
      return this.noteChanged(scope, 'payment_note.create', note.id, {
        forParticipantIds,
        methodHint,
        replaced: standing !== undefined,
      });
    });
  }

  /** `DELETE /public/sessions/{sid}/payment-notes/mine`: takes the person's note back, if any. */
  async withdrawNote(claims: ParticipantClaims): Promise<TableBill> {
    return this.sessions.inSession(claims, { requireActive: true }, async (scope) => {
      const { tx, session, me } = scope;
      const note = await withdrawPaymentNote(tx, session.id, me.id);
      if (!note) return this.view(tx, session, me.id);
      return this.noteChanged(scope, 'payment_note.withdraw', note.id, { withdrawn: true });
    });
  }

  // ── Staff ───────────────────────────────────────────────────────────────────────────────────

  /** `GET /restaurants/{rid}/sessions/{sid}/bill`: every card and note, at any table. */
  async staffRead(actor: MemberActor, restaurantId: string, sid: string): Promise<TableBill> {
    assertCan(actor, 'session.read');
    const tx = scopeTx();
    const session = await this.staffSession(tx, restaurantId, sid, 'share');
    return this.view(tx, session, null);
  }

  /**
   * `POST …/bill-request`: staff ask for the table ("the bill, please" said aloud), also where each
   * phone orders on its own: every phone there stops.
   */
  async staffRequest(actor: MemberActor, restaurantId: string, sid: string): Promise<TableBill> {
    assertCan(actor, 'bill.request');
    const tx = scopeTx();
    const session = await this.staffSession(tx, restaurantId, sid, 'update');
    if (session.status === 'bill_requested') return this.view(tx, session, null);
    await this.requireSomethingToBill(tx, session);
    return this.view(tx, await this.ask(tx, session, null), null);
  }

  /**
   * `POST …/reopen`: a late dessert (GROUP_ORDERING §3.1). The table orders again and the rate
   * follows the restaurant's until the bill is asked for again. An open table stays as it is; one
   * person who asked for their own bill there orders again with `reopenPerson`.
   */
  async reopen(actor: MemberActor, restaurantId: string, sid: string): Promise<TableBill> {
    assertCan(actor, 'session.reopen.bill_requested');
    const tx = scopeTx();
    const session = await this.staffSession(tx, restaurantId, sid, 'update');
    if (session.status !== 'bill_requested') return this.view(tx, session, null);
    await clearPersonBillRequests(tx, session.id);
    const bumped = await bumpTableSession(tx, session.id, {
      status: 'open',
      lbpRateSnapshot: null,
      billRequestedAt: null,
    });
    await this.sessions.publish(tx, bumped, [{ kind: 'session' }, { kind: 'bill' }]);
    await this.audit.record(
      {
        action: 'session.reopen',
        entityType: 'table_session',
        entityId: session.id,
        before: { status: session.status, lbpRateSnapshot: session.lbpRateSnapshot },
        after: { status: bumped.status, lbpRateSnapshot: null },
      },
      { restaurantId },
    );
    return this.view(tx, bumped, null);
  }

  /**
   * `POST …/participants/{pid}/reopen`: a late dessert for one person who asked for their own bill,
   * where each phone orders on its own. The rate stays locked while somebody else's ask stands.
   * Someone who did not ask stays as they are.
   */
  async reopenPerson(
    actor: MemberActor,
    restaurantId: string,
    sid: string,
    participantId: string,
  ): Promise<TableBill> {
    assertCan(actor, 'session.reopen.bill_requested');
    const tx = scopeTx();
    const session = await this.staffSession(tx, restaurantId, sid, 'update');
    const person = await findSessionParticipant(tx, session.id, participantId);
    if (!person) throw new DomainError('NOT_FOUND', { detail: 'Nobody by that ID at this table' });
    if (person.billRequestedAt === null) return this.view(tx, session, null);
    const row = await updateSessionParticipant(tx, person.id, { billRequestedAt: null });
    const asked = (await listSessionParticipants(tx, session.id)).some(
      (other) => other.billRequestedAt !== null,
    );
    // A table staff asked the bill of stays as it is: only opening it again starts it.
    const changes: SessionChanges =
      session.status === 'open'
        ? {
            ...(await this.waitingChanges(tx, session)),
            ...(asked ? {} : { lbpRateSnapshot: null }),
          }
        : {};
    const bumped = await bumpTableSession(tx, session.id, changes);
    await this.sessions.publish(tx, bumped, [
      { kind: 'person_session', row },
      { kind: 'staff_session' },
      { kind: 'bill' },
    ]);
    await this.audit.record(
      {
        action: 'session.reopen',
        entityType: 'table_session',
        entityId: session.id,
        before: { participantId: person.id, lbpRateSnapshot: session.lbpRateSnapshot },
        after: { participantId: person.id, lbpRateSnapshot: bumped.lbpRateSnapshot },
      },
      { restaurantId },
    );
    return this.view(tx, bumped, null);
  }

  /** `PUT …/split-mode`: staff set any split, custom amounts too. */
  async staffSetSplit(
    actor: MemberActor,
    restaurantId: string,
    sid: string,
    body: StaffSetSplitModeBody,
  ): Promise<TableBill> {
    assertCan(actor, 'bill.split');
    const tx = scopeTx();
    const session = await this.staffSession(tx, restaurantId, sid, 'update');
    return this.view(tx, await this.applySplit(tx, session, body, null), null);
  }

  // ── Helpers, shared with `PaymentsService` ──────────────────────────────────────────────────────

  /**
   * The bill as `readerId`'s phone or staff (`null`) may see it. The caller holds the session's
   * row, so the answer belongs to its version.
   */
  async view(tx: DbTransaction, session: SessionRow, readerId: string | null): Promise<TableBill> {
    const { bill, money, hasPayments, payments, discounts } = await readSessionBill(tx, session);
    const only = readerId !== null && !session.groupOrdering ? readerId : undefined;
    const part = billFor(bill, only);
    return {
      session: {
        ...toSessionView(session),
        splitMode: session.splitMode,
        lbpRateSnapshot: session.lbpRateSnapshot,
        billRequestedAt: session.billRequestedAt?.toISOString() ?? null,
      },
      money: {
        currency: money.currency,
        showSecondary: money.showSecondary,
        lbpRate: money.lbpRate,
        rateLocked: session.lbpRateSnapshot !== null,
        lbpRoundingStep: money.lbpRoundingStep,
        lbpRoundingMode: money.lbpRoundingMode,
        serviceBps: money.serviceBps,
        taxBps: money.taxBps,
        taxInclusive: money.taxInclusive,
      },
      split: {
        chosen: session.splitMode,
        inForce: bill.splitMode,
        includeEveryone: session.splitIncludeEveryone,
        customAmounts:
          session.customSplit &&
          Object.entries(session.customSplit).map(([participantId, amountMinor]) => ({
            participantId,
            amountMinor,
          })),
        customLeftMinor: bill.customLeftMinor,
        changeable: session.groupOrdering && !hasPayments,
      },
      ...part,
      notes: only === undefined ? await this.notes(tx, session, bill) : [],
      owesAgainIds: owesAgain({ people: part.people }, payments),
      staff:
        readerId === null
          ? { payments: payments.map(toStaffPayment), discounts: discounts.map(toStaffDiscount) }
          : null,
    };
  }

  /**
   * Where each phone orders on its own: the change to when the table's bill was asked for, which is
   * when the first person still waiting for theirs asked. Someone who asked and paid all their part
   * waits no more, so the floor stops saying so while the others go on. Empty when nothing changes.
   */
  async waitingChanges(
    tx: DbTransaction,
    session: SessionRow,
  ): Promise<Pick<SessionChanges, 'billRequestedAt'>> {
    if (session.groupOrdering || session.status !== 'open') return {};
    const people = await listSessionParticipants(tx, session.id);
    const { bill } = await readSessionBill(tx, session);
    const settled = new Set(
      bill.people
        .filter((card) => card.paidMinor > 0 && card.dueMinor === 0)
        .map((card) => card.participantId),
    );
    const asks = people.flatMap(({ id, billRequestedAt }) =>
      billRequestedAt === null || settled.has(id) ? [] : [billRequestedAt.getTime()],
    );
    const first = asks.length === 0 ? null : Math.min(...asks);
    if (first === (session.billRequestedAt?.getTime() ?? null)) return {};
    return { billRequestedAt: first === null ? null : new Date(first) };
  }

  /** The notes still standing, naming only people with a card on the bill now. */
  private async notes(tx: DbTransaction, session: SessionRow, bill: Bill): Promise<PaymentNote[]> {
    return (await listPaymentNotes(tx, session.id))
      .map(toPaymentNote)
      .map((note) => {
        const gone = new Set(withoutBillCard(bill, note.forParticipantIds));
        return { ...note, forParticipantIds: note.forParticipantIds.filter((id) => !gone.has(id)) };
      })
      .filter((note) => note.forParticipantIds.length > 0);
  }

  /**
   * `409 ORDERING_DISABLED` where nobody orders, `409 NOTHING_TO_BILL` before anything is sent, by
   * `participantId` when only their part is asked for.
   */
  private async requireSomethingToBill(
    tx: DbTransaction,
    session: SessionRow,
    participantId?: string,
  ): Promise<void> {
    if (session.orderingMode === 'browse_only') throw new DomainError('ORDERING_DISABLED');
    if (!(await hasOrderedSessionLines(tx, session.id, participantId))) {
      throw new DomainError('NOTHING_TO_BILL');
    }
  }

  requireOnBill(bill: Bill, participantIds: readonly string[]): void {
    const strangers = withoutBillCard(bill, participantIds);
    if (strangers.length > 0) {
      throw new DomainError('BILL_PERSON_INVALID', { extensions: { participantIds: strangers } });
    }
  }

  /**
   * `open` → `bill_requested` (GROUP_ORDERING §8): the rate is locked at the restaurant's now
   * (unless one person's ask locked it already), and the table's open "the bill" calls are done.
   * `diner` is null when staff asked.
   */
  private async ask(
    tx: DbTransaction,
    session: SessionRow,
    diner: { type: 'diner'; id: string } | null,
  ): Promise<SessionRow> {
    const lbpRate = await this.rateToLock(tx, session);
    const bumped = await bumpTableSession(tx, session.id, {
      status: 'bill_requested',
      lbpRateSnapshot: lbpRate,
      billRequestedAt: session.billRequestedAt ?? new Date(),
    });
    const calls = await resolveBillCalls(tx, session.id);
    await this.sessions.publish(tx, bumped, [
      { kind: 'session' },
      ...calls.map((call) => ({ kind: 'call' as const, call: toWaiterCallView(call) })),
      { kind: 'bill_requested', participantId: diner?.id ?? null },
      { kind: 'bill' },
    ]);
    await this.audit.record(
      {
        action: 'session.bill_request',
        entityType: 'table_session',
        entityId: session.id,
        before: { status: session.status },
        after: { status: bumped.status, lbpRateSnapshot: lbpRate, callsResolved: calls.length },
      },
      { ...(diner ? { actor: diner } : {}), restaurantId: session.restaurantId },
    );
    return bumped;
  }

  /**
   * Where each phone orders on its own, one person asks for their part (the owner, 2026-12-24): only
   * their phone stops, and only their "the bill" call is done. The table's pound rate is locked at
   * the first ask, for everybody: it is one bill, and what was paid at a rate stays right.
   */
  private async askAlone(
    tx: DbTransaction,
    session: SessionRow,
    me: ParticipantRow,
  ): Promise<SessionRow> {
    const lbpRate = await this.rateToLock(tx, session);
    const row = await updateSessionParticipant(tx, me.id, { billRequestedAt: new Date() });
    const bumped = await bumpTableSession(tx, session.id, {
      lbpRateSnapshot: lbpRate,
      ...(await this.waitingChanges(tx, session)),
    });
    const calls = await resolveBillCalls(tx, session.id, me.id);
    await this.sessions.publish(tx, bumped, [
      { kind: 'person_session', row },
      ...calls.map((call) => ({ kind: 'call' as const, call: toWaiterCallView(call) })),
      { kind: 'bill_requested', participantId: me.id },
      { kind: 'bill' },
    ]);
    await this.audit.record(
      {
        action: 'session.bill_request',
        entityType: 'table_session',
        entityId: session.id,
        after: { participantId: me.id, lbpRateSnapshot: lbpRate, callsResolved: calls.length },
      },
      { actor: { type: 'diner', id: me.id }, restaurantId: session.restaurantId },
    );
    return sessionSeenBy(bumped, row);
  }

  /** The rate the bill keeps from its first ask on: the restaurant's then (E19). */
  private async rateToLock(tx: DbTransaction, session: SessionRow): Promise<number> {
    if (session.lbpRateSnapshot !== null) return session.lbpRateSnapshot;
    return (await readBillMoneySettings(tx, session.restaurantId)).lbpRate;
  }

  /**
   * Changes how the bill is split (ADR-070). The same split again changes nothing. After a payment
   * the split stays (`409 SPLIT_LOCKED`): people already paid the part they were asked for. Custom
   * amounts name people on the bill and come exactly to its total.
   */
  private async applySplit(
    tx: DbTransaction,
    session: SessionRow,
    body: StaffSetSplitModeBody,
    diner: { type: 'diner'; id: string } | null,
  ): Promise<SessionRow> {
    if (body.mode !== 'by_person') requireGroupOrdering(session);
    const next: SplitChoice = {
      splitMode: body.mode,
      splitIncludeEveryone: body.mode === 'equal' && body.includeEveryone === true,
      customSplit: body.customAmounts
        ? Object.fromEntries(
            body.customAmounts.map((entry) => [entry.participantId, entry.amountMinor]),
          )
        : null,
    };
    if (
      next.splitMode === session.splitMode &&
      next.splitIncludeEveryone === session.splitIncludeEveryone &&
      sameAmounts(next.customSplit, session.customSplit)
    ) {
      return session;
    }
    const { bill, hasPayments } = await readSessionBill(tx, session);
    if (hasPayments) throw new DomainError('SPLIT_LOCKED');
    if (next.customSplit) {
      this.requireOnBill(bill, Object.keys(next.customSplit));
      const given = Object.values(next.customSplit).reduce((sum, amount) => sum + amount, 0);
      const customLeftMinor = bill.totalMinor - given;
      if (customLeftMinor !== 0) {
        throw new DomainError('CUSTOM_SPLIT_TOTAL', {
          extensions: { customLeftMinor, totalMinor: bill.totalMinor },
        });
      }
    }
    if (diner) await this.limit.takeChange(diner.id);
    const bumped = await bumpTableSession(tx, session.id, next);
    await this.sessions.publish(tx, bumped, [{ kind: 'bill' }]);
    await this.audit.record(
      {
        action: 'session.split_mode',
        entityType: 'table_session',
        entityId: session.id,
        before: {
          splitMode: session.splitMode,
          includeEveryone: session.splitIncludeEveryone,
          customAmounts: session.customSplit,
        },
        after: {
          splitMode: next.splitMode,
          includeEveryone: next.splitIncludeEveryone,
          customAmounts: next.customSplit,
        },
      },
      { ...(diner ? { actor: diner } : {}), restaurantId: session.restaurantId },
    );
    return bumped;
  }

  /** One version bump, `bill.updated` and the audit entry of a note made or taken back. */
  private async noteChanged(
    { tx, session, me }: SessionScope,
    action: 'payment_note.create' | 'payment_note.withdraw',
    noteId: string,
    after: Record<string, unknown>,
  ): Promise<TableBill> {
    const bumped = await bumpTableSession(tx, session.id);
    await this.sessions.publish(tx, bumped, [{ kind: 'bill' }]);
    await this.audit.record(
      { action, entityType: 'payment_note', entityId: noteId, after },
      { actor: { type: 'diner', id: me.id }, restaurantId: session.restaurantId },
    );
    return this.view(tx, bumped, me.id);
  }

  /** This restaurant's live session; another's is not found, an ended one `410`. */
  async staffSession(
    tx: DbTransaction,
    restaurantId: string,
    sid: string,
    lock: 'share' | 'update',
  ): Promise<SessionRow> {
    const session = await findTableSession(
      tx,
      sid,
      lock === 'update' ? { forUpdate: true } : { forShare: true },
    );
    if (!session || session.restaurantId !== restaurantId) {
      throw new DomainError('NOT_FOUND', { detail: 'Table session not found' });
    }
    if (!isLiveSession(session)) throw new DomainError('SESSION_CLOSED');
    return session;
  }
}
