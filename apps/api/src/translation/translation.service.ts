import { isDeepStrictEqual } from 'node:util';

import { Inject, Injectable } from '@nestjs/common';

import {
  GlossaryRepository,
  MenuCategoriesRepository,
  MenuItemsRepository,
  RestaurantsRepository,
} from '@radd/db';
import {
  assertCan,
  DomainError,
  type Glossary,
  type GlossaryInput,
  type MemberActor,
  type TranslateMenuInput,
  translationResultSchema,
  type TranslationRun,
  uuidv7,
} from '@radd/shared';

import { AI_RUN_RETRIES, readAiRun } from '../ai/ai-run';
import { assertAiOn } from '../ai/ai-switch';
import { AuditService } from '../audit/audit.service';
import { API_ENV, type ApiEnv } from '../config/env.module';
import { QueueProducer } from '../queues/queue-producer';

const restaurantNotFound = () => new DomainError('NOT_FOUND', { detail: 'Restaurant not found' });

function invalid(path: string, message: string): DomainError {
  return new DomainError('VALIDATION_FAILED', { errors: [{ path, message }] });
}

/**
 * "Translate missing" and the restaurant's glossary (P6-T04.a, ADR-079). The API checks and queues;
 * the worker translates and writes. How far a translation is comes from its job, which the queue
 * keeps for a day: what was translated is on the menu itself, marked as the machine's.
 */
@Injectable()
export class TranslationService {
  constructor(
    private readonly glossary: GlossaryRepository,
    private readonly restaurants: RestaurantsRepository,
    private readonly categories: MenuCategoriesRepository,
    private readonly items: MenuItemsRepository,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly audit: AuditService,
    private readonly queues: QueueProducer,
  ) {}

  private async restaurant(restaurantId: string) {
    const restaurant = await this.restaurants.findDetail(restaurantId);
    if (!restaurant) throw restaurantNotFound();
    return restaurant;
  }

  async readGlossary(actor: MemberActor, restaurantId: string): Promise<Glossary> {
    assertCan(actor, 'ai.settings');
    await this.restaurant(restaurantId);
    return { terms: await this.glossary.list(restaurantId) };
  }

  /** Replaces the whole list. The same list again writes and audits nothing. */
  async replaceGlossary(
    actor: MemberActor,
    restaurantId: string,
    { terms }: GlossaryInput,
  ): Promise<Glossary> {
    assertCan(actor, 'ai.settings');
    if (!(await this.categories.lockRestaurant(restaurantId))) throw restaurantNotFound();
    const before = { terms: await this.glossary.list(restaurantId) };
    if (!isDeepStrictEqual(before.terms, terms)) {
      await this.glossary.replace(restaurantId, terms);
      await this.audit.record(
        {
          action: 'glossary.update',
          entityType: 'restaurant',
          entityId: restaurantId,
          before,
          after: { terms },
        },
        { restaurantId },
      );
    }
    return { terms: await this.glossary.list(restaurantId) };
  }

  async translate(
    actor: MemberActor,
    restaurantId: string,
    input: TranslateMenuInput,
  ): Promise<TranslationRun> {
    assertCan(actor, 'menu.edit');
    const restaurant = await this.restaurant(restaurantId);
    await assertAiOn(this.env, 'Translating with AI is switched off; you can still type the words');
    input.targetLocales.forEach((locale, index) => {
      if (!restaurant.enabledLocales.includes(locale)) {
        throw invalid(`targetLocales.${String(index)}`, 'Switch this language on first');
      }
    });
    await this.checkScope(restaurantId, input);

    const id = uuidv7();
    const { itemIds, categoryIds, targetLocales, clearConfirmations } = input;
    const running = await this.queues.enqueue(
      'ai.translate',
      {
        organizationId: actor.organizationId,
        restaurantId,
        itemIds,
        categoryIds,
        targetLocales,
        clearConfirmations,
      },
      // While one waits or runs, the queue answers with that one and adds none.
      { jobId: id, deduplication: { id: restaurantId }, ...AI_RUN_RETRIES },
    );
    if (running !== id) {
      throw new DomainError('TRANSLATION_IN_PROGRESS', { extensions: { translationId: running } });
    }
    await this.audit.record(
      {
        action: 'menu.translate',
        entityType: 'restaurant',
        entityId: restaurantId,
        after: {
          translationId: id,
          targetLocales,
          clearConfirmations,
          items: itemIds?.length ?? null,
          categories: categoryIds?.length ?? null,
        },
      },
      { restaurantId },
    );
    return { id, status: 'queued', result: null };
  }

  /** Everything named must be live and this restaurant's. */
  private async checkScope(
    restaurantId: string,
    { itemIds = [], categoryIds = [] }: TranslateMenuInput,
  ): Promise<void> {
    const items = new Set(
      (await this.items.findMany(restaurantId, itemIds)).map((item) => item.id),
    );
    itemIds.forEach((id, index) => {
      if (!items.has(id)) throw invalid(`itemIds.${String(index)}`, 'Dish not found');
    });
    if (categoryIds.length === 0) return;
    const categories = new Set((await this.categories.list(restaurantId)).map(({ id }) => id));
    categoryIds.forEach((id, index) => {
      if (!categories.has(id)) throw invalid(`categoryIds.${String(index)}`, 'Category not found');
    });
  }

  async readTranslation(
    actor: MemberActor,
    restaurantId: string,
    id: string,
  ): Promise<TranslationRun> {
    assertCan(actor, 'menu.edit');
    await this.restaurant(restaurantId);
    const run = await readAiRun(this.queues, 'ai.translate', id, {
      organizationId: actor.organizationId,
      restaurantId,
    });
    if (!run) throw new DomainError('NOT_FOUND', { detail: 'Translation not found' });
    const result = run.status === 'done' ? translationResultSchema.parse(run.result) : null;
    return { id, status: run.status, result };
  }
}
