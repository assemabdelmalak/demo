import { Body, Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiGoneResponse,
  ApiHeader,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { type FastifyReply } from 'fastify';

import {
  type BumpRoundResult,
  type KitchenBoard,
  type KitchenLineResult,
  type MemberActor,
} from '@radd/shared';

import { CurrentActor, RequirePermission } from '../authz/access.decorators';
import { IDEMPOTENCY_HEADER, Idempotent } from '../idempotency/idempotent.decorator';
import { RestaurantParamsDto } from '../restaurants/restaurants.dto';
import {
  BumpRoundBodyDto,
  BumpRoundResultDto,
  KitchenBoardDto,
  KitchenItemParamsDto,
  KitchenLineResultDto,
  KitchenQueryDto,
  KitchenRoundParamsDto,
  KitchenStatusBodyDto,
} from './kitchen.dto';
import { KitchenService } from './kitchen.service';

/**
 * The kitchen display (API §3 "Kitchen", P4-T10, ADR-064): kitchen members, floor staff,
 * managers and owners; a shared tablet's PIN session too, through the console's relay (ADR-026).
 * Writes need an `Idempotency-Key`; everything answers `no-store`. Like the floor's, the routes
 * keep `/restaurants/{rid}` in front, so the guard checks the restaurant the same way.
 */
@ApiTags('kitchen')
@Controller('restaurants/:rid')
export class KitchenController {
  constructor(private readonly kitchen: KitchenService) {}

  /** Every dish accepted, preparing or ready at a live table, by order, oldest accepted first. */
  @Get('kitchen')
  @RequirePermission('kitchen.read')
  @ApiOkResponse({ type: KitchenBoardDto })
  board(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Query() query: KitchenQueryDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<KitchenBoard> {
    void reply.header('cache-control', 'no-store');
    return this.kitchen.board(actor, params.rid, query.stationId);
  }

  /** A tap on the display: the dish moves to preparing or ready (or back one step). */
  @Post('session-items/:id/kitchen-status')
  @HttpCode(200)
  @RequirePermission('kitchen.bump')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: KitchenLineResultDto })
  @ApiConflictResponse({
    description:
      '`ITEM_STATUS_CHANGED` with the `currentStatus` the dish has now; `ITEM_NOT_IN_KITCHEN` for a dish not accepted, preparing or ready',
  })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  setStatus(
    @CurrentActor() actor: MemberActor,
    @Param() params: KitchenItemParamsDto,
    @Body() body: KitchenStatusBodyDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<KitchenLineResult> {
    void reply.header('cache-control', 'no-store');
    return this.kitchen.setStatus(actor, params.rid, params.id, body);
  }

  /** "Bump order": the order's dishes still to make are ready (one station's, when named). */
  @Post('rounds/:id/bump')
  @HttpCode(200)
  @RequirePermission('kitchen.bump')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: BumpRoundResultDto })
  @ApiConflictResponse({ description: '`NOTHING_TO_BUMP`' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  bump(
    @CurrentActor() actor: MemberActor,
    @Param() params: KitchenRoundParamsDto,
    @Body() body: BumpRoundBodyDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<BumpRoundResult> {
    void reply.header('cache-control', 'no-store');
    return this.kitchen.bumpRound(actor, params.rid, params.id, body);
  }

  /** Staff took a ready dish to the table: it is served and leaves the kitchen display. */
  @Post('session-items/:id/served')
  @HttpCode(200)
  @RequirePermission('kitchen.bump')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: KitchenLineResultDto })
  @ApiConflictResponse({
    description: '`ITEM_NOT_READY` with the `currentStatus` the dish has now',
  })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  serve(
    @CurrentActor() actor: MemberActor,
    @Param() params: KitchenItemParamsDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<KitchenLineResult> {
    void reply.header('cache-control', 'no-store');
    return this.kitchen.serve(actor, params.rid, params.id);
  }
}
