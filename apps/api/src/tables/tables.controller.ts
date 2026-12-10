import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { type FastifyReply } from 'fastify';

import {
  type DiningAreaView,
  type DiningFloor,
  type DiningTableView,
  type MemberActor,
} from '@radd/shared';

import { CurrentActor, RequirePermission } from '../authz/access.decorators';
import { IDEMPOTENCY_HEADER, Idempotent } from '../idempotency/idempotent.decorator';
import { RestaurantChildParamsDto } from '../menu/menu.dto';
import { RestaurantParamsDto } from '../restaurants/restaurants.dto';
import {
  CreateDiningTableDto,
  DiningAreaDto,
  DiningAreaInputDto,
  DiningFloorDto,
  DiningTableDto,
  QrPdfQueryDto,
  UpdateDiningTableDto,
} from './tables.dto';
import { TablesService } from './tables.service';

/** A file name made only of safe characters, so a label can never break the header. */
export function qrFileName(label: string, extension: string): string {
  const safe = label
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `table-${safe === '' ? 'qr' : safe}.${extension}`;
}

/**
 * Tables, areas and QR codes (API §4 "Tables", P2-T10, ADR-043). Every route needs
 * `tables.manage` (owner and manager); writes need an `Idempotency-Key`. Deviation (ADR-043):
 * the table routes keep `/restaurants/{rid}` in front, like the menu's, instead of
 * `/tables/{id}/…`, so the authorisation guard checks the restaurant the same way everywhere.
 */
@ApiTags('tables')
@Controller('restaurants/:rid')
export class TablesController {
  constructor(private readonly tables: TablesService) {}

  /** The areas in order and every table in floor order (by area, then position and label). */
  @Get('tables')
  @RequirePermission('tables.manage')
  @ApiOkResponse({ type: DiningFloorDto })
  floor(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
  ): Promise<DiningFloor> {
    return this.tables.floor(actor, params.rid);
  }

  /** A new area at the end of the list. */
  @Post('areas')
  @RequirePermission('tables.manage')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiCreatedResponse({ type: DiningAreaDto })
  createArea(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Body() body: DiningAreaInputDto,
  ): Promise<DiningAreaView> {
    return this.tables.createArea(actor, params.rid, body);
  }

  @Patch('areas/:id')
  @RequirePermission('tables.manage')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: DiningAreaDto })
  renameArea(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
    @Body() body: DiningAreaInputDto,
  ): Promise<DiningAreaView> {
    return this.tables.renameArea(actor, params.rid, params.id, body);
  }

  /** Deletes the area; its tables stay, without an area. */
  @Delete('areas/:id')
  @RequirePermission('tables.manage')
  @Idempotent()
  @HttpCode(204)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiNoContentResponse()
  async deleteArea(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
  ): Promise<void> {
    await this.tables.deleteArea(actor, params.rid, params.id);
  }

  /** A new table at the end of the floor, with a fresh QR token. `409 TABLE_LABEL_TAKEN`. */
  @Post('tables')
  @RequirePermission('tables.manage')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiCreatedResponse({ type: DiningTableDto })
  createTable(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Body() body: CreateDiningTableDto,
  ): Promise<DiningTableView> {
    return this.tables.createTable(actor, params.rid, body);
  }

  /**
   * Label, seats, area or active. `409 TABLE_LABEL_TAKEN`; deactivating a table with an open
   * session, `409 TABLE_HAS_LIVE_SESSION`.
   */
  @Patch('tables/:id')
  @RequirePermission('tables.manage')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: DiningTableDto })
  updateTable(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
    @Body() body: UpdateDiningTableDto,
  ): Promise<DiningTableView> {
    return this.tables.updateTable(actor, params.rid, params.id, body);
  }

  /** `409 TABLE_HAS_LIVE_SESSION` while a session is open or waiting for its bill. */
  @Delete('tables/:id')
  @RequirePermission('tables.manage')
  @Idempotent()
  @HttpCode(204)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiNoContentResponse()
  async deleteTable(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
  ): Promise<void> {
    await this.tables.deleteTable(actor, params.rid, params.id);
  }

  /** A fresh token: codes already printed for this table stop working at once. */
  @Post('tables/:id/regenerate-qr')
  @RequirePermission('tables.manage')
  @Idempotent()
  @HttpCode(200)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: DiningTableDto })
  regenerateQr(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
  ): Promise<DiningTableView> {
    return this.tables.regenerateQr(actor, params.rid, params.id);
  }

  /** The table's code (error correction M, 4-module quiet zone), black on white. Not cached. */
  @Get('tables/:id/qr.svg')
  @RequirePermission('tables.manage')
  @ApiProduces('image/svg+xml')
  @ApiOkResponse({ description: 'An SVG image', schema: { type: 'string' } })
  async qrSvg(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    const { svg, label } = await this.tables.qrSvg(actor, params.rid, params.id);
    void reply
      .header('content-type', 'image/svg+xml; charset=utf-8')
      .header('cache-control', 'no-store')
      .header('content-disposition', `inline; filename="${qrFileName(label, 'svg')}"`);
    return svg;
  }

  /**
   * Printable table tents: `layout=a6` gives one A6 tent per page, `a4x4` four on each A4 page.
   * `tableIds` (comma-separated, at most 200) picks tables; without it every active table is
   * printed, in floor order. `409 CONFLICT` when there is no table to print.
   */
  @Get('tables/qr.pdf')
  @RequirePermission('tables.manage')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ description: 'A PDF file', schema: { type: 'string', format: 'binary' } })
  async qrPdf(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Query() query: QrPdfQueryDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Buffer> {
    const pdf = await this.tables.qrPdf(actor, params.rid, query);
    void reply
      .header('content-type', 'application/pdf')
      .header('cache-control', 'no-store')
      .header('content-disposition', `attachment; filename="tables-qr-${query.layout}.pdf"`);
    return pdf;
  }
}
