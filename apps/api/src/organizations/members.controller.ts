import { Body, Controller, Delete, HttpCode, Param, Patch } from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';

import { type MemberActor, type MemberChange } from '@radd/shared';

import { CurrentActor, RequirePermission } from '../authz/access.decorators';
import { MemberParamsDto } from '../staff/staff.dto';
import { MembersService } from './members.service';
import { MemberChangeDto, UpdateMemberDto } from './organizations.dto';

/** Members of the active organisation (ADR-044, API §4 "Team"). PINs: `MemberPinController`. */
@ApiTags('organizations')
@Controller('members')
export class MembersController {
  constructor(private readonly members: MembersService) {}

  /**
   * Changes a member's role, their name on staff screens, or both. The least either needs is
   * `team.member.update`; the service checks the target's role and, for a role change,
   * `team.role.change` with the new role.
   */
  @Patch(':id')
  @RequirePermission('team.member.update')
  @ApiOkResponse({ type: MemberChangeDto })
  update(
    @CurrentActor() actor: MemberActor,
    @Param() params: MemberParamsDto,
    @Body() body: UpdateMemberDto,
  ): Promise<MemberChange> {
    return this.members.update(actor, params.id, body);
  }

  /** Removes a member and ends their sessions in this organisation, PIN sessions included. */
  @Delete(':id')
  @RequirePermission('team.remove')
  @HttpCode(204)
  @ApiNoContentResponse()
  async remove(
    @CurrentActor() actor: MemberActor,
    @Param() params: MemberParamsDto,
  ): Promise<void> {
    await this.members.remove(actor, params.id);
  }
}
