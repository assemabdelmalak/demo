import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiGoneResponse,
  ApiHeader,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { type FastifyReply } from 'fastify';

import {
  BILL_CHANGES_PER_MINUTE,
  BILL_READS_PER_MINUTE,
  BILL_REQUESTS_PER_MINUTE,
  DomainError,
  type MyReceipt,
  type TableBill,
} from '@radd/shared';

import { Public } from '../authz/access.decorators';
import { IDEMPOTENCY_HEADER, Idempotent } from '../idempotency/idempotent.decorator';
import { type ParticipantClaims } from '../sessions/participant-token';
import { CurrentParticipant, ParticipantTokenGuard } from '../sessions/participant-token.guard';
import { SessionParamsDto } from '../sessions/sessions.dto';
import { BillLimit } from './bill-limit';
import { MyReceiptDto, PaymentNoteBodyDto, SetSplitModeBodyDto, TableBillDto } from './billing.dto';
import { BillingService } from './billing.service';
import { ReceiptsService } from './receipts.service';

const TOKEN = '`PARTICIPANT_TOKEN_REQUIRED`';
const NOT_ACTIVE = '`PARTICIPANT_NOT_ACTIVE`';
const CLOSED = '`SESSION_CLOSED`';
const CHANGES = `\`RATE_LIMITED\`: ${String(BILL_CHANGES_PER_MINUTE)} changes per person per minute, the split and the note together`;

function tooMany(reply: FastifyReply, retryAfter: number, detail: string): DomainError {
  void reply.header('retry-after', String(retryAfter));
  return new DomainError('RATE_LIMITED', { detail, extensions: { retryAfter } });
}

/**
 * The bill on a phone at the table (API §3, P5-T02.a, ADR-070, ADR-071): asking for it, reading
 * it, the host's split and "I'll pay for…". Every change answers the bill after it. Needs the
 * participant token; answers `no-store`. Where each phone orders on its own (ADR-067) a phone
 * reads only its own part.
 */
@ApiTags('public')
@Controller('public/sessions/:sid')
@UseGuards(ParticipantTokenGuard)
export class PublicBillController {
  constructor(
    private readonly billing: BillingService,
    private readonly limit: BillLimit,
    private readonly receipts: ReceiptsService,
  ) {}

  /** The bill as it is now, worked out by the server. */
  @Get('bill')
  @Public()
  @ApiOkResponse({ type: TableBillDto })
  @ApiUnauthorizedResponse({ description: TOKEN })
  @ApiForbiddenResponse({ description: NOT_ACTIVE })
  @ApiGoneResponse({ description: CLOSED })
  @ApiTooManyRequestsResponse({
    description: `\`RATE_LIMITED\`: ${String(BILL_READS_PER_MINUTE)} reads per person per minute`,
  })
  async read(
    @Param() _params: SessionParamsDto,
    @CurrentParticipant() claims: ParticipantClaims,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<TableBill> {
    void reply.header('cache-control', 'no-store');
    const decision = await this.limit.take('read', claims.pid);
    if (!decision.allowed) {
      throw tooMany(reply, decision.retryAfter, 'Too many bill reads from this person');
    }
    return this.billing.read(claims);
  }

  /**
   * The link to this person's receipt: once their part is paid, or the table closed; null before,
   * and for someone with nothing on the bill. Also answers after the close (ADR-073).
   */
  @Get('receipt')
  @Public()
  @ApiOkResponse({ type: MyReceiptDto })
  @ApiUnauthorizedResponse({ description: TOKEN })
  @ApiForbiddenResponse({ description: NOT_ACTIVE })
  @ApiTooManyRequestsResponse({
    description: `\`RATE_LIMITED\`: counted with the bill's ${String(BILL_READS_PER_MINUTE)} reads per person per minute`,
  })
  async receipt(
    @Param() _params: SessionParamsDto,
    @CurrentParticipant() claims: ParticipantClaims,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<MyReceipt> {
    void reply.header('cache-control', 'no-store');
    const decision = await this.limit.take('read', claims.pid);
    if (!decision.allowed) {
      throw tooMany(reply, decision.retryAfter, 'Too many bill reads from this person');
    }
    return this.receipts.mine(claims);
  }

  /**
   * Anyone at the table asks for the bill: nobody can add or send from a phone after it, the LBP
   * rate is locked and staff are told. Where each phone orders on its own only the asker's stops.
   * Asking again changes nothing; staff can reopen the table, or that person's order.
   */
  @Post('bill-request')
  @Public()
  @Idempotent()
  @HttpCode(200)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: TableBillDto })
  @ApiUnauthorizedResponse({ description: TOKEN })
  @ApiForbiddenResponse({ description: NOT_ACTIVE })
  @ApiConflictResponse({
    description: '`NOTHING_TO_BILL`: nothing was sent yet; `ORDERING_DISABLED` (browse only)',
  })
  @ApiGoneResponse({ description: CLOSED })
  @ApiTooManyRequestsResponse({
    description: `\`RATE_LIMITED\`: ${String(BILL_REQUESTS_PER_MINUTE)} requests per person per minute`,
  })
  async request(
    @Param() _params: SessionParamsDto,
    @CurrentParticipant() claims: ParticipantClaims,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<TableBill> {
    void reply.header('cache-control', 'no-store');
    const outcome = await this.billing.request(claims);
    if (outcome.kind === 'limited') {
      throw tooMany(reply, outcome.retryAfter, 'This person asked for the bill a moment ago');
    }
    return outcome.bill;
  }

  /** The host splits the bill by person or equally; custom amounts are staff's to set. */
  @Put('split-mode')
  @Public()
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: TableBillDto })
  @ApiUnauthorizedResponse({ description: TOKEN })
  @ApiForbiddenResponse({ description: `\`HOST_ONLY\`, ${NOT_ACTIVE}` })
  @ApiConflictResponse({
    description: '`SPLIT_LOCKED`: a payment was recorded; `GROUP_ORDERING_OFF`',
  })
  @ApiGoneResponse({ description: CLOSED })
  @ApiTooManyRequestsResponse({ description: CHANGES })
  async setSplit(
    @Param() _params: SessionParamsDto,
    @Body() body: SetSplitModeBodyDto,
    @CurrentParticipant() claims: ParticipantClaims,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<TableBill> {
    void reply.header('cache-control', 'no-store');
    return this.billing.setSplit(claims, body);
  }

  /**
   * "I'll pay for…": a note for staff, never a payment. It takes the place of this person's note
   * before.
   */
  @Post('payment-notes')
  @Public()
  @Idempotent()
  @HttpCode(200)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: TableBillDto })
  @ApiUnauthorizedResponse({ description: TOKEN })
  @ApiForbiddenResponse({ description: NOT_ACTIVE })
  @ApiConflictResponse({
    description: '`BILL_PERSON_INVALID` with `participantIds`; `GROUP_ORDERING_OFF`',
  })
  @ApiGoneResponse({ description: CLOSED })
  @ApiTooManyRequestsResponse({ description: CHANGES })
  async addNote(
    @Param() _params: SessionParamsDto,
    @Body() body: PaymentNoteBodyDto,
    @CurrentParticipant() claims: ParticipantClaims,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<TableBill> {
    void reply.header('cache-control', 'no-store');
    return this.billing.addNote(claims, body);
  }

  /** Takes this person's note back; with none standing nothing changes. */
  @Delete('payment-notes/mine')
  @Public()
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: TableBillDto })
  @ApiUnauthorizedResponse({ description: TOKEN })
  @ApiForbiddenResponse({ description: NOT_ACTIVE })
  @ApiGoneResponse({ description: CLOSED })
  async withdrawNote(
    @Param() _params: SessionParamsDto,
    @CurrentParticipant() claims: ParticipantClaims,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<TableBill> {
    void reply.header('cache-control', 'no-store');
    return this.billing.withdrawNote(claims);
  }
}
