import { Body, Controller, Get, Header, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiAcceptedResponse, ApiHeader, ApiOkResponse, ApiTags } from '@nestjs/swagger';

import {
  type AllergenMatrix,
  type AllergenSuggestionRun,
  type DishAllergensList,
  type DishAllergensView,
  type MemberActor,
} from '@radd/shared';

import { CurrentActor, RequirePermission } from '../authz/access.decorators';
import { IDEMPOTENCY_HEADER, Idempotent } from '../idempotency/idempotent.decorator';
import { RestaurantParamsDto } from '../restaurants/restaurants.dto';
import { MenuAllergensService } from './menu-allergens.service';
import {
  AllergenMatrixDto,
  AllergenMatrixQueryDto,
  AllergenSuggestionRunDto,
  BulkSetAllergenDto,
  ConfirmDishAllergensDto,
  DishAllergensDto,
  DishAllergensListDto,
  RestaurantChildParamsDto,
  SetDishAllergensDto,
  SuggestAllergensDto,
} from './menu.dto';

/**
 * The allergen workflow (API §4 "Menu", ALLERGEN_SAFETY §3, P2-T07). Owners and managers set
 * statuses (`allergens.edit`) and confirm them (`allergens.confirm`); staff and kitchen do
 * neither and do not read the drafts. Every write needs an `Idempotency-Key`. Diners see
 * confirmed statuses only, from the next publish (P2-T08).
 */
@ApiTags('menu')
@Controller('restaurants/:rid')
export class MenuAllergensController {
  constructor(private readonly allergens: MenuAllergensService) {}

  /** The dish's 14 allergens, whether its confirmation stands, and the fingerprint to confirm. */
  @Get('items/:id/allergens')
  @RequirePermission('allergens.edit')
  @ApiOkResponse({ type: DishAllergensDto })
  get(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
  ): Promise<DishAllergensView> {
    return this.allergens.get(actor, params.rid, params.id);
  }

  /**
   * Sets the statuses and notes it names, and only those; never confirms. A change clears a
   * standing confirmation.
   */
  @Put('items/:id/allergens')
  @RequirePermission('allergens.edit')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: DishAllergensDto })
  set(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
    @Body() body: SetDishAllergensDto,
  ): Promise<DishAllergensView> {
    return this.allergens.set(actor, params.rid, params.id, body);
  }

  /**
   * Confirms all 14 statuses as the owner saw them. `409 ALLERGENS_CHANGED` when the dish changed
   * since (`basisHash`), `409 ALLERGENS_INCOMPLETE` while a status was never chosen.
   */
  @Post('items/:id/allergens/confirm')
  @RequirePermission('allergens.confirm')
  @Idempotent()
  @HttpCode(200)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: DishAllergensDto })
  confirm(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
    @Body() body: ConfirmDishAllergensDto,
  ): Promise<DishAllergensView> {
    return this.allergens.confirm(actor, params.rid, params.id, body);
  }

  /** Every dish with its 14 allergens, in menu order, filtered; counts cover every dish. */
  @Get('allergens/matrix')
  @RequirePermission('allergens.edit')
  @ApiOkResponse({ type: AllergenMatrixDto })
  matrix(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Query() query: AllergenMatrixQueryDto,
  ): Promise<AllergenMatrix> {
    return this.allergens.matrix(actor, params.rid, query);
  }

  /** One allergen set to one status on the selected dishes (a matrix column). Never confirms. */
  @Post('allergens/bulk-set')
  @RequirePermission('allergens.edit')
  @Idempotent()
  @HttpCode(200)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: DishAllergensListDto })
  bulkSet(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Body() body: BulkSetAllergenDto,
  ): Promise<DishAllergensList> {
    return this.allergens.bulkSet(actor, params.rid, body);
  }

  /**
   * Has AI suggest allergens for these dishes (ADR-080). A suggestion is kept beside the owner's
   * status and never becomes one by itself. `409 AI_DISABLED`, `409 SUGGESTIONS_IN_PROGRESS`
   * (`suggestionId`).
   */
  @Post('allergens/suggest')
  @RequirePermission('allergens.edit')
  @Idempotent()
  @HttpCode(202)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiAcceptedResponse({ type: AllergenSuggestionRunDto })
  suggest(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Body() body: SuggestAllergensDto,
  ): Promise<AllergenSuggestionRun> {
    return this.allergens.suggest(actor, params.rid, body);
  }

  /** How a run of suggestions is going, and what came of it; `404` a day after it ended. */
  @Get('allergens/suggest/:id')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('allergens.edit')
  @ApiOkResponse({ type: AllergenSuggestionRunDto })
  suggestions(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
  ): Promise<AllergenSuggestionRun> {
    return this.allergens.readSuggestions(actor, params.rid, params.id);
  }
}
