import { Body, Controller, Delete, HttpCode, Param, Post, Req } from '@nestjs/common';
import { ApiCreatedResponse, ApiHeader, ApiNoContentResponse, ApiTags } from '@nestjs/swagger';
import { type FastifyRequest } from 'fastify';

import { type InvitationView, type MemberActor } from '@radd/shared';

import { LOCALE_HEADER } from '../auth/auth.utils';
import { CurrentActor, RequirePermission } from '../authz/access.decorators';
import { IDEMPOTENCY_HEADER, Idempotent } from '../idempotency/idempotent.decorator';
import { InvitationsService } from './invitations.service';
import { CreateInvitationDto, InvitationDto, InvitationParamsDto } from './organizations.dto';
import { authHeaders, requestLocale } from './request-context';

@ApiTags('organizations')
@Controller('invitations')
export class InvitationsController {
  constructor(private readonly service: InvitationsService) {}

  /**
   * Invites an address into the active organisation. Owners invite managers, staff and kitchen;
   * managers invite staff and kitchen. The email is sent in the `x-radd-locale` language.
   */
  @Post()
  // The least an invitation needs; the service checks the invited role (`team.invite.manager`).
  @RequirePermission('team.invite.staff')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiHeader({ name: LOCALE_HEADER, required: false, description: 'en or ar' })
  @ApiCreatedResponse({ type: InvitationDto })
  create(
    @CurrentActor() actor: MemberActor,
    @Req() request: FastifyRequest,
    @Body() body: CreateInvitationDto,
  ): Promise<InvitationView> {
    return this.service.create(actor, body, authHeaders(request), requestLocale(request));
  }

  /**
   * Withdraws a pending invitation, so its link stops working (ADR-044). The same rule as
   * inviting: only the owner withdraws a manager's invitation. `404` once it is no longer
   * pending (accepted, rejected or withdrawn), as for an unknown ID.
   */
  @Delete(':id')
  @RequirePermission('team.invite.staff')
  @HttpCode(204)
  @ApiNoContentResponse()
  async withdraw(
    @CurrentActor() actor: MemberActor,
    @Param() params: InvitationParamsDto,
  ): Promise<void> {
    await this.service.withdraw(actor, params.id);
  }
}
