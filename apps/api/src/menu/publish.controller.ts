import { Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';

import {
  type MemberActor,
  type MenuDraftSummary,
  type MenuPreviewCreated,
  type MenuPreviewLinkList,
  type MenuVersionList,
  type PublishMenuResult,
} from '@radd/shared';

import {
  CurrentActor,
  RequirePermission,
  WithoutTenantTransaction,
} from '../authz/access.decorators';
import { IDEMPOTENCY_HEADER, Idempotent } from '../idempotency/idempotent.decorator';
import { RestaurantParamsDto } from '../restaurants/restaurants.dto';
import { RestaurantChildParamsDto } from './menu.dto';
import {
  ListMenuVersionsQueryDto,
  MenuDraftSummaryDto,
  MenuPreviewCreatedDto,
  MenuPreviewLinkListDto,
  MenuVersionListDto,
  PublishMenuResultDto,
} from './publish.dto';
import { PublishService } from './publish.service';

/**
 * Preview and publish (API §4 "Menu", P2-T08, ADR-041). Publishing needs `menu.publish` (owner
 * or manager) and an `Idempotency-Key`. The publish, the draft summary and the preview read the
 * draft in a `repeatable read` transaction of their own, so they skip the request transaction.
 */
@ApiTags('menu')
@Controller('restaurants/:rid/menu')
export class PublishController {
  constructor(private readonly publishing: PublishService) {}

  /**
   * Publishes the draft as the next version and makes a draft restaurant live. `409 MENU_EMPTY`
   * when no visible dish is left; `409 NOTHING_TO_PUBLISH` when diners already see this draft
   * (`GET …/menu/draft` says so beforehand as `unpublishedChanges: false`). Dishes whose allergens are not confirmed publish as "Not
   * confirmed — ask staff": `stats` counts them, and missing translations, as warnings.
   */
  @Post('publish')
  @RequirePermission('menu.publish')
  @WithoutTenantTransaction()
  @Idempotent()
  @HttpCode(200)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: PublishMenuResultDto })
  publish(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
  ): Promise<PublishMenuResult> {
    return this.publishing.publish(actor, params.rid);
  }

  /** What publishing now would change: the stats, the diff and whether anything changed. */
  @Get('draft')
  @RequirePermission('menu.read')
  @WithoutTenantTransaction()
  @ApiOkResponse({ type: MenuDraftSummaryDto })
  draft(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
  ): Promise<MenuDraftSummary> {
    return this.publishing.draftSummary(actor, params.rid);
  }

  /** Published versions, newest first (cursor pagination). */
  @Get('versions')
  @RequirePermission('menu.read')
  @ApiOkResponse({ type: MenuVersionListDto })
  versions(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Query() query: ListMenuVersionsQueryDto,
  ): Promise<MenuVersionList> {
    return this.publishing.listVersions(actor, params.rid, query);
  }

  /**
   * Keeps the draft, as it would publish now, for one hour behind a random token; the diner's
   * `/preview/{token}` page shows it (`GET /v1/public/menu-previews/{token}`). The token is in
   * this answer only. `409 PREVIEW_LIMIT` while the restaurant has 20 open links.
   */
  @Post('previews')
  @RequirePermission('menu.edit')
  @WithoutTenantTransaction()
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiCreatedResponse({ type: MenuPreviewCreatedDto })
  preview(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
  ): Promise<MenuPreviewCreated> {
    return this.publishing.createPreview(actor, params.rid);
  }

  /** The open preview links, newest first, so any can be cancelled; tokens are not listed. */
  @Get('previews')
  @RequirePermission('menu.edit')
  @ApiOkResponse({ type: MenuPreviewLinkListDto })
  previews(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
  ): Promise<MenuPreviewLinkList> {
    return this.publishing.listPreviews(actor, params.rid);
  }

  /**
   * Cancels a preview link at once: it answers `PREVIEW_EXPIRED` from then on. 204 also for a
   * link that has already expired or been cancelled.
   */
  @Delete('previews/:id')
  @RequirePermission('menu.edit')
  @Idempotent()
  @HttpCode(204)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiNoContentResponse()
  async cancelPreview(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
  ): Promise<void> {
    await this.publishing.cancelPreview(actor, params.rid, params.id);
  }
}
