import { Body, Controller, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiTags } from '@nestjs/swagger';

import { type ImportPageLink, type ImportView, type MemberActor } from '@radd/shared';

import { CurrentActor, RequirePermission } from '../authz/access.decorators';
import { IDEMPOTENCY_HEADER, Idempotent } from '../idempotency/idempotent.decorator';
import { RestaurantParamsDto } from '../restaurants/restaurants.dto';
import {
  CreateImportDto,
  ImportDto,
  ImportPageLinkDto,
  ImportPageParamsDto,
  ImportParamsDto,
} from './imports.dto';
import { ImportsService } from './imports.service';

@ApiTags('imports')
@Controller('restaurants/:rid/imports')
export class ImportsController {
  constructor(private readonly service: ImportsService) {}

  /**
   * Starts reading a menu from files that are uploaded and `ready` (owner or manager, ADR-076):
   * photos of kind `menu_page` and CSV files, in the order of the menu's pages.
   * `409 AI_DISABLED`, `IMPORT_IN_PROGRESS`, `IMPORT_DAILY_LIMIT` or `ASSET_NOT_READY`;
   * `422 IMPORT_TOO_MANY_PAGES`.
   */
  @Post()
  @RequirePermission('import.run')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiCreatedResponse({ type: ImportDto })
  create(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Body() body: CreateImportDto,
  ): Promise<ImportView> {
    return this.service.create(actor, params.rid, body);
  }

  /** An import, its pages and how far it is (owner or manager). */
  @Get(':id')
  @RequirePermission('import.run')
  @ApiOkResponse({ type: ImportDto })
  read(@CurrentActor() actor: MemberActor, @Param() params: ImportParamsDto): Promise<ImportView> {
    return this.service.read(actor, params.rid, params.id);
  }

  /** Stops an import that is not applied yet. Cancelling twice is fine; else `409 IMPORT_ENDED`. */
  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermission('import.run')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: ImportDto })
  cancel(
    @CurrentActor() actor: MemberActor,
    @Param() params: ImportParamsDto,
  ): Promise<ImportView> {
    return this.service.cancel(actor, params.rid, params.id);
  }

  /**
   * A link to the picture of one page, valid 10 minutes for whoever has it (owner or manager).
   * `404` for a part of a CSV file, `410 GONE` once the files are deleted.
   */
  @Get(':id/pages/:pageId/link')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('import.run')
  @ApiOkResponse({ type: ImportPageLinkDto })
  pageLink(
    @CurrentActor() actor: MemberActor,
    @Param() params: ImportPageParamsDto,
  ): Promise<ImportPageLink> {
    return this.service.pageLink(actor, params.rid, params.id, params.pageId);
  }
}
