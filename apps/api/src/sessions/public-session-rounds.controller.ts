import { Body, Controller, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiGoneResponse,
  ApiHeader,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { type FastifyReply, type FastifyRequest } from 'fastify';

import { DomainError, ROUND_SEND_INTERVAL_SECONDS, type SendRoundResult } from '@radd/shared';

import { Public } from '../authz/access.decorators';
import { IDEMPOTENCY_HEADER, Idempotent } from '../idempotency/idempotent.decorator';
import { type ParticipantClaims } from './participant-token';
import { CurrentParticipant, ParticipantTokenGuard } from './participant-token.guard';
import { RoundsService } from './rounds.service';
import { SendRoundBodyDto, SendRoundResultDto, SessionParamsDto } from './sessions.dto';

/**
 * Sending a round (API §3, P4-T08.a, ADR-063): a person sends their own drafts, or the host sends
 * everyone's who is ready. Needs the participant token and an `Idempotency-Key`; answers
 * `no-store`.
 */
@ApiTags('public')
@Controller('public/sessions/:sid/rounds')
export class PublicSessionRoundsController {
  constructor(private readonly rounds: RoundsService) {}

  /** Send drafts to the restaurant. A retry with the same key returns the same round (E11). */
  @Post()
  @Public()
  @UseGuards(ParticipantTokenGuard)
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiCreatedResponse({ type: SendRoundResultDto })
  @ApiUnauthorizedResponse({ description: '`PARTICIPANT_TOKEN_REQUIRED`' })
  @ApiForbiddenResponse({
    description: '`PARTICIPANT_NOT_ACTIVE`; `HOST_ONLY` for `all_ready` from someone not the host',
  })
  @ApiConflictResponse({
    description:
      '`NOTHING_TO_SEND`; `PRICE_CHANGED` with `changes` (send again with `confirmPriceChanges`); `ITEM_UNAVAILABLE` or `SCHEDULE_CLOSED` with `itemIds`; `ORDERING_DISABLED`; `SESSION_NOT_OPEN`',
  })
  @ApiUnprocessableEntityResponse({
    description: 'A line that no longer fits the menu: `OPTION_RULES` with `itemIds`',
  })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  @ApiTooManyRequestsResponse({
    description: `\`RATE_LIMITED\`: one send per person every ${String(ROUND_SEND_INTERVAL_SECONDS)} s`,
  })
  async send(
    @Param() _params: SessionParamsDto,
    @Body() body: SendRoundBodyDto,
    @CurrentParticipant() claims: ParticipantClaims,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SendRoundResult> {
    void reply.header('cache-control', 'no-store');
    const key = String(request.headers[IDEMPOTENCY_HEADER]).toLowerCase();
    const outcome = await this.rounds.send(
      claims,
      { mode: body.mode, confirmPriceChanges: body.confirmPriceChanges },
      key,
    );
    if (outcome.kind === 'limited') {
      void reply.header('retry-after', String(outcome.retryAfter));
      throw new DomainError('RATE_LIMITED', {
        detail: 'One send per person every few seconds',
        extensions: { retryAfter: outcome.retryAfter },
      });
    }
    return outcome.result;
  }
}
