import { Injectable } from '@nestjs/common';

import {
  bumpTableSession,
  currentTenantScope,
  type DbTransaction,
  type DiscountRow,
  findDiscount,
  findPayment,
  insertDiscount,
  insertPayment,
  type PaymentRow,
  readSessionBill,
  removeDiscount,
  type SessionRow,
  toStaffPayment,
  voidPayment,
} from '@radd/db';
import {
  type ApplyDiscountBody,
  assertCan,
  type Bill,
  type CashAmount,
  cashDifference,
  DomainError,
  type MemberActor,
  type RecordPaymentBody,
  storedPaymentMethod,
  type TableBill,
} from '@radd/shared';

import { AuditService } from '../audit/audit.service';
import { type PendingEvent, SessionsService } from '../sessions/sessions.service';
import { BillingService, scopeTx } from './billing.service';

const paymentNotFound = () => new DomainError('NOT_FOUND', { detail: 'Payment not found' });
const discountNotFound = () => new DomainError('NOT_FOUND', { detail: 'Discount not found' });

const cashAmounts = (cash: RecordPaymentBody['tendered']): CashAmount[] =>
  (cash ?? []).map(({ currency, amount }) => ({ currency, minor: amount }));

function organizationId(): string {
  const scope = currentTenantScope();
  if (!scope) throw new Error('a payment needs the request transaction');
  return scope.organizationId;
}

/**
 * Payments and discounts on a table's bill (P5-T03.a, ADR-072; GROUP_ORDERING §8): staff record
 * what they were paid, a manager voids a payment, gives a discount or takes one off.
 *
 * Every change locks the session's row before it reads what is due, so two tablets at one table
 * wait for each other and the second sees the first's payment. It bumps the version once, sends
 * `bill.updated` with the new totals, is audited, and answers the bill after it. A closed table
 * takes none of them (`410 SESSION_CLOSED`, E10). A payment's reference goes nowhere but its row.
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly billing: BillingService,
    private readonly sessions: SessionsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * `POST …/sessions/{sid}/payments`: a payment for one person or several, before or after the
   * bill was asked for. Nobody is paid for beyond what they still owe (`409 PAYMENT_OVER_DUE`),
   * and cash less its change comes to the payment and its tip (`422 CASH_MISMATCH`), so anything
   * more is a tip or change and never a silent credit.
   */
  async record(
    actor: MemberActor,
    restaurantId: string,
    sid: string,
    body: RecordPaymentBody,
  ): Promise<TableBill> {
    assertCan(actor, 'payment.record');
    const tx = scopeTx();
    const session = await this.billing.staffSession(tx, restaurantId, sid, 'update');
    const { bill, money } = await readSessionBill(tx, session);
    const payerParticipantId = body.payerParticipantId ?? null;
    this.billing.requireOnBill(bill, [
      ...body.allocations.map((part) => part.participantId),
      ...(payerParticipantId === null ? [] : [payerParticipantId]),
    ]);
    const allocations = this.partsOf(bill, body.allocations);
    const amountMinor = allocations.reduce((sum, part) => sum + part.amountMinor, 0);
    const tipMinor = body.tipMinor ?? 0;

    if (body.method === 'cash') {
      const differenceMinor = cashDifference({
        currency: money.currency,
        dueMinor: amountMinor + tipMinor,
        tendered: cashAmounts(body.tendered),
        changeGiven: cashAmounts(body.changeGiven),
        rate: money.lbpRate,
        rounding: { step: money.lbpRoundingStep, mode: money.lbpRoundingMode },
      });
      if (differenceMinor !== 0) {
        throw new DomainError('CASH_MISMATCH', { extensions: { differenceMinor } });
      }
    }

    const isCash = body.method === 'cash';
    const payment = await insertPayment(tx, {
      organizationId: organizationId(),
      restaurantId,
      sessionId: session.id,
      method: storedPaymentMethod(body.method, body.tendered ?? []),
      amountMinor,
      allocations,
      tipMinor,
      tendered: isCash ? (body.tendered ?? []) : null,
      changeGiven: isCash ? (body.changeGiven ?? []) : null,
      lbpRateUsed: money.lbpRate,
      payerParticipantId,
      externalReference: body.externalReference ?? null,
      recordedByUserId: actor.userId,
    });
    return this.paymentChanged(session, 'recorded', payment, {
      action: 'payment.record',
      after: {
        sessionId: session.id,
        method: payment.method,
        amountMinor,
        allocations: body.allocations,
        tipMinor,
        tendered: payment.tendered,
        changeGiven: payment.changeGiven,
        lbpRateUsed: payment.lbpRateUsed,
        payerParticipantId,
        // That there is one, never what it is (SECURITY §2).
        hasReference: payment.externalReference !== null,
      },
    });
  }

  /**
   * `POST …/payments/{id}/void`: a manager takes a payment back, with a reason. It stays on the
   * record and pays for nobody: what it paid is due again. Voiding it again changes nothing.
   */
  async voidPayment(
    actor: MemberActor,
    restaurantId: string,
    paymentId: string,
    reason: string,
  ): Promise<TableBill> {
    assertCan(actor, 'payment.void');
    const tx = scopeTx();
    const payment = await findPayment(tx, restaurantId, paymentId);
    if (!payment) throw paymentNotFound();
    const session = await this.billing.staffSession(tx, restaurantId, payment.sessionId, 'update');
    // Read before the lock: only the update says whether another manager was first.
    const voided = await voidPayment(tx, payment.id, reason, actor.userId);
    if (!voided) return this.billing.view(tx, session, null);
    return this.paymentChanged(session, 'voided', voided, {
      action: 'payment.void',
      before: {
        sessionId: session.id,
        method: payment.method,
        amountMinor: payment.amountMinor,
        tipMinor: payment.tipMinor,
        recordedAt: payment.recordedAt.toISOString(),
      },
      after: { reason },
    });
  }

  /**
   * `POST …/sessions/{sid}/discounts`: a manager's discount on a dish, a person or the whole bill,
   * with a reason. It never takes off more than there is (ADR-069). After a payment it may leave
   * money to give back, which the bill says (`overpaidMinor`).
   */
  async applyDiscount(
    actor: MemberActor,
    restaurantId: string,
    sid: string,
    body: ApplyDiscountBody,
  ): Promise<TableBill> {
    assertCan(actor, 'discount.apply');
    const tx = scopeTx();
    const session = await this.billing.staffSession(tx, restaurantId, sid, 'update');
    const targetId = body.targetId ?? null;
    const { bill } = await readSessionBill(tx, session);
    const onBill =
      body.scope === 'item'
        ? bill.lines.some((line) => line.itemId === targetId)
        : body.scope === 'participant'
          ? bill.people.some((card) => card.participantId === targetId)
          : true;
    if (!onBill) throw new DomainError('DISCOUNT_TARGET_INVALID');
    const discount = await insertDiscount(tx, {
      organizationId: organizationId(),
      restaurantId,
      sessionId: session.id,
      scope: body.scope,
      targetId,
      type: body.type,
      value: body.value,
      reason: body.reason,
      appliedByUserId: actor.userId,
    });
    return this.discountChanged(session, discount, 'discount.apply');
  }

  /** `DELETE …/discounts/{id}`: a manager takes a discount off. Taking it off again changes nothing. */
  async removeDiscount(
    actor: MemberActor,
    restaurantId: string,
    discountId: string,
  ): Promise<TableBill> {
    assertCan(actor, 'discount.apply');
    const tx = scopeTx();
    const discount = await findDiscount(tx, restaurantId, discountId);
    if (!discount) throw discountNotFound();
    const session = await this.billing.staffSession(tx, restaurantId, discount.sessionId, 'update');
    const removed = await removeDiscount(tx, discount.id);
    if (!removed) return this.billing.view(tx, session, null);
    return this.discountChanged(session, removed, 'discount.remove');
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────────────────────

  /**
   * Each person's part of the payment with what they are asked for now, which says later whether
   * more came on the bill since (E9). `409 PAYMENT_OVER_DUE` names everyone it is too much for.
   */
  private partsOf(bill: Bill, parts: RecordPaymentBody['allocations']): PaymentRow['allocations'] {
    const cards = new Map(bill.people.map((card) => [card.participantId, card]));
    const due = (participantId: string) => cards.get(participantId)?.dueMinor ?? 0;
    const over = parts.filter((part) => part.amountMinor > due(part.participantId));
    if (over.length > 0) {
      throw new DomainError('PAYMENT_OVER_DUE', {
        extensions: {
          people: over.map(({ participantId }) => ({
            participantId,
            dueMinor: due(participantId),
          })),
        },
      });
    }
    return parts.map((part) => ({
      ...part,
      partMinor: cards.get(part.participantId)?.totalMinor ?? part.amountMinor,
    }));
  }

  /**
   * The session's one version bump. Where each phone orders on its own, whoever asked for their bill
   * and is now all paid no longer waits for it, which the floor hears (ADR-070).
   */
  private async bump(
    tx: DbTransaction,
    session: SessionRow,
  ): Promise<{ bumped: SessionRow; events: PendingEvent[] }> {
    const changes = await this.billing.waitingChanges(tx, session);
    const bumped = await bumpTableSession(tx, session.id, changes);
    return { bumped, events: 'billRequestedAt' in changes ? [{ kind: 'staff_session' }] : [] };
  }

  private async paymentChanged(
    session: SessionRow,
    type: 'recorded' | 'voided',
    payment: PaymentRow,
    entry: {
      action: 'payment.record' | 'payment.void';
      before?: Record<string, unknown>;
      after: Record<string, unknown>;
    },
  ): Promise<TableBill> {
    const tx = scopeTx();
    const { bumped, events } = await this.bump(tx, session);
    await this.sessions.publish(tx, bumped, [
      { kind: 'payment', type, payment: toStaffPayment(payment) },
      ...events,
    ]);
    await this.audit.record(
      { ...entry, entityType: 'payment', entityId: payment.id },
      { restaurantId: session.restaurantId },
    );
    return this.billing.view(tx, bumped, null);
  }

  private async discountChanged(
    session: SessionRow,
    discount: DiscountRow,
    action: 'discount.apply' | 'discount.remove',
  ): Promise<TableBill> {
    const tx = scopeTx();
    const { bumped, events } = await this.bump(tx, session);
    await this.sessions.publish(tx, bumped, [{ kind: 'bill' }, ...events]);
    const { scope, targetId, type, value, reason } = discount;
    const state = { sessionId: session.id, scope, targetId, type, value, reason };
    await this.audit.record(
      {
        action,
        entityType: 'discount',
        entityId: discount.id,
        ...(action === 'discount.apply' ? { after: state } : { before: state }),
      },
      { restaurantId: session.restaurantId },
    );
    return this.billing.view(tx, bumped, null);
  }
}
