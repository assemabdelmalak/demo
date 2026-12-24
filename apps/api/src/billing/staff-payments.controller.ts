import { Body, Controller, Delete, HttpCode, Param, Post, Res } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiGoneResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { type FastifyReply } from 'fastify';

import { type MemberActor, type TableBill } from '@radd/shared';

import { CurrentActor, RequirePermission } from '../authz/access.decorators';
import { StaffSessionParamsDto } from '../floor/floor.dto';
import { IDEMPOTENCY_HEADER, Idempotent } from '../idempotency/idempotent.decorator';
import {
  ApplyDiscountBodyDto,
  BillEntryParamsDto,
  RecordPaymentBodyDto,
  TableBillDto,
  VoidPaymentBodyDto,
} from './billing.dto';
import { PaymentsService } from './payments.service';

/**
 * Payments and discounts (API §3 "Bills and payments", P5-T03.a, ADR-072): floor staff record what
 * they were paid; voiding a payment and discounts are a manager's. Each needs an
 * `Idempotency-Key`, so a payment sent twice is recorded once, and answers the bill after it,
 * `no-store`.
 */
@ApiTags('billing')
@Controller('restaurants/:rid')
export class StaffPaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  /**
   * A payment for one person or several: cash in dollars, pounds or both with the change handed
   * back, card, Whish, OMT, a bank transfer or another way, with an optional tip.
   */
  @Post('sessions/:sid/payments')
  @HttpCode(200)
  @RequirePermission('payment.record')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: TableBillDto })
  @ApiNotFoundResponse()
  @ApiConflictResponse({
    description:
      '`PAYMENT_OVER_DUE` with `people` and what each still owes; `BILL_PERSON_INVALID` with `participantIds`',
  })
  @ApiUnprocessableEntityResponse({ description: '`CASH_MISMATCH` with `differenceMinor`' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  record(
    @CurrentActor() actor: MemberActor,
    @Param() params: StaffSessionParamsDto,
    @Body() body: RecordPaymentBodyDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<TableBill> {
    void reply.header('cache-control', 'no-store');
    return this.payments.record(actor, params.rid, params.sid, body);
  }

  /** A manager voids a payment, with a reason: what it paid is due again. */
  @Post('payments/:id/void')
  @HttpCode(200)
  @RequirePermission('payment.void')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: TableBillDto })
  @ApiNotFoundResponse()
  @ApiGoneResponse({ description: '`SESSION_CLOSED`: nothing is voided after the table closed' })
  voidPayment(
    @CurrentActor() actor: MemberActor,
    @Param() params: BillEntryParamsDto,
    @Body() body: VoidPaymentBodyDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<TableBill> {
    void reply.header('cache-control', 'no-store');
    return this.payments.voidPayment(actor, params.rid, params.id, body.reason);
  }

  /** A manager's discount on a dish, a person or the whole bill: a percentage or an amount. */
  @Post('sessions/:sid/discounts')
  @HttpCode(200)
  @RequirePermission('discount.apply')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: TableBillDto })
  @ApiNotFoundResponse()
  @ApiConflictResponse({ description: '`DISCOUNT_TARGET_INVALID`' })
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  applyDiscount(
    @CurrentActor() actor: MemberActor,
    @Param() params: StaffSessionParamsDto,
    @Body() body: ApplyDiscountBodyDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<TableBill> {
    void reply.header('cache-control', 'no-store');
    return this.payments.applyDiscount(actor, params.rid, params.sid, body);
  }

  /** A manager takes a discount off; taking it off again changes nothing. */
  @Delete('discounts/:id')
  @RequirePermission('discount.apply')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: TableBillDto })
  @ApiNotFoundResponse()
  @ApiGoneResponse({ description: '`SESSION_CLOSED`' })
  removeDiscount(
    @CurrentActor() actor: MemberActor,
    @Param() params: BillEntryParamsDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<TableBill> {
    void reply.header('cache-control', 'no-store');
    return this.payments.removeDiscount(actor, params.rid, params.id);
  }
}
