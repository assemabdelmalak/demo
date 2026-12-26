import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger';
import { type FastifyReply } from 'fastify';

import { type DailyReport, type MemberActor } from '@radd/shared';

import { CurrentActor, RequirePermission } from '../authz/access.decorators';
import { RestaurantParamsDto } from '../restaurants/restaurants.dto';
import { DailyReportDto, DailyReportQueryDto } from './billing.dto';
import { ReportsService } from './reports.service';

/**
 * What a restaurant took in a day (API §3 "Bills and payments", P5-T05.a, ADR-074), for owners and
 * managers. Never cached: today's figures change with every table that closes.
 */
@ApiTags('billing')
@Controller('restaurants/:rid/reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  /**
   * A business day's totals. `date` is `YYYY-MM-DD`, from 05:00 that day to 05:00 the next on the
   * restaurant's clock; without it, the day it is now.
   */
  @Get('daily')
  @RequirePermission('reports.read')
  @ApiOkResponse({ type: DailyReportDto })
  @ApiNotFoundResponse()
  daily(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Query() query: DailyReportQueryDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<DailyReport> {
    void reply.header('cache-control', 'no-store');
    return this.reports.daily(actor, params.rid, query.date);
  }

  /** The same day as a file: one row for each payment, then the totals. It names no diner. */
  @Get('daily.csv')
  @RequirePermission('reports.read')
  @ApiProduces('text/csv')
  @ApiOkResponse({ description: 'A CSV file', schema: { type: 'string' } })
  @ApiNotFoundResponse()
  async dailyCsv(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Query() query: DailyReportQueryDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    const { csv, date } = await this.reports.dailyCsv(actor, params.rid, query.date);
    void reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('cache-control', 'no-store')
      .header('content-disposition', `attachment; filename="daily-report-${date}.csv"`);
    return csv;
  }
}
