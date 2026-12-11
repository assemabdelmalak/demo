import { Injectable } from '@nestjs/common';

import {
  currentTenantScope,
  deleteMemberSessions,
  deleteTeamMember,
  findTeamMember,
  type TeamMember,
  updateTeamMember,
} from '@radd/db';
import {
  assertCan,
  DomainError,
  type MemberActor,
  type MemberChange,
  memberChangeSchema,
  type MemberRole,
  type UpdateMemberInput,
} from '@radd/shared';

import { AuditService } from '../audit/audit.service';
import { assertOrganizationWritable } from './organization.rules';
import { OrganizationsService } from './organizations.service';

const memberNotFound = () => new DomainError('NOT_FOUND', { detail: 'Member not found' });

/** Only these roles use a quick-switch PIN (ADR-026). */
const PIN_ROLES: ReadonlySet<MemberRole> = new Set(['staff', 'kitchen']);

function changeView(row: TeamMember): MemberChange {
  return memberChangeSchema.parse({
    role: row.role,
    displayName: row.displayName,
    hasPin: row.hasPin,
    pinDisabled: row.pinDisabled,
  });
}

/**
 * Role changes and removal (ADR-044) under the rules of ADR-025: owners manage managers, staff and
 * kitchen; managers manage staff and kitchen; an owner is never changed or removed this way, and
 * nobody changes their own role. `member` is a global table, so every write names the actor's
 * organisation and runs in the request transaction with its audit entry.
 */
@Injectable()
export class MembersService {
  constructor(
    private readonly organizations: OrganizationsService,
    private readonly audit: AuditService,
  ) {}

  async update(
    actor: MemberActor,
    memberId: string,
    input: UpdateMemberInput,
  ): Promise<MemberChange> {
    const target = await this.target(actor, memberId);
    // Checked even when nothing would change, so the answer says nothing about the target.
    assertCan(actor, 'team.member.update', { targetRole: target.role });
    const role = input.role ?? target.role;
    if (role !== target.role) {
      assertCan(actor, 'team.role.change', { targetRole: target.role, newRole: role });
    }
    const displayName = input.displayName === undefined ? target.displayName : input.displayName;
    const before = changeView(target);
    // A save that changes nothing writes and audits nothing.
    if (role === target.role && displayName === target.displayName) return before;

    const tx = this.tx();
    // A manager never uses a PIN, so a member moved off staff or kitchen loses theirs.
    const clearPin = !PIN_ROLES.has(role) && target.hasPin;
    const updated = await updateTeamMember(tx, actor.organizationId, target.id, {
      role,
      displayName,
      clearPin,
    });
    if (!updated) throw memberNotFound();
    // A PIN session's permissions were the old role's; it ends, the account session stays.
    const endedSessions =
      role === target.role
        ? 0
        : await deleteMemberSessions(tx, actor.organizationId, target.userId, { pinOnly: true });
    const after = changeView(updated);
    await this.audit.record({
      action: role === target.role ? 'member.update' : 'member.role.change',
      entityType: 'member',
      entityId: target.id,
      before,
      after: { ...after, endedSessions },
    });
    return after;
  }

  /** Removes the member and ends their sessions in this organisation, PIN sessions included. */
  async remove(actor: MemberActor, memberId: string): Promise<void> {
    const target = await this.target(actor, memberId);
    assertCan(actor, 'team.remove', { targetRole: target.role });
    const tx = this.tx();
    if (!(await deleteTeamMember(tx, actor.organizationId, target.id))) throw memberNotFound();
    const endedSessions = await deleteMemberSessions(tx, actor.organizationId, target.userId);
    await this.audit.record({
      action: 'member.remove',
      entityType: 'member',
      entityId: target.id,
      before: { ...changeView(target), userId: target.userId },
      after: { endedSessions },
    });
  }

  /** The member in the actor's organisation; never the actor themselves. */
  private async target(actor: MemberActor, memberId: string): Promise<TeamMember> {
    assertOrganizationWritable(await this.organizations.current(actor));
    const target = await findTeamMember(this.tx(), actor.organizationId, memberId);
    if (!target) throw memberNotFound();
    if (target.userId === actor.userId) {
      throw new DomainError('FORBIDDEN', { detail: 'You cannot change your own membership' });
    }
    return target;
  }

  private tx() {
    const scope = currentTenantScope();
    if (!scope) throw new Error('team changes need the request transaction');
    return scope.tx;
  }
}
