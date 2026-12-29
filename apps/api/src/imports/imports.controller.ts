import { Body, Controller, Get, Header, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiTags } from '@nestjs/swagger';

import {
  type CurrentImport,
  type ImportDraftView,
  type ImportedDishes,
  type ImportPageLink,
  type ImportView,
  type MemberActor,
} from '@radd/shared';

import { CurrentActor, RequirePermission } from '../authz/access.decorators';
import { IDEMPOTENCY_HEADER, Idempotent, Replayed } from '../idempotency/idempotent.decorator';
import { RestaurantParamsDto } from '../restaurants/restaurants.dto';
import {
  ApplyImportDto,
  CreateImportDto,
  CurrentImportDto,
  EditImportDraftDto,
  ImportDraftDto,
  ImportDto,
  ImportedDishesDto,
  ImportPageLinkDto,
  ImportPageParamsDto,
  ImportParamsDto,
  TranslateImportDraftDto,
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

  /**
   * What the import page opens with (owner or manager): the import that is going on or waits for
   * review, or the last one when it failed; what the last one added when it was applied; whether AI is
   * on; the pages left today.
   */
  @Get('current')
  @RequirePermission('import.run')
  @ApiOkResponse({ type: CurrentImportDto })
  current(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
  ): Promise<CurrentImport> {
    return this.service.current(actor, params.rid);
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

  /**
   * The draft menu made from the pages, with what to ask once for the whole menu (owner or manager,
   * ADR-078). `409 IMPORT_NOT_READY` until the pages are read, `410 GONE` once it is deleted.
   */
  @Get(':id/draft')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('import.run')
  @ApiOkResponse({ type: ImportDraftDto })
  draft(
    @CurrentActor() actor: MemberActor,
    @Param() params: ImportParamsDto,
  ): Promise<ImportDraftView> {
    return this.service.draft(actor, params.rid, params.id);
  }

  /**
   * One change of the draft: a dish, an answer, a category's name, a missed dish, or accepting the
   * clear dishes of a page. Nothing of it reaches the menu. `409 DRAFT_OUT_OF_DATE` (`version`)
   * when somebody changed it since, `409 IMPORT_NOT_READY` while a page is read again. Sent again with
   * the same key it answers with the draft as it is by then.
   */
  @Patch(':id/draft')
  @RequirePermission('import.run')
  @Idempotent({ readAgain: true })
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: ImportDraftDto })
  editDraft(
    @CurrentActor() actor: MemberActor,
    @Param() params: ImportParamsDto,
    @Body() body: EditImportDraftDto,
    @Replayed() replayed: boolean,
  ): Promise<ImportDraftView> {
    return replayed
      ? this.service.draft(actor, params.rid, params.id)
      : this.service.editDraft(actor, params.rid, params.id, body);
  }

  /**
   * Has AI fill the languages the draft still misses, on dishes the owner touched too (ADR-079); the
   * import is `processing` until then. `409 DRAFT_OUT_OF_DATE`, `AI_DISABLED`, `IMPORT_NOT_READY`,
   * `IMPORT_ENDED`.
   */
  @Post(':id/draft/translate')
  @HttpCode(200)
  @RequirePermission('import.run')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: ImportDto })
  translateDraft(
    @CurrentActor() actor: MemberActor,
    @Param() params: ImportParamsDto,
    @Body() body: TranslateImportDraftDto,
  ): Promise<ImportView> {
    return this.service.translateDraft(actor, params.rid, params.id, body);
  }

  /**
   * Reads one page of the draft again, with the stronger model: its dishes are replaced, and
   * everything on other pages stays as the owner left it. Counts as a page of the day
   * (`409 IMPORT_DAILY_LIMIT`). `409 AI_DISABLED`, `409 IMPORT_NOT_READY`, `409 IMPORT_ENDED`.
   */
  @Post(':id/pages/:pageId/retry')
  @HttpCode(200)
  @RequirePermission('import.run')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: ImportDto })
  retryPage(
    @CurrentActor() actor: MemberActor,
    @Param() params: ImportPageParamsDto,
  ): Promise<ImportView> {
    return this.service.retryPage(actor, params.rid, params.id, params.pageId);
  }

  /**
   * Adds the accepted dishes to the menu, hidden, and ends the import (owner or manager, ADR-078).
   * Applying twice adds once. `409 DRAFT_OUT_OF_DATE` when the draft, or how many dishes are accepted
   * in it, is not what the request names; `400` on `categories.{id}.name.{locale}` for a category
   * without a name; `409 IMPORT_NOT_READY`, `409 IMPORT_ENDED`.
   */
  @Post(':id/apply')
  @HttpCode(200)
  @RequirePermission('import.run')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: ImportedDishesDto })
  apply(
    @CurrentActor() actor: MemberActor,
    @Param() params: ImportParamsDto,
    @Body() body: ApplyImportDto,
  ): Promise<ImportedDishes> {
    return this.service.apply(actor, params.rid, params.id, body);
  }

  /**
   * Shows the dishes of an applied import that are still hidden (owner or manager). Diners see them at
   * the next publish. `409 IMPORT_ENDED` or `IMPORT_NOT_READY` for an import that was not applied.
   */
  @Post(':id/show')
  @HttpCode(200)
  @RequirePermission('import.run')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: ImportedDishesDto })
  show(
    @CurrentActor() actor: MemberActor,
    @Param() params: ImportParamsDto,
  ): Promise<ImportedDishes> {
    return this.service.show(actor, params.rid, params.id);
  }
}
