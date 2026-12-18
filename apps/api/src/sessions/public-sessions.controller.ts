import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiGoneResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { type FastifyReply, type FastifyRequest } from 'fastify';

import {
  DomainError,
  type JoinTableResult,
  type MyParticipant,
  type SessionParticipantResult,
  type SessionState,
  type SessionView,
} from '@radd/shared';

import { Public } from '../authz/access.decorators';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { IDEMPOTENCY_HEADER, Idempotent } from '../idempotency/idempotent.decorator';
import { type DinerDeviceCookieSpec, readDinerDevice } from '../public/diner-device-cookie';
import { DINER_DEVICE_COOKIE_SPEC } from '../public/public-resolve.controller';
import { PublicTableParamsDto } from '../public/public.dto';
import { JoinLimit } from './join-limit';
import { type ParticipantClaims, serializeParticipantCookie } from './participant-token';
import { CurrentParticipant, ParticipantTokenGuard } from './participant-token.guard';
import {
  JoinTableBodyDto,
  JoinTableResultDto,
  MyParticipantDto,
  SessionParamsDto,
  SessionParticipantParamsDto,
  SessionParticipantResultDto,
  SessionStateDto,
  SessionViewDto,
  UpdateMyParticipantBodyDto,
} from './sessions.dto';
import { SessionsService } from './sessions.service';

const DECIDE_ERRORS = '`HOST_ONLY`, `PARTICIPANT_NOT_ACTIVE`';

/**
 * Joining a table and the host's controls (API §3, P4-T02.a, ADR-059). Every answer is
 * `no-store`: it is one phone's own state. Session routes need the participant token (`rm_pt`)
 * and the same phone's device cookie (`rm_dev`).
 */
@ApiTags('public')
@Controller('public')
export class PublicSessionsController {
  constructor(
    private readonly sessions: SessionsService,
    private readonly joins: JoinLimit,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(DINER_DEVICE_COOKIE_SPEC) private readonly cookie: DinerDeviceCookieSpec,
  ) {}

  /**
   * Join the table behind a printed code: `201` a new person, `200` this phone's person again,
   * `202` waiting for the host's yes on a locked table (turned away after 120 s with no answer).
   * Needs the device cookie (`401 DEVICE_REQUIRED`: call `POST /public/devices` first). Sets the
   * `rm_pt` cookie and returns the same token for the live channel. Idempotent by nature (the
   * same phone gets the same person), so it takes no `Idempotency-Key`. Five joins per device per
   * minute.
   */
  @Post('tables/:qrToken/join')
  @Public()
  @ApiOkResponse({ type: JoinTableResultDto, description: 'This phone was already at the table' })
  @ApiCreatedResponse({ type: JoinTableResultDto })
  @ApiAcceptedResponse({ type: JoinTableResultDto, description: 'Waiting for the host' })
  @ApiUnauthorizedResponse({ description: '`DEVICE_REQUIRED`' })
  @ApiNotFoundResponse({ description: '`TABLE_NOT_FOUND`, or `NOT_FOUND` when not live' })
  @ApiGoneResponse({ description: '`TABLE_INACTIVE`' })
  @ApiConflictResponse({ description: '`ORDERING_DISABLED` (browse only), `SESSION_FULL`' })
  @ApiTooManyRequestsResponse({ description: '`RATE_LIMITED`: 5 joins per device per minute' })
  async join(
    @Param() params: PublicTableParamsDto,
    @Body() body: JoinTableBodyDto,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<JoinTableResult> {
    void reply.header('cache-control', 'no-store');
    const deviceId = readDinerDevice(request.headers.cookie, this.env.DEVICE_COOKIE_SECRET);
    if (!deviceId) throw new DomainError('DEVICE_REQUIRED');
    const decision = await this.joins.take(deviceId);
    if (!decision.allowed) {
      void reply.header('retry-after', String(decision.retryAfter));
      throw new DomainError('RATE_LIMITED', {
        detail: 'Too many joins from this device',
        extensions: { retryAfter: decision.retryAfter },
      });
    }
    const { status, result } = await this.sessions.join(params.qrToken, deviceId, body);
    void reply.status(status);
    void reply.header('set-cookie', serializeParticipantCookie(this.cookie, result.token));
    return result;
  }

  /** Where this phone stands at the table, whatever its status (waiting, in, turned away). */
  @Get('sessions/:sid/participants/me')
  @Public()
  @UseGuards(ParticipantTokenGuard)
  @ApiOkResponse({ type: MyParticipantDto })
  @ApiUnauthorizedResponse({ description: '`PARTICIPANT_TOKEN_REQUIRED`' })
  @ApiForbiddenResponse({ description: '`PARTICIPANT_NOT_ACTIVE`: not a person of this session' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  async me(
    @Param() _params: SessionParamsDto,
    @CurrentParticipant() claims: ParticipantClaims,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<MyParticipant> {
    void reply.header('cache-control', 'no-store');
    return this.sessions.me(claims);
  }

  /**
   * Everything the phone shows of its table, read at one version (API §6, ADR-061): the session,
   * its people (with who is online), the order's lines, rounds and calls. The phone reads it when
   * it opens the table, on every reconnection and when it sees a gap in the events' versions.
   * Only for a person at the table (`403 PARTICIPANT_NOT_ACTIVE` while waiting or once removed).
   */
  @Get('sessions/:sid/state')
  @Public()
  @UseGuards(ParticipantTokenGuard)
  @ApiOkResponse({ type: SessionStateDto })
  @ApiUnauthorizedResponse({ description: '`PARTICIPANT_TOKEN_REQUIRED`' })
  @ApiForbiddenResponse({
    description: '`PARTICIPANT_NOT_ACTIVE`: not (or no longer) at the table',
  })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  async state(
    @Param() _params: SessionParamsDto,
    @CurrentParticipant() claims: ParticipantClaims,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionState> {
    void reply.header('cache-control', 'no-store');
    return this.sessions.state(claims);
  }

  /** Change this person's name, emoji, ready flag or language; the table sees it at once. */
  @Patch('sessions/:sid/participants/me')
  @Public()
  @UseGuards(ParticipantTokenGuard)
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: MyParticipantDto })
  @ApiUnauthorizedResponse({ description: '`PARTICIPANT_TOKEN_REQUIRED`' })
  @ApiForbiddenResponse({ description: '`PARTICIPANT_NOT_ACTIVE`' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  async updateMe(
    @Param() _params: SessionParamsDto,
    @Body() body: UpdateMyParticipantBodyDto,
    @CurrentParticipant() claims: ParticipantClaims,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<MyParticipant> {
    void reply.header('cache-control', 'no-store');
    return this.sessions.updateMe(claims, body);
  }

  /** The host lets a waiting person in (`409 NOT_PENDING` if they are no longer waiting). */
  @Post('sessions/:sid/participants/:pid/approve')
  @Public()
  @UseGuards(ParticipantTokenGuard)
  @Idempotent()
  @HttpCode(200)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: SessionParticipantResultDto })
  @ApiForbiddenResponse({ description: DECIDE_ERRORS })
  @ApiConflictResponse({ description: '`NOT_PENDING`' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  async approve(
    @Param() params: SessionParticipantParamsDto,
    @CurrentParticipant() claims: ParticipantClaims,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionParticipantResult> {
    void reply.header('cache-control', 'no-store');
    return this.sessions.approve(claims, params.pid);
  }

  /** The host turns a waiting person away (`409 NOT_PENDING` if they are no longer waiting). */
  @Post('sessions/:sid/participants/:pid/deny')
  @Public()
  @UseGuards(ParticipantTokenGuard)
  @Idempotent()
  @HttpCode(200)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: SessionParticipantResultDto })
  @ApiForbiddenResponse({ description: DECIDE_ERRORS })
  @ApiConflictResponse({ description: '`NOT_PENDING`' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  async deny(
    @Param() params: SessionParticipantParamsDto,
    @CurrentParticipant() claims: ParticipantClaims,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionParticipantResult> {
    void reply.header('cache-control', 'no-store');
    return this.sessions.deny(claims, params.pid);
  }

  /** The host makes newcomers wait for a yes. */
  @Post('sessions/:sid/lock')
  @Public()
  @UseGuards(ParticipantTokenGuard)
  @Idempotent()
  @HttpCode(200)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: SessionViewDto })
  @ApiForbiddenResponse({ description: DECIDE_ERRORS })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  async lock(
    @Param() _params: SessionParamsDto,
    @CurrentParticipant() claims: ParticipantClaims,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionView> {
    void reply.header('cache-control', 'no-store');
    return this.sessions.setLocked(claims, true);
  }

  /** The host lets newcomers in again without asking. */
  @Post('sessions/:sid/unlock')
  @Public()
  @UseGuards(ParticipantTokenGuard)
  @Idempotent()
  @HttpCode(200)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: SessionViewDto })
  @ApiForbiddenResponse({ description: DECIDE_ERRORS })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  async unlock(
    @Param() _params: SessionParamsDto,
    @CurrentParticipant() claims: ParticipantClaims,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionView> {
    void reply.header('cache-control', 'no-store');
    return this.sessions.setLocked(claims, false);
  }
}
