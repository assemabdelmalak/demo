import { Body, Controller, Get, HttpCode, Param, Patch, Post, Res } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiGoneResponse,
  ApiHeader,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { type FastifyReply } from 'fastify';

import {
  type DecideRoundResult,
  type LiveFloor,
  type MemberActor,
  type PendingLineResult,
  type SessionItemRemovedResult,
  type StaffWaiterCallResult,
} from '@radd/shared';

import { CurrentActor, RequirePermission } from '../authz/access.decorators';
import { IDEMPOTENCY_HEADER, Idempotent } from '../idempotency/idempotent.decorator';
import { RestaurantParamsDto } from '../restaurants/restaurants.dto';
import {
  DecideRoundBodyDto,
  DecideRoundResultDto,
  FloorItemParamsDto,
  LiveFloorDto,
  PendingLineRemovedResultDto,
  PendingLineResultDto,
  RoundParamsDto,
  StaffWaiterCallResultDto,
  UpdatePendingLineBodyDto,
  WaiterCallParamsDto,
} from './floor.dto';
import { FloorService } from './floor.service';
import { StaffWaiterCallsService } from './waiter-calls.service';

/**
 * The staff's live floor (API §3 "Staff and floor", P4-T09.a, ADR-064): the floor's read, and
 * deciding a round and its pending lines (ADR-063). Floor staff, managers and owners; a shared
 * tablet's PIN session too, through the console's relay (ADR-026). Writes need an
 * `Idempotency-Key`; everything answers `no-store`. Deviation (ADR-064): the routes keep
 * `/restaurants/{rid}` in front, like the tables', so the guard checks the restaurant the same way.
 */
@ApiTags('floor')
@Controller('restaurants/:rid')
export class FloorController {
  constructor(
    private readonly floor: FloorService,
    private readonly calls: StaffWaiterCallsService,
  ) {}

  /** Every active table with its live session, and every round waiting for staff, oldest first. */
  @Get('live')
  @RequirePermission('session.read')
  @ApiOkResponse({ type: LiveFloorDto })
  live(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<LiveFloor> {
    void reply.header('cache-control', 'no-store');
    return this.floor.live(actor, params.rid);
  }

  /**
   * Accept the round, accept some lines (each refused one with a reason the diner sees) or turn
   * it all down: one decision for every pending line.
   */
  @Post('rounds/:id/decide')
  @HttpCode(200)
  @RequirePermission('round.decide')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: DecideRoundResultDto })
  @ApiConflictResponse({
    description:
      '`ROUND_ALREADY_DECIDED`; `ROUND_OUT_OF_DATE` with the pending `itemIds` when the decision does not name exactly the pending lines',
  })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  decide(
    @CurrentActor() actor: MemberActor,
    @Param() params: RoundParamsDto,
    @Body() body: DecideRoundBodyDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<DecideRoundResult> {
    void reply.header('cache-control', 'no-store');
    return this.floor.decide(actor, params.rid, params.id, body);
  }

  /** A pending line's quantity, before its round is decided. */
  @Patch('session-items/:id')
  @RequirePermission('round.decide')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: PendingLineResultDto })
  @ApiConflictResponse({ description: '`ITEM_NOT_PENDING`' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  updateLine(
    @CurrentActor() actor: MemberActor,
    @Param() params: FloorItemParamsDto,
    @Body() body: UpdatePendingLineBodyDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<PendingLineResult> {
    void reply.header('cache-control', 'no-store');
    return this.floor.updateLine(actor, params.rid, params.id, body);
  }

  /** Takes a pending line off its round; the round's last line is turned down instead. */
  @Post('session-items/:id/remove')
  @HttpCode(200)
  @RequirePermission('round.decide')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: PendingLineRemovedResultDto })
  @ApiConflictResponse({ description: '`ITEM_NOT_PENDING`; `ROUND_LAST_LINE`' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  removeLine(
    @CurrentActor() actor: MemberActor,
    @Param() params: FloorItemParamsDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionItemRemovedResult> {
    void reply.header('cache-control', 'no-store');
    return this.floor.removeLine(actor, params.rid, params.id);
  }

  /** "On my way" for a waiter call (P4-T11, ADR-065): the phone shows "On the way". */
  @Post('waiter-calls/:id/ack')
  @HttpCode(200)
  @RequirePermission('waiter_call.handle')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: StaffWaiterCallResultDto })
  @ApiConflictResponse({ description: '`CALL_CLOSED`: already done' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  acknowledgeCall(
    @CurrentActor() actor: MemberActor,
    @Param() params: WaiterCallParamsDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<StaffWaiterCallResult> {
    void reply.header('cache-control', 'no-store');
    return this.calls.acknowledge(actor, params.rid, params.id);
  }

  /** A waiter call is done: it leaves the floor and the phone. */
  @Post('waiter-calls/:id/resolve')
  @HttpCode(200)
  @RequirePermission('waiter_call.handle')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: StaffWaiterCallResultDto })
  @ApiConflictResponse({ description: '`CALL_CLOSED`: cancelled' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  resolveCall(
    @CurrentActor() actor: MemberActor,
    @Param() params: WaiterCallParamsDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<StaffWaiterCallResult> {
    void reply.header('cache-control', 'no-store');
    return this.calls.resolve(actor, params.rid, params.id);
  }
}
