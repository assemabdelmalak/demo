import { Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import {
  ApiGoneResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { type FastifyReply, type FastifyRequest } from 'fastify';

import { type DbHandle, touchDinerDevice } from '@radd/db';
import {
  type DinerDeviceView,
  DomainError,
  type PublicRestaurant,
  type PublicTable,
  uuidv7,
} from '@radd/shared';

import { Public } from '../authz/access.decorators';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { DB } from '../db/db.module';
import {
  type DinerDeviceCookieSpec,
  readDinerDevice,
  serializeDinerDeviceCookie,
  signDinerDevice,
} from './diner-device-cookie';
import { NewDeviceLimit } from './new-device-limit';
import { PublicResolveService } from './public-resolve.service';
import {
  DinerDeviceDto,
  PublicRestaurantDto,
  PublicRestaurantParamsDto,
  PublicTableDto,
  PublicTableParamsDto,
} from './public.dto';

/** Token for the diner device cookie's domain and Secure flag. */
export const DINER_DEVICE_COOKIE_SPEC = Symbol('DINER_DEVICE_COOKIE_SPEC');

/**
 * Short enough that a publish or a switched-off table reaches every phone within seconds, long
 * enough that a busy dining room is served from the edge and the diner's cache (ADR-049).
 */
const RESOLVE_CACHE = 'public, max-age=15';

/**
 * The diner's first requests (API §3, P3-T01.a, ADR-049): a table's printed code, a restaurant's
 * menu link and the anonymous device cookie. Refusals are `no-store`, so a cached "not found"
 * never outlives the fix.
 */
@ApiTags('public')
@Controller('public')
export class PublicResolveController {
  constructor(
    private readonly resolve: PublicResolveService,
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(DINER_DEVICE_COOKIE_SPEC) private readonly cookie: DinerDeviceCookieSpec,
    private readonly newDevices: NewDeviceLimit,
  ) {}

  /**
   * The restaurant, table and current menu version behind a printed code, how the table orders
   * and who is sitting there (colours and initials, no names). `404 TABLE_NOT_FOUND` for a code
   * that leads nowhere (a regenerated code included), `410 TABLE_INACTIVE` for a table switched
   * off, `404 NOT_FOUND` when the restaurant is not live. Never cached (ADR-059): the session part
   * changes by the second; the menu pointer behind it is still kept in Valkey for 15 s.
   */
  @Get('tables/:qrToken')
  @Public()
  @ApiOkResponse({ type: PublicTableDto })
  @ApiNotFoundResponse({
    description: '`TABLE_NOT_FOUND`, or `NOT_FOUND` for a restaurant that is not live',
  })
  @ApiGoneResponse({ description: '`TABLE_INACTIVE`' })
  async table(
    @Param() params: PublicTableParamsDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<PublicTable> {
    void reply.header('cache-control', 'no-store');
    return this.resolve.table(params.qrToken);
  }

  /** A live restaurant's public profile, open status and current menu version, by its link. */
  @Get('restaurants/:slug')
  @Public()
  @ApiOkResponse({ type: PublicRestaurantDto })
  @ApiNotFoundResponse({ description: 'No live restaurant has this link' })
  async restaurant(
    @Param() params: PublicRestaurantParamsDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<PublicRestaurant> {
    void reply.header('cache-control', 'no-store');
    const answer = await this.resolve.restaurant(params.slug);
    void reply.header('cache-control', RESOLVE_CACHE);
    return answer;
  }

  /**
   * The browser's anonymous device ID (API §2): kept when its `rm_dev` cookie is genuine,
   * otherwise a new one. Either way the signed cookie is set again for a year. Idempotent by
   * nature, so it takes no `Idempotency-Key`. A new ID counts against its address's 30 a minute
   * (`429 RATE_LIMITED` with `Retry-After` past them; security review of Phase 3, M1); keeping a
   * genuine cookie never does.
   */
  @Post('devices')
  @Public()
  @HttpCode(200)
  @ApiOkResponse({ type: DinerDeviceDto })
  @ApiTooManyRequestsResponse({ description: '`RATE_LIMITED`: 30 new devices an address a minute' })
  async device(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<DinerDeviceView> {
    void reply.header('cache-control', 'no-store');
    const secret = this.env.DEVICE_COOKIE_SECRET;
    let deviceId = readDinerDevice(request.headers.cookie, secret);
    if (!deviceId) {
      const decision = await this.newDevices.take(request.clientIp ?? request.ip);
      if (!decision.allowed) {
        void reply.header('retry-after', String(decision.retryAfter));
        throw new DomainError('RATE_LIMITED', {
          detail: 'Too many new devices from this address',
          extensions: { retryAfter: decision.retryAfter },
        });
      }
      deviceId = uuidv7();
    }
    await touchDinerDevice(this.handle.db, deviceId);
    void reply.header(
      'set-cookie',
      serializeDinerDeviceCookie(this.cookie, signDinerDevice(deviceId, secret)),
    );
    return { deviceId };
  }
}
