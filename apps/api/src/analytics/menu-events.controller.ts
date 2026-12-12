import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiConsumes,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiTags,
} from '@nestjs/swagger';
import { type FastifyReply, type FastifyRequest } from 'fastify';

import { DomainError, type MenuEventBatchResult } from '@radd/shared';

import { Public } from '../authz/access.decorators';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { readDinerDevice } from '../public/diner-device-cookie';
import { MenuEventBatchDto, MenuEventBatchResultDto } from './menu-events.dto';
import { MenuEventsService } from './menu-events.service';

/**
 * `POST /v1/public/events` (API §3, ADR-056): the phone's analytics, sent with
 * `navigator.sendBeacon`. Beacons cannot set headers, so the route takes no `Idempotency-Key`
 * (each event's own ID makes a resent batch count once) and also reads a `text/plain` body as
 * JSON (a beacon's simple request needs no CORS preflight). Answers `202` with how many events
 * were kept; a beacon never reads it.
 */
@ApiTags('public')
@Controller('public')
export class MenuEventsController {
  constructor(
    private readonly events: MenuEventsService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  @Post('events')
  @Public()
  @HttpCode(202)
  @ApiConsumes('application/json', 'text/plain')
  @ApiAcceptedResponse({ type: MenuEventBatchResultDto })
  @ApiUnauthorizedResponse({ description: '`DEVICE_REQUIRED`: no genuine `rm_dev` cookie' })
  @ApiTooManyRequestsResponse({
    description:
      '`RATE_LIMITED`: 10 requests per device, or 3,000 kept events per address, a minute',
  })
  async ingest(
    @Body() body: MenuEventBatchDto,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<MenuEventBatchResult> {
    void reply.header('cache-control', 'no-store');
    const deviceId = readDinerDevice(request.headers.cookie, this.env.DEVICE_COOKIE_SECRET);
    if (!deviceId) throw new DomainError('DEVICE_REQUIRED');
    try {
      return await this.events.ingest(deviceId, request.clientIp ?? request.ip, body);
    } catch (error) {
      if (error instanceof DomainError && error.code === 'RATE_LIMITED') {
        const retryAfter = error.extensions?.retryAfter;
        if (typeof retryAfter === 'number') void reply.header('retry-after', String(retryAfter));
      }
      throw error;
    }
  }
}
