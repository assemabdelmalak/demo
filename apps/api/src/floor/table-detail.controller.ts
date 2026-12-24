import { Body, Controller, Get, HttpCode, Param, Post, Put, Req, Res } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiGoneResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { type FastifyReply, type FastifyRequest } from 'fastify';

import {
  type CloseSessionResult,
  type MemberActor,
  type SessionItemResult,
  type SessionParticipantResult,
  type StaffAddItemResult,
  type StaffMenu,
  type StaffTableDetail,
  type TransferSessionResult,
} from '@radd/shared';

import { CurrentActor, RequirePermission } from '../authz/access.decorators';
import { IDEMPOTENCY_HEADER, Idempotent } from '../idempotency/idempotent.decorator';
import { RestaurantParamsDto } from '../restaurants/restaurants.dto';
import {
  MoveSessionItemBodyDto,
  SessionItemResultDto,
  SessionParticipantResultDto,
  SetItemSharesBodyDto,
} from '../sessions/sessions.dto';
import {
  CloseSessionBodyDto,
  CloseSessionResultDto,
  FloorItemParamsDto,
  StaffAddGuestBodyDto,
  StaffAddItemBodyDto,
  StaffAddItemResultDto,
  StaffMenuDto,
  StaffSessionParamsDto,
  StaffSessionParticipantParamsDto,
  StaffTableDetailDto,
  TransferSessionBodyDto,
  TransferSessionResultDto,
  VoidItemBodyDto,
} from './floor.dto';
import { TableDetailService } from './table-detail.service';

const LINE_RULES =
  '`OPTION_RULES` (with `issues`), `QTY_RANGE`, `NOTE_TOO_LONG`: the line breaks the dish’s rules';
const ADD_CONFLICTS =
  '`ITEM_UNAVAILABLE`, `SCHEDULE_CLOSED`, `ORDERING_DISABLED`, `SESSION_NOT_OPEN`; `MOVE_TARGET_INVALID` when the person is not at the table';

/**
 * A table's detail for staff (API §3 "Staff and floor", P4-T09.b, ADR-064; GROUP_ORDERING §6):
 * the table read, a dish or a guest added by staff, a line moved, shared or voided, and the table
 * moved to a free one. Floor staff, managers and owners; a shared tablet's PIN session too, through
 * the console's relay (ADR-026). Writes need an `Idempotency-Key`; everything answers `no-store`.
 */
@ApiTags('floor')
@Controller('restaurants/:rid')
export class TableDetailController {
  constructor(private readonly tables: TableDetailService) {}

  /** Everyone at the table with their lines and rounds, and the free tables it can move to. */
  @Get('sessions/:sid')
  @RequirePermission('session.read')
  @ApiOkResponse({ type: StaffTableDetailDto })
  @ApiNotFoundResponse()
  detail(
    @CurrentActor() actor: MemberActor,
    @Param() params: StaffSessionParamsDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<StaffTableDetail> {
    void reply.header('cache-control', 'no-store');
    return this.tables.detail(actor, params.rid, params.sid);
  }

  /** The published menu and what is switched off now: what staff can add for someone. */
  @Get('live/menu')
  @RequirePermission('session.read')
  @ApiOkResponse({ type: StaffMenuDto })
  menu(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<StaffMenu> {
    void reply.header('cache-control', 'no-store');
    return this.tables.menu(actor, params.rid);
  }

  /** A person without a phone ("added by staff", GROUP_ORDERING E16). */
  @Post('sessions/:sid/guests')
  @RequirePermission('session.guest.create')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiCreatedResponse({ type: SessionParticipantResultDto })
  @ApiConflictResponse({ description: '`SESSION_FULL`' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  addGuest(
    @CurrentActor() actor: MemberActor,
    @Param() params: StaffSessionParamsDto,
    @Body() body: StaffAddGuestBodyDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionParticipantResult> {
    void reply.header('cache-control', 'no-store');
    return this.tables.addGuest(actor, params.rid, params.sid, body);
  }

  /**
   * A dish for someone at the table, checked like a diner's and accepted at once in its own round
   * (it goes to the kitchen). A retry with the same key returns the same line.
   */
  @Post('sessions/:sid/items')
  @RequirePermission('session.item.manage')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiCreatedResponse({ type: StaffAddItemResultDto })
  @ApiConflictResponse({ description: ADD_CONFLICTS })
  @ApiUnprocessableEntityResponse({ description: LINE_RULES })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  addItem(
    @CurrentActor() actor: MemberActor,
    @Param() params: StaffSessionParamsDto,
    @Body() body: StaffAddItemBodyDto,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<StaffAddItemResult> {
    void reply.header('cache-control', 'no-store');
    const key = String(request.headers[IDEMPOTENCY_HEADER]).toLowerCase();
    return this.tables.addItem(actor, params.rid, params.sid, body, key);
  }

  /** The whole party moves to a free table (GROUP_ORDERING E14). */
  @Post('sessions/:sid/transfer')
  @HttpCode(200)
  @RequirePermission('session.transfer')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: TransferSessionResultDto })
  @ApiConflictResponse({ description: '`TABLE_NOT_FREE`' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  transfer(
    @CurrentActor() actor: MemberActor,
    @Param() params: StaffSessionParamsDto,
    @Body() body: TransferSessionBodyDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<TransferSessionResult> {
    void reply.header('cache-control', 'no-store');
    return this.tables.transfer(actor, params.rid, params.sid, body.tableId);
  }

  /**
   * Lets in someone waiting at a locked table (GROUP_ORDERING §3.4, ADR-059), as the host can.
   * `409 NOT_PENDING` when they are no longer waiting.
   */
  @Post('sessions/:sid/participants/:pid/approve')
  @HttpCode(200)
  @RequirePermission('session.lock')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: SessionParticipantResultDto })
  @ApiNotFoundResponse({ description: '`NOT_FOUND`: nobody by that ID at the table' })
  @ApiConflictResponse({ description: '`NOT_PENDING`: no longer waiting' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  letIn(
    @CurrentActor() actor: MemberActor,
    @Param() params: StaffSessionParticipantParamsDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionParticipantResult> {
    void reply.header('cache-control', 'no-store');
    return this.tables.letIn(actor, params.rid, params.sid, params.pid);
  }

  /**
   * Takes someone off the table, or turns away someone waiting (GROUP_ORDERING §3.4): their sent
   * dishes first go to someone else (`409 PARTICIPANT_HAS_ITEMS`).
   */
  @Post('sessions/:sid/participants/:pid/remove')
  @HttpCode(200)
  @RequirePermission('session.participant.remove')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: SessionParticipantResultDto })
  @ApiNotFoundResponse({ description: '`NOT_FOUND`: nobody by that ID at the table now' })
  @ApiConflictResponse({ description: '`PARTICIPANT_HAS_ITEMS`' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  removePerson(
    @CurrentActor() actor: MemberActor,
    @Param() params: StaffSessionParticipantParamsDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionParticipantResult> {
    void reply.header('cache-control', 'no-store');
    return this.tables.removePerson(actor, params.rid, params.sid, params.pid);
  }

  /**
   * Closes the table once everybody's part is paid (GROUP_ORDERING §8, ADR-073): the bill is kept,
   * every phone shows the thank-you screen with its own receipt, and the next scan opens a new
   * session. `{ force: true, reason }` closes it with money still to pay (managers and owners);
   * `{ overpaidReturned: true }` says that money paid above somebody's part was given back. An
   * order still waiting for staff is decided first; calls not yet done are cancelled.
   */
  @Post('sessions/:sid/close')
  @HttpCode(200)
  @RequirePermission('session.close')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: CloseSessionResultDto })
  @ApiForbiddenResponse({ description: '`force` needs `session.force_close`' })
  @ApiConflictResponse({
    description:
      '`BALANCE_DUE` with `dueMinor`, `currency` and `people`; `MONEY_TO_RETURN` with `overpaidMinor`, `currency` and `people`; `ROUNDS_PENDING`',
  })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  close(
    @CurrentActor() actor: MemberActor,
    @Param() params: StaffSessionParamsDto,
    @Body() body: CloseSessionBodyDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<CloseSessionResult> {
    void reply.header('cache-control', 'no-store');
    return this.tables.close(actor, params.rid, params.sid, body);
  }

  /** Gives a line to someone else at the table, sent or not. */
  @Post('session-items/:id/move')
  @HttpCode(200)
  @RequirePermission('session.item.manage')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: SessionItemResultDto })
  @ApiConflictResponse({ description: '`ITEM_NOT_LIVE`; `MOVE_TARGET_INVALID`' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  moveItem(
    @CurrentActor() actor: MemberActor,
    @Param() params: FloorItemParamsDto,
    @Body() body: MoveSessionItemBodyDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionItemResult> {
    void reply.header('cache-control', 'no-store');
    return this.tables.moveItem(actor, params.rid, params.id, body.toParticipantId);
  }

  /** Who shares a line and in what portions; an empty list stops sharing it. */
  @Put('session-items/:id/shares')
  @RequirePermission('session.item.manage')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: SessionItemResultDto })
  @ApiConflictResponse({
    description: '`ITEM_NOT_LIVE`; `SHARE_TARGET_INVALID`; `GROUP_ORDERING_OFF`',
  })
  @ApiUnprocessableEntityResponse({ description: '`SHARE_OWNER_REQUIRED`' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  shareItem(
    @CurrentActor() actor: MemberActor,
    @Param() params: FloorItemParamsDto,
    @Body() body: SetItemSharesBodyDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionItemResult> {
    void reply.header('cache-control', 'no-store');
    return this.tables.shareItem(actor, params.rid, params.id, body.shares);
  }

  /**
   * Takes a line the restaurant took on off the bill, with a reason: a waiter before the kitchen
   * starts it, a manager at any time.
   */
  @Post('session-items/:id/void')
  @HttpCode(200)
  @RequirePermission('item.void.before_preparing')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: SessionItemResultDto })
  @ApiForbiddenResponse({ description: '`VOID_NEEDS_MANAGER`' })
  @ApiConflictResponse({ description: '`ITEM_NOT_VOIDABLE`' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  voidItem(
    @CurrentActor() actor: MemberActor,
    @Param() params: FloorItemParamsDto,
    @Body() body: VoidItemBodyDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionItemResult> {
    void reply.header('cache-control', 'no-store');
    return this.tables.voidItem(actor, params.rid, params.id, body);
  }
}
