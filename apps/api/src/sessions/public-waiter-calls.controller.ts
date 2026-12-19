import { Body, Controller, Inject, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiGoneResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { type FastifyReply, type FastifyRequest } from 'fastify';

import {
  DomainError,
  type TableWaiterCallResult,
  WAITER_CALL_INTERVAL_SECONDS,
  type WaiterCallResult,
} from '@radd/shared';

import { Public } from '../authz/access.decorators';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { type DinerDeviceCookieSpec, readDinerDevice } from '../public/diner-device-cookie';
import { DINER_DEVICE_COOKIE_SPEC } from '../public/public-resolve.controller';
import { PublicTableParamsDto } from '../public/public.dto';
import { type ParticipantClaims, serializeParticipantCookie } from './participant-token';
import { CurrentParticipant, ParticipantTokenGuard } from './participant-token.guard';
import {
  SessionParamsDto,
  TableWaiterCallBodyDto,
  TableWaiterCallResultDto,
  WaiterCallBodyDto,
  WaiterCallResultDto,
} from './sessions.dto';
import { type CallOutcome, WaiterCallsService } from './waiter-calls.service';

const LIMITED = `\`RATE_LIMITED\`: one call of each kind every ${String(WAITER_CALL_INTERVAL_SECONDS)} s`;

/**
 * Waiter calls from a phone (API §3, P4-T11, ADR-065): the waiter, water, the bill or help with an
 * allergy. No `Idempotency-Key`: a caller's call of a kind still waiting for staff is answered
 * again (`200`) instead of ringing twice, so a retry is safe by nature. Answers are `no-store`.
 */
@ApiTags('public')
@Controller('public')
export class PublicWaiterCallsController {
  constructor(
    private readonly calls: WaiterCallsService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(DINER_DEVICE_COOKIE_SPEC) private readonly cookie: DinerDeviceCookieSpec,
  ) {}

  /**
   * A phone that has not joined calls staff (GROUP_ORDERING §4), in any ordering mode. It joins
   * silently as "Guest" where joining would let it straight in, and gets the participant token
   * (cookie and body); at a locked table, or after the table turned it away, the call is the
   * table's and `participant` and `token` are null. Needs the device cookie.
   */
  @Post('tables/:qrToken/waiter-calls')
  @Public()
  @ApiCreatedResponse({ type: TableWaiterCallResultDto })
  @ApiOkResponse({
    type: TableWaiterCallResultDto,
    description: 'This phone’s call of that kind still waits for staff',
  })
  @ApiUnauthorizedResponse({ description: '`DEVICE_REQUIRED`' })
  @ApiNotFoundResponse({ description: '`TABLE_NOT_FOUND`, or `NOT_FOUND` when not live' })
  @ApiGoneResponse({ description: '`TABLE_INACTIVE`' })
  @ApiTooManyRequestsResponse({ description: `${LIMITED} per phone` })
  async fromTable(
    @Param() params: PublicTableParamsDto,
    @Body() body: TableWaiterCallBodyDto,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<TableWaiterCallResult> {
    void reply.header('cache-control', 'no-store');
    const deviceId = readDinerDevice(request.headers.cookie, this.env.DEVICE_COOKIE_SECRET);
    if (!deviceId) throw new DomainError('DEVICE_REQUIRED');
    const result = this.answer(reply, await this.calls.fromTable(params.qrToken, deviceId, body));
    if (result.token) {
      void reply.header('set-cookie', serializeParticipantCookie(this.cookie, result.token));
    }
    return result;
  }

  /** A person at the table calls staff, in any ordering mode. */
  @Post('sessions/:sid/waiter-calls')
  @Public()
  @UseGuards(ParticipantTokenGuard)
  @ApiCreatedResponse({ type: WaiterCallResultDto })
  @ApiOkResponse({
    type: WaiterCallResultDto,
    description: 'This person’s call of that kind still waits for staff',
  })
  @ApiUnauthorizedResponse({ description: '`PARTICIPANT_TOKEN_REQUIRED`' })
  @ApiForbiddenResponse({ description: '`PARTICIPANT_NOT_ACTIVE`' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  @ApiTooManyRequestsResponse({ description: `${LIMITED} per person` })
  async fromSession(
    @Param() _params: SessionParamsDto,
    @Body() body: WaiterCallBodyDto,
    @CurrentParticipant() claims: ParticipantClaims,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<WaiterCallResult> {
    void reply.header('cache-control', 'no-store');
    return this.answer(reply, await this.calls.fromSession(claims, body));
  }

  private answer<T>(reply: FastifyReply, outcome: CallOutcome<T>): T {
    if (outcome.kind === 'limited') {
      void reply.header('retry-after', String(outcome.retryAfter));
      throw new DomainError('RATE_LIMITED', {
        detail: 'One call of each kind a minute',
        extensions: { retryAfter: outcome.retryAfter },
      });
    }
    void reply.status(outcome.status);
    return outcome.result;
  }
}
