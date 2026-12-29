import { Body, Controller, Get, Header, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ApiAcceptedResponse, ApiHeader, ApiOkResponse, ApiTags } from '@nestjs/swagger';

import {
  type AcceptedTranslation,
  type Glossary,
  type MemberActor,
  type TranslationRun,
} from '@radd/shared';

import { CurrentActor, RequirePermission } from '../authz/access.decorators';
import { IDEMPOTENCY_HEADER, Idempotent } from '../idempotency/idempotent.decorator';
import { RestaurantChildParamsDto } from '../menu/menu.dto';
import { RestaurantParamsDto } from '../restaurants/restaurants.dto';
import {
  AcceptedTranslationDto,
  AcceptTranslationDto,
  GlossaryDto,
  GlossaryInputDto,
  TranslateMenuDto,
  TranslationRunDto,
} from './translation.dto';
import { TranslationService } from './translation.service';

@ApiTags('translation')
@Controller('restaurants/:rid')
export class TranslationController {
  constructor(private readonly service: TranslationService) {}

  /** The restaurant's own words for translations, in its order (owner or manager, ADR-079). */
  @Get('glossary')
  @RequirePermission('ai.settings')
  @ApiOkResponse({ type: GlossaryDto })
  glossary(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
  ): Promise<Glossary> {
    return this.service.readGlossary(actor, params.rid);
  }

  /** Replaces the whole list. It changes no text that is on the menu already. */
  @Put('glossary')
  @RequirePermission('ai.settings')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: GlossaryDto })
  replaceGlossary(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Body() body: GlossaryInputDto,
  ): Promise<Glossary> {
    return this.service.replaceGlossary(actor, params.rid, body);
  }

  /**
   * Has AI fill the languages that dishes, categories or the whole menu miss; what is written is never
   * changed. Descriptions and ingredients of dishes with confirmed allergens wait unless
   * `clearConfirmations`. `409 AI_DISABLED`, `409 TRANSLATION_IN_PROGRESS` (`translationId`).
   */
  @Post('translate')
  @HttpCode(202)
  @RequirePermission('menu.edit')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiAcceptedResponse({ type: TranslationRunDto })
  translate(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Body() body: TranslateMenuDto,
  ): Promise<TranslationRun> {
    return this.service.translate(actor, params.rid, body);
  }

  /**
   * "Looks right": a person read what AI wrote in one language of a dish, a category or a group of options,
   * and its mark goes. No text changes. `409 TRANSLATION_OUT_OF_DATE` when the words are not the ones
   * they read any more; asked again, it answers the same.
   */
  @Post('translate/accept')
  @HttpCode(200)
  @RequirePermission('menu.edit')
  @Idempotent()
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true, description: 'UUID' })
  @ApiOkResponse({ type: AcceptedTranslationDto })
  accept(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantParamsDto,
    @Body() body: AcceptTranslationDto,
  ): Promise<AcceptedTranslation> {
    return this.service.accept(actor, params.rid, body);
  }

  /** How a translation is going, and what came of it; `404` a day after it ended. */
  @Get('translate/:id')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('menu.edit')
  @ApiOkResponse({ type: TranslationRunDto })
  translation(
    @CurrentActor() actor: MemberActor,
    @Param() params: RestaurantChildParamsDto,
  ): Promise<TranslationRun> {
    return this.service.readTranslation(actor, params.rid, params.id);
  }
}
