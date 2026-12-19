import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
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
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { type FastifyReply, type FastifyRequest } from 'fastify';

import {
  DomainError,
  ITEM_MUTATIONS_PER_MINUTE,
  type SessionItemRemovedResult,
  type SessionItemResult,
} from '@radd/shared';

import { Public } from '../authz/access.decorators';
import { IDEMPOTENCY_HEADER, Idempotent } from '../idempotency/idempotent.decorator';
import { ItemMutationLimit } from './item-limit';
import { type ParticipantClaims } from './participant-token';
import { CurrentParticipant, ParticipantTokenGuard } from './participant-token.guard';
import { SessionItemsService } from './session-items.service';
import {
  AddSessionItemBodyDto,
  MoveSessionItemBodyDto,
  SessionItemParamsDto,
  SessionItemRemovedResultDto,
  SessionItemResultDto,
  SessionParamsDto,
  SetItemSharesBodyDto,
  UpdateSessionItemBodyDto,
} from './sessions.dto';

const ACCESS_ERRORS = '`PARTICIPANT_NOT_ACTIVE`; `NOT_ITEM_OWNER` for someone else’s line';
const LINE_CONFLICTS =
  '`ITEM_UNAVAILABLE`, `SCHEDULE_CLOSED`, `ORDERING_DISABLED`, `SESSION_NOT_OPEN`, `ITEM_NOT_DRAFT`';
const LINE_RULES = '`QTY_RANGE`, `NOTE_TOO_LONG`, `OPTION_RULES` (with `issues`)';
const LIMIT = `\`RATE_LIMITED\`: ${String(ITEM_MUTATIONS_PER_MINUTE)} changes per person per minute`;

/**
 * A person's draft lines (API §3, P4-T05.a, ADR-062). Every route needs the participant token and
 * an `Idempotency-Key`, answers `no-store`, and returns the session's version after the change so
 * the phone confirms its optimistic change. Lines are checked and priced by the server from the
 * published menu; a phone's prices are never read.
 */
@ApiTags('public')
@Controller('public/sessions/:sid/items')
export class PublicSessionItemsController {
  constructor(
    private readonly items: SessionItemsService,
    private readonly limit: ItemMutationLimit,
  ) {}

  /** Add a line to this person's drafts. A retry with the same key returns the same line. */
  @Post()
  @Public()
  @UseGuards(ParticipantTokenGuard)
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiCreatedResponse({ type: SessionItemResultDto })
  @ApiUnauthorizedResponse({ description: '`PARTICIPANT_TOKEN_REQUIRED`' })
  @ApiForbiddenResponse({ description: '`PARTICIPANT_NOT_ACTIVE`' })
  @ApiConflictResponse({ description: LINE_CONFLICTS })
  @ApiUnprocessableEntityResponse({ description: LINE_RULES })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  @ApiTooManyRequestsResponse({ description: LIMIT })
  async add(
    @Param() _params: SessionParamsDto,
    @Body() body: AddSessionItemBodyDto,
    @CurrentParticipant() claims: ParticipantClaims,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionItemResult> {
    await this.prepare(claims, reply);
    const key = String(request.headers[IDEMPOTENCY_HEADER]).toLowerCase();
    return this.items.add(claims, body, key);
  }

  /** Change one of this person's drafts; send only what changes. */
  @Patch(':itemId')
  @Public()
  @UseGuards(ParticipantTokenGuard)
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: SessionItemResultDto })
  @ApiUnauthorizedResponse({ description: '`PARTICIPANT_TOKEN_REQUIRED`' })
  @ApiForbiddenResponse({ description: ACCESS_ERRORS })
  @ApiNotFoundResponse({ description: '`NOT_FOUND`: no such line, or it was removed' })
  @ApiConflictResponse({ description: LINE_CONFLICTS })
  @ApiUnprocessableEntityResponse({ description: LINE_RULES })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  @ApiTooManyRequestsResponse({ description: LIMIT })
  async update(
    @Param() params: SessionItemParamsDto,
    @Body() body: UpdateSessionItemBodyDto,
    @CurrentParticipant() claims: ParticipantClaims,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionItemResult> {
    await this.prepare(claims, reply);
    return this.items.update(claims, params.itemId, body);
  }

  /** Take one of this person's drafts off the order. */
  @Delete(':itemId')
  @Public()
  @UseGuards(ParticipantTokenGuard)
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: SessionItemRemovedResultDto })
  @ApiUnauthorizedResponse({ description: '`PARTICIPANT_TOKEN_REQUIRED`' })
  @ApiForbiddenResponse({ description: ACCESS_ERRORS })
  @ApiNotFoundResponse({ description: '`NOT_FOUND`: no such line, or it was removed' })
  @ApiConflictResponse({ description: '`SESSION_NOT_OPEN`, `ITEM_NOT_DRAFT`' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  @ApiTooManyRequestsResponse({ description: LIMIT })
  async remove(
    @Param() params: SessionItemParamsDto,
    @CurrentParticipant() claims: ParticipantClaims,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionItemRemovedResult> {
    await this.prepare(claims, reply);
    return this.items.remove(claims, params.itemId);
  }

  /** Hand one of this person's drafts to someone else at the table. */
  @Post(':itemId/move')
  @Public()
  @UseGuards(ParticipantTokenGuard)
  @Idempotent()
  @HttpCode(200)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: SessionItemResultDto })
  @ApiUnauthorizedResponse({ description: '`PARTICIPANT_TOKEN_REQUIRED`' })
  @ApiForbiddenResponse({ description: ACCESS_ERRORS })
  @ApiNotFoundResponse({ description: '`NOT_FOUND`: no such line, or it was removed' })
  @ApiConflictResponse({
    description: '`MOVE_TARGET_INVALID`, `SESSION_NOT_OPEN`, `ITEM_NOT_DRAFT`',
  })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  @ApiTooManyRequestsResponse({ description: LIMIT })
  async move(
    @Param() params: SessionItemParamsDto,
    @Body() body: MoveSessionItemBodyDto,
    @CurrentParticipant() claims: ParticipantClaims,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionItemResult> {
    await this.prepare(claims, reply);
    return this.items.move(claims, params.itemId, body.toParticipantId);
  }

  /**
   * Set who shares one of this person's drafts, and in what portions (GROUP_ORDERING §5.2); an
   * empty list stops sharing it. The owner must be among the sharers.
   */
  @Put(':itemId/shares')
  @Public()
  @UseGuards(ParticipantTokenGuard)
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: SessionItemResultDto })
  @ApiUnauthorizedResponse({ description: '`PARTICIPANT_TOKEN_REQUIRED`' })
  @ApiForbiddenResponse({ description: ACCESS_ERRORS })
  @ApiNotFoundResponse({ description: '`NOT_FOUND`: no such line, or it was removed' })
  @ApiConflictResponse({
    description:
      '`SHARE_TARGET_INVALID` (with `participantIds`), `SESSION_NOT_OPEN`, `ITEM_NOT_DRAFT`',
  })
  @ApiUnprocessableEntityResponse({ description: '`SHARE_OWNER_REQUIRED`' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  @ApiTooManyRequestsResponse({ description: LIMIT })
  async share(
    @Param() params: SessionItemParamsDto,
    @Body() body: SetItemSharesBodyDto,
    @CurrentParticipant() claims: ParticipantClaims,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SessionItemResult> {
    await this.prepare(claims, reply);
    return this.items.share(claims, params.itemId, body.shares);
  }

  /** `no-store`, then the person's limit on changes. */
  private async prepare(claims: ParticipantClaims, reply: FastifyReply): Promise<void> {
    void reply.header('cache-control', 'no-store');
    const decision = await this.limit.take(claims.pid);
    if (!decision.allowed) {
      void reply.header('retry-after', String(decision.retryAfter));
      throw new DomainError('RATE_LIMITED', {
        detail: 'Too many changes to the order from this person',
        extensions: { retryAfter: decision.retryAfter },
      });
    }
  }
}
