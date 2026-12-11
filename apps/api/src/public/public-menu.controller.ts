import { Controller, Get, Headers, Inject, Param, Res } from '@nestjs/common';
import { ApiGoneResponse, ApiNotFoundResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { type FastifyReply } from 'fastify';

import { type DbHandle, findPublicMenuVersion } from '@radd/db';
import { DomainError, type MenuPreview, type PublicAvailability } from '@radd/shared';

import { Public } from '../authz/access.decorators';
import { LiveAvailability } from '../availability/live-availability';
import { DB } from '../db/db.module';
import { MenuPreviewStore } from '../menu/menu-preview.store';
import {
  MenuPreviewDto,
  MenuPreviewParamsDto,
  MenuSnapshotDto,
  PublicAvailabilityDto,
  PublicAvailabilityParamsDto,
  PublicMenuVersionParamsDto,
} from './public.dto';

/** A version's content never changes, so its URL may be cached anywhere for good. */
const IMMUTABLE = 'public, max-age=31536000, immutable';
/** Sold-out dishes may show for up to this long after the switch (ARCHITECTURE §7). */
const AVAILABILITY_CACHE = 'public, max-age=10';

/**
 * What diners read without signing in (API §3, ADR-041). Neither route reads tenant tables: the
 * menu comes through `withPublic`, where Row Level Security shows only the version a live
 * restaurant points at, and a preview from Valkey. Every answer that is not a version's content
 * is `no-store`, so a cached "not found" never hides the next version at the edge.
 */
@ApiTags('public')
@Controller('public')
export class PublicMenuController {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly previews: MenuPreviewStore,
    private readonly availability: LiveAvailability,
  ) {}

  /**
   * The current version of a live restaurant's menu. An older version answers `410 GONE` with
   * `current`, the number to fetch instead (a corrected allergen fact is never served again from
   * here); a version that does not exist, or a restaurant that is not live, `404`.
   */
  @Get('menus/:restaurantId/versions/:version')
  @Public()
  @ApiOkResponse({ type: MenuSnapshotDto })
  @ApiGoneResponse({ description: '`{ current }`: the version to fetch instead' })
  @ApiNotFoundResponse()
  async version(
    @Param() params: PublicMenuVersionParamsDto,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<Record<string, unknown> | undefined> {
    const current = await findPublicMenuVersion(this.handle.db, params.restaurantId);
    if (!current || current.version !== params.version) {
      void reply.header('cache-control', 'no-store');
      if (current && params.version < current.version) {
        throw new DomainError('GONE', {
          detail: 'This menu version has been replaced',
          extensions: { current: current.version },
        });
      }
      throw new DomainError('NOT_FOUND', { detail: 'Menu not found' });
    }
    const etag = `"${current.snapshotHash}"`;
    void reply.header('cache-control', IMMUTABLE).header('etag', etag);
    if (ifNoneMatch === etag) {
      void reply.status(304);
      return undefined;
    }
    return current.snapshot;
  }

  /**
   * What diners cannot order right now (ADR-042): dishes and options switched off, categories and
   * dishes outside their schedule on the restaurant's clock, and the live LBP rate. Cached for
   * 10 seconds anywhere; a listener refetches it on `menu.availability_changed`. A restaurant
   * that is not live, or has nothing published, answers `404` (`no-store`).
   */
  @Get('restaurants/:restaurantId/availability')
  @Public()
  @ApiOkResponse({ type: PublicAvailabilityDto })
  @ApiNotFoundResponse()
  async liveAvailability(
    @Param() params: PublicAvailabilityParamsDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<PublicAvailability> {
    const answer = await this.availability.read(params.restaurantId);
    if (!answer) {
      void reply.header('cache-control', 'no-store');
      throw new DomainError('NOT_FOUND', { detail: 'Menu not found' });
    }
    void reply.header('cache-control', AVAILABILITY_CACHE);
    return answer;
  }

  /**
   * A draft kept for an hour by the console's Preview button. `404 PREVIEW_EXPIRED` after that.
   * Never cached, indexed or passed on as a referrer: the token is the only credential.
   */
  @Get('menu-previews/:token')
  @Public()
  @ApiOkResponse({ type: MenuPreviewDto })
  @ApiNotFoundResponse({ description: '`PREVIEW_EXPIRED`' })
  async preview(
    @Param() params: MenuPreviewParamsDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<MenuPreview> {
    void reply
      .header('cache-control', 'no-store')
      .header('x-robots-tag', 'noindex, nofollow')
      .header('referrer-policy', 'no-referrer');
    const preview = await this.previews.read(params.token);
    if (!preview) throw new DomainError('PREVIEW_EXPIRED');
    return preview;
  }
}
