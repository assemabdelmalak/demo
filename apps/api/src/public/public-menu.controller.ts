import { Controller, Get, Headers, Inject, Param, Res } from '@nestjs/common';
import { ApiGoneResponse, ApiNotFoundResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { type FastifyReply } from 'fastify';

import { type DbHandle, findPublicMenuVersion } from '@radd/db';
import { DomainError, type MenuPreview } from '@radd/shared';

import { Public } from '../authz/access.decorators';
import { DB } from '../db/db.module';
import { MenuPreviewStore } from '../menu/menu-preview.store';
import {
  MenuPreviewDto,
  MenuPreviewParamsDto,
  MenuSnapshotDto,
  PublicMenuVersionParamsDto,
} from './public.dto';

/** A version's content never changes, so its URL may be cached anywhere for good. */
const IMMUTABLE = 'public, max-age=31536000, immutable';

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
