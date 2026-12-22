import { Injectable } from '@nestjs/common';

import {
  bumpTableSession,
  currentTenantScope,
  findRestaurantCall,
  findTableSession,
  isLiveSession,
  setWaiterCallStatus,
  toSessionView,
  toWaiterCallView,
} from '@radd/db';
import {
  assertCan,
  DomainError,
  type MemberActor,
  nextCallStatus,
  type StaffWaiterCallResult,
} from '@radd/shared';

import { AuditService } from '../audit/audit.service';
import { SessionsService } from '../sessions/sessions.service';

const callNotFound = () => new DomainError('NOT_FOUND', { detail: 'Call not found' });

/**
 * Staff's side of waiter calls (P4-T11, ADR-065): "On my way" (the phone shows "On the way")
 * and "Done". Runs in the request's tenant transaction for the restaurant's organisation; the
 * session's row is locked first, as for every change at a table, the version bumped once,
 * `waiter_call.updated` sent to the caller's table and staff, and the change audited.
 */
@Injectable()
export class StaffWaiterCallsService {
  constructor(
    private readonly sessions: SessionsService,
    private readonly audit: AuditService,
  ) {}

  acknowledge(
    actor: MemberActor,
    restaurantId: string,
    callId: string,
  ): Promise<StaffWaiterCallResult> {
    return this.move(actor, restaurantId, callId, 'ack');
  }

  resolve(
    actor: MemberActor,
    restaurantId: string,
    callId: string,
  ): Promise<StaffWaiterCallResult> {
    return this.move(actor, restaurantId, callId, 'resolve');
  }

  private async move(
    actor: MemberActor,
    restaurantId: string,
    callId: string,
    action: 'ack' | 'resolve',
  ): Promise<StaffWaiterCallResult> {
    assertCan(actor, 'waiter_call.handle');
    const scope = currentTenantScope();
    if (!scope) throw new Error('waiter calls need the request transaction');
    const { tx } = scope;
    const found = await findRestaurantCall(tx, restaurantId, callId);
    if (!found) throw callNotFound();
    const session = await findTableSession(tx, found.sessionId, { forUpdate: true });
    if (!session) throw new Error('a waiter call without its session');
    if (!isLiveSession(session)) throw new DomainError('SESSION_CLOSED');
    // Read again under the session's lock: another tablet may have answered it a moment ago.
    const call = await findRestaurantCall(tx, restaurantId, callId);
    if (!call) throw callNotFound();
    const next = nextCallStatus(call.status, action);
    if (next === false) throw new DomainError('CALL_CLOSED');
    if (next === null) {
      return { session: toSessionView(session), call: toWaiterCallView(call) };
    }
    const changed = await setWaiterCallStatus(
      tx,
      call.id,
      next === 'acknowledged'
        ? { status: 'acknowledged', byUserId: actor.userId }
        : { status: 'resolved' },
    );
    const bumped = await bumpTableSession(tx, session.id);
    const view = toWaiterCallView(changed);
    await this.sessions.publish(tx, bumped, [{ kind: 'call', call: view }]);
    await this.audit.record(
      {
        action: action === 'ack' ? 'waiter_call.acknowledge' : 'waiter_call.resolve',
        entityType: 'waiter_call',
        entityId: call.id,
        before: { status: call.status },
        after: { status: changed.status, type: changed.type },
      },
      { restaurantId },
    );
    return { session: toSessionView(bumped), call: view };
  }
}
