import { Inject, Injectable } from '@nestjs/common';

import { cancelInvitation, currentTenantScope, findPendingInvitation } from '@radd/db';
import {
  assertCan,
  type CreateInvitationInput,
  DomainError,
  INVITABLE_ROLES,
  type InvitableRole,
  type InvitationView,
  invitationSchema,
  inviteActionFor,
  type MemberActor,
  type UiLocale,
} from '@radd/shared';

import { AuditService } from '../audit/audit.service';
import { toDomainError } from '../auth/auth-errors';
import { type Auth } from '../auth/auth.config';
import { AUTH } from '../auth/auth.module';
import { runWithRequestLocale } from '../auth/request-locale';
import { assertOrganizationWritable } from './organization.rules';
import { OrganizationsService } from './organizations.service';

/**
 * Invitations into the current organisation. Better Auth stores the invitation, cancels an
 * earlier pending one for the same address and calls `sendInvitationEmail`, which puts the email
 * on the `notify.email` queue in the inviter's language. Accepting, rejecting and reading stay
 * Better Auth's own endpoints.
 */
@Injectable()
export class InvitationsService {
  constructor(
    private readonly organizations: OrganizationsService,
    @Inject(AUTH) private readonly auth: Auth,
    private readonly audit: AuditService,
  ) {}

  async create(
    actor: MemberActor,
    input: CreateInvitationInput,
    headers: Headers,
    locale: UiLocale,
  ): Promise<InvitationView> {
    // Managers invite staff and kitchen; only the owner invites managers (ADR-025). Better Auth's
    // own check would let a manager invite a manager, which is why its endpoint is disabled.
    assertCan(actor, inviteActionFor(input.role));
    const organization = await this.organizations.current(actor);
    assertOrganizationWritable(organization);

    let invitation: Awaited<ReturnType<Auth['api']['createInvitation']>>;
    try {
      invitation = await runWithRequestLocale(locale, () =>
        this.auth.api.createInvitation({
          headers,
          // The role is always passed: Better Auth's default (`member`) is not one of ours.
          body: { email: input.email, role: input.role, organizationId: organization.id },
        }),
      );
    } catch (error) {
      throw toDomainError(error);
    }
    const view = invitationSchema.parse({
      id: invitation.id,
      organizationId: invitation.organizationId,
      email: invitation.email,
      role: invitation.role,
      status: invitation.status,
      expiresAt: new Date(invitation.expiresAt).toISOString(),
      createdAt: new Date(invitation.createdAt).toISOString(),
    });
    // The address is not stored in the entry: the invitation row holds it.
    await this.audit.record({
      action: 'invitation.create',
      entityType: 'invitation',
      entityId: view.id,
      after: { role: view.role, expiresAt: view.expiresAt },
    });
    return view;
  }

  /** Withdraws a pending invitation of the current organisation (Better Auth's cancel is disabled). */
  async withdraw(actor: MemberActor, invitationId: string): Promise<void> {
    const scope = currentTenantScope();
    if (!scope) throw new Error('withdrawing an invitation needs the request transaction');
    const organization = await this.organizations.current(actor);
    const pending = await findPendingInvitation(scope.tx, organization.id, invitationId);
    if (!pending) throw noPendingInvitation();
    assertCan(actor, inviteActionFor(invitableRole(pending.role)));
    assertOrganizationWritable(organization);
    if (!(await cancelInvitation(scope.tx, organization.id, pending.id))) {
      throw noPendingInvitation();
    }
    await this.audit.record({
      action: 'invitation.cancel',
      entityType: 'invitation',
      entityId: pending.id,
      before: { status: 'pending', role: pending.role },
      after: { status: 'canceled' },
    });
  }
}

/** Unknown, another organisation's, or already accepted, rejected or withdrawn: all alike. */
const noPendingInvitation = () =>
  new DomainError('NOT_FOUND', { detail: 'No pending invitation with this ID' });

/** An invitation's role as one we issue; anything else is treated as the strictest (manager). */
function invitableRole(role: string | null): InvitableRole {
  return (INVITABLE_ROLES as readonly string[]).includes(role ?? '')
    ? (role as InvitableRole)
    : 'manager';
}
