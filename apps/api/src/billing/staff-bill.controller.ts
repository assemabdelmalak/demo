import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiGoneResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { type FastifyReply } from 'fastify';

import { type MemberActor, type TableBill } from '@radd/shared';

import { CurrentActor, RequirePermission } from '../authz/access.decorators';
import { StaffSessionParamsDto, StaffSessionParticipantParamsDto } from '../floor/floor.dto';
import { IDEMPOTENCY_HEADER, Idempotent } from '../idempotency/idempotent.decorator';
import { ReceiptPdfQueryDto, StaffSetSplitModeBodyDto, TableBillDto } from './billing.dto';
import { BillingService } from './billing.service';
import { ReceiptsService } from './receipts.service';

/**
 * A table's bill for staff (API §3 "Bills and payments", P5-T02.a, ADR-070): every card and note
 * at any table, asking for the bill, reopening it for a late dessert, and any split. A shared
 * tablet's PIN session too, through the console's relay (ADR-026). Writes need an
 * `Idempotency-Key`; everything answers the bill and `no-store`.
 */
@ApiTags('billing')
@Controller('restaurants/:rid/sessions/:sid')
export class StaffBillController {
  constructor(
    private readonly billing: BillingService,
    private readonly receipts: ReceiptsService,
  ) {}

  /** Every person's card, the table's totals and who said they will pay for whom. */
  @Get('bill')
  @RequirePermission('session.read')
  @ApiOkResponse({ type: TableBillDto })
  @ApiNotFoundResponse()
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  read(
    @CurrentActor() actor: MemberActor,
    @Param() params: StaffSessionParamsDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<TableBill> {
    void reply.header('cache-control', 'no-store');
    return this.billing.staffRead(actor, params.rid, params.sid);
  }

  /** Staff ask for the bill for the whole table; asking again changes nothing. */
  @Post('bill-request')
  @HttpCode(200)
  @RequirePermission('bill.request')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: TableBillDto })
  @ApiNotFoundResponse()
  @ApiConflictResponse({ description: '`NOTHING_TO_BILL`; `ORDERING_DISABLED` (browse only)' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  request(
    @CurrentActor() actor: MemberActor,
    @Param() params: StaffSessionParamsDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<TableBill> {
    void reply.header('cache-control', 'no-store');
    return this.billing.staffRequest(actor, params.rid, params.sid);
  }

  /**
   * The table orders again after asking for the bill (GROUP_ORDERING §3.1): the LBP rate is
   * unlocked. An open table stays as it is.
   */
  @Post('reopen')
  @HttpCode(200)
  @RequirePermission('session.reopen.bill_requested')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: TableBillDto })
  @ApiNotFoundResponse()
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  reopen(
    @CurrentActor() actor: MemberActor,
    @Param() params: StaffSessionParamsDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<TableBill> {
    void reply.header('cache-control', 'no-store');
    return this.billing.reopen(actor, params.rid, params.sid);
  }

  /**
   * One person orders again after asking for their own bill, where each phone orders on its own
   * (ADR-070). The others stay as they are; someone who did not ask does too.
   */
  @Post('participants/:pid/reopen')
  @HttpCode(200)
  @RequirePermission('session.reopen.bill_requested')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: TableBillDto })
  @ApiNotFoundResponse()
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  reopenPerson(
    @CurrentActor() actor: MemberActor,
    @Param() params: StaffSessionParticipantParamsDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<TableBill> {
    void reply.header('cache-control', 'no-store');
    return this.billing.reopenPerson(actor, params.rid, params.sid, params.pid);
  }

  /** By person, equal, or custom amounts that come exactly to the bill. */
  @Put('split-mode')
  @RequirePermission('bill.split')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: TableBillDto })
  @ApiNotFoundResponse()
  @ApiConflictResponse({
    description:
      '`SPLIT_LOCKED`: a payment was recorded; `BILL_PERSON_INVALID` with `participantIds`; `GROUP_ORDERING_OFF`',
  })
  @ApiUnprocessableEntityResponse({
    description: '`CUSTOM_SPLIT_TOTAL` with `customLeftMinor` and `totalMinor`',
  })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  setSplit(
    @CurrentActor() actor: MemberActor,
    @Param() params: StaffSessionParamsDto,
    @Body() body: StaffSetSplitModeBodyDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<TableBill> {
    void reply.header('cache-control', 'no-store');
    return this.billing.staffSetSplit(actor, params.rid, params.sid, body);
  }

  /**
   * The whole bill to print, while the table is open and after it closed (ADR-073): every dish,
   * each person's part and the payments. `lang` is `en` or `ar`; without it, the restaurant's own.
   */
  @Get('receipt.pdf')
  @RequirePermission('session.read')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ description: 'A PDF file', schema: { type: 'string', format: 'binary' } })
  @ApiNotFoundResponse()
  async receiptPdf(
    @CurrentActor() actor: MemberActor,
    @Param() params: StaffSessionParamsDto,
    @Query() query: ReceiptPdfQueryDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Buffer> {
    const pdf = await this.receipts.pdf(actor, params.rid, params.sid, query.lang);
    void reply
      .header('content-type', 'application/pdf')
      .header('cache-control', 'no-store')
      .header('content-disposition', 'inline; filename="receipt.pdf"');
    return pdf;
  }
}
