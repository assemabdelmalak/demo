import { Body, Controller, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiTags } from '@nestjs/swagger';

import {
  type ExchangeRateList,
  type ExchangeRateView,
  type MemberActor,
  type RestaurantDetail,
  type RestaurantList,
  type RestaurantView,
  type SlugAvailability,
} from '@radd/shared';

import { CurrentActor, RequirePermission } from '../authz/access.decorators';
import { IDEMPOTENCY_HEADER, Idempotent } from '../idempotency/idempotent.decorator';
import {
  CreateRestaurantDto,
  ExchangeRateDto,
  ExchangeRateListDto,
  ListExchangeRatesQueryDto,
  ListRestaurantsQueryDto,
  RestaurantDetailDto,
  RestaurantDto,
  RestaurantListDto,
  RestaurantParamsDto,
  SetExchangeRateDto,
  SlugAvailabilityDto,
  SlugAvailabilityQueryDto,
  UpdateRestaurantDto,
} from './restaurants.dto';
import { RestaurantsService } from './restaurants.service';

@ApiTags('restaurants')
@Controller('restaurants')
export class RestaurantsController {
  constructor(private readonly service: RestaurantsService) {}

  /** A draft restaurant in the active organisation (owner or manager). `409 SLUG_TAKEN`. */
  @Post()
  @RequirePermission('restaurant.create')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiCreatedResponse({ type: RestaurantDto })
  create(
    @CurrentActor() actor: MemberActor,
    @Body() body: CreateRestaurantDto,
  ): Promise<RestaurantView> {
    return this.service.create(actor, body);
  }

  /** The active organisation's restaurants (any member). */
  @Get()
  @RequirePermission('restaurant.read')
  @ApiOkResponse({ type: RestaurantListDto })
  list(
    @CurrentActor() actor: MemberActor,
    @Query() query: ListRestaurantsQueryDto,
  ): Promise<RestaurantList> {
    return this.service.list(actor, query);
  }

  /**
   * Whether a slug is free in every organisation (owner or manager), for the create form and the
   * one slug change. Says nothing about who holds a taken slug (ADR-037).
   */
  @Get('slug-availability')
  @RequirePermission('restaurant.create')
  @ApiOkResponse({ type: SlugAvailabilityDto })
  slugAvailability(
    @CurrentActor() actor: MemberActor,
    @Query() query: SlugAvailabilityQueryDto,
  ): Promise<SlugAvailability> {
    return this.service.slugAvailability(actor, query.slug);
  }

  /** One restaurant with its settings; 404 when it does not exist or belongs to an organisation the caller is not in. */
  @Get(':rid')
  @RequirePermission('restaurant.read')
  @ApiOkResponse({ type: RestaurantDetailDto })
  read(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
  ): Promise<RestaurantDetail> {
    return this.service.read(actor, params.rid);
  }

  /**
   * Changes any settings (owner or manager, ADR-037). Diners see them at the next publish.
   * `409 SLUG_TAKEN`; `409 SLUG_LOCKED` once the slug has been changed.
   */
  @Patch(':rid')
  @RequirePermission('restaurant.update')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: RestaurantDetailDto })
  update(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Body() body: UpdateRestaurantDto,
  ): Promise<RestaurantDetail> {
    return this.service.update(actor, params.rid, body);
  }

  /** Sets the LBP rate, effective at once for diners; the history keeps every change. */
  @Put(':rid/exchange-rate')
  @RequirePermission('restaurant.update')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: ExchangeRateDto })
  setExchangeRate(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Body() body: SetExchangeRateDto,
  ): Promise<ExchangeRateView> {
    return this.service.setExchangeRate(actor, params.rid, body);
  }

  /** The exchange rate history, newest first (any member). */
  @Get(':rid/exchange-rates')
  @RequirePermission('restaurant.read')
  @ApiOkResponse({ type: ExchangeRateListDto })
  exchangeRates(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Query() query: ListExchangeRatesQueryDto,
  ): Promise<ExchangeRateList> {
    return this.service.listExchangeRates(actor, params.rid, query);
  }
}
