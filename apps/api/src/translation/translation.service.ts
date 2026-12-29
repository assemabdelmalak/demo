import { isDeepStrictEqual } from 'node:util';

import { Inject, Injectable } from '@nestjs/common';

import {
  GlossaryRepository,
  MenuCategoriesRepository,
  MenuItemsRepository,
  MenuTranslationsRepository,
  ModifierGroupsRepository,
  RestaurantsRepository,
} from '@radd/db';
import {
  type AcceptedTranslation,
  type AcceptTranslationInput,
  assertCan,
  cleanMeta,
  DomainError,
  type Glossary,
  type GlossaryInput,
  machineLocales,
  type MarkedTexts,
  type MemberActor,
  sameWords,
  TRANSLATED_FIELDS,
  type TranslatedEntityKind,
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

const AUDITED = {
  category: { entityType: 'menu_category', action: 'menu.category.translation_accept' },
  item: { entityType: 'menu_item', action: 'menu.item.translation_accept' },
  group: { entityType: 'modifier_group', action: 'menu.modifier_group.translation_accept' },
} as const satisfies Record<TranslatedEntityKind, { entityType: string; action: string }>;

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
    private readonly groups: ModifierGroupsRepository,
    private readonly translations: MenuTranslationsRepository,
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

  /**
   * "Looks right" (P6-T04.b). The restaurant is locked, as it is while a translation is written, so the
   * words compared here are the ones the mark goes from. A field that somebody else vouched for already
   * is no problem as long as it still says the same.
   */
  async accept(
    actor: MemberActor,
    restaurantId: string,
    { of, id, locale, seen }: AcceptTranslationInput,
  ): Promise<AcceptedTranslation> {
    assertCan(actor, 'menu.edit');
    if (!(await this.categories.lockRestaurant(restaurantId))) throw restaurantNotFound();
    const current = await this.marked(of, restaurantId, id);
    if (!current) throw new DomainError('NOT_FOUND', { detail: 'Nothing with this ID' });
    if (!sameWords(current, locale, seen)) throw new DomainError('TRANSLATION_OUT_OF_DATE');
    const before = cleanMeta(current.translationMeta);
    const fields = TRANSLATED_FIELDS.filter(
      (field) => seen[field] !== undefined && machineLocales(before, field).includes(locale),
    );
    if (fields.length === 0) return { translationMeta: before };
    await this.translations.dropMarks(of, restaurantId, id, fields, locale);
    const after = cleanMeta(
      Object.fromEntries(
        Object.entries(before).map(([field, marks]) => [
          field,
          fields.some((one) => one === field)
            ? Object.fromEntries(Object.entries(marks).filter(([marked]) => marked !== locale))
            : marks,
        ]),
      ),
    );
    await this.audit.record(
      {
        ...AUDITED[of],
        entityId: id,
        before: { translationMeta: before },
        after: { translationMeta: after },
      },
      { restaurantId },
    );
    return { translationMeta: after };
  }

  private marked(
    of: TranslatedEntityKind,
    restaurantId: string,
    id: string,
  ): Promise<MarkedTexts | undefined> {
    if (of === 'category') return this.categories.find(restaurantId, id);
    if (of === 'item') return this.items.find(restaurantId, id);
    return this.groups.find(restaurantId, id);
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
