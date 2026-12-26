import { Controller, Get, Param, Res } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { type FastifyReply } from 'fastify';

import { type Receipt } from '@radd/shared';

import { Public } from '../authz/access.decorators';
import { ReceiptDto, ReceiptParamsDto } from './billing.dto';
import { ReceiptsService } from './receipts.service';

/**
 * A person's receipt by its link (API §3, P5-T04.a, ADR-073). The token is the whole key: whoever
 * holds the link sees that one person's part, for 30 days after the table closed. Request logs
 * hide it.
 */
@ApiTags('public')
@Controller('public/receipts')
export class PublicReceiptsController {
  constructor(private readonly receipts: ReceiptsService) {}

  @Get(':token')
  @Public()
  @ApiOkResponse({ type: ReceiptDto })
  @ApiNotFoundResponse({ description: 'No such receipt, or its 30 days are over' })
  read(
    @Param() params: ReceiptParamsDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Receipt> {
    void reply.header('cache-control', 'no-store');
    return this.receipts.read(params.token);
  }
}
