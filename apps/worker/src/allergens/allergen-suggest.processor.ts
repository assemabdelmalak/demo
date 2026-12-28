import { Processor } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';
import { z } from 'zod';

import { type LlmClient, suggestAllergens } from '@radd/ai';
import {
  type DbHandle,
  insertAuditLog,
  MenuAllergensRepository,
  MenuCategoriesRepository,
  MenuItemsRepository,
  withTenant,
} from '@radd/db';
import {
  type AiAllergenSuggestion,
  type AllergenSuggestionResult,
  type DishToCheck,
  type QueuePayload,
  QUEUES,
  sameDishToCheck,
} from '@radd/shared';

import { logAiCalls, runFailure } from '../ai/ai-calls';
import { LLM_CLIENT } from '../ai/ai.module';
import { WORKER_ENV, type WorkerEnv } from '../config/env.module';
import { WORKER_DB } from '../db/db.module';
import { ReportingWorkerHost } from '../processors/reporting-worker-host';

type Payload = QueuePayload<'ai.allergen_suggest'>;

/** What earlier attempts did, kept in the job. */
const progressSchema = z.object({ dishes: z.array(z.string()), suggestions: z.int() });
const NOTHING_YET = { dishes: [], suggestions: 0 };

/** Tells the queue to try again; what was suggested is kept, and only the rest is asked about. */
class SuggestionsNotDone extends Error {
  override readonly name = 'SuggestionsNotDone';
}

/**
 * `ai.allergen_suggest` (P6-T05, ADR-080): AI suggests allergens for dishes of the menu, on the owner's
 * word. It writes suggestions and nothing else: the worker's database role cannot set a status. No
 * transaction is open while a model answers, and a dish that changed meanwhile is left as it is, since
 * the suggestion is about words that are no longer there.
 */
@Processor('ai.allergen_suggest', { concurrency: QUEUES['ai.allergen_suggest'].concurrency })
export class AllergenSuggestProcessor extends ReportingWorkerHost {
  private readonly logger = new Logger(AllergenSuggestProcessor.name);
  private readonly items = new MenuItemsRepository();
  private readonly categories = new MenuCategoriesRepository();
  private readonly allergens = new MenuAllergensRepository();

  constructor(
    @Inject(WORKER_DB) private readonly handle: DbHandle,
    @Inject(LLM_CLIENT) private readonly llm: LlmClient,
    @Inject(WORKER_ENV) private readonly env: WorkerEnv,
  ) {
    super();
  }

  async process(job: Job): Promise<AllergenSuggestionResult> {
    const parsed = QUEUES['ai.allergen_suggest'].payload.safeParse(job.data);
    if (!parsed.success) throw new UnrecoverableError('invalid ai.allergen_suggest payload');
    const at = parsed.data;
    const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    const earlier = progressSchema.safeParse(job.progress).data ?? NOTHING_YET;

    const waiting = at.itemIds.filter((id) => !earlier.dishes.includes(id));
    const dishes = await withTenant(this.handle.db, at.organizationId, () =>
      this.read(at, waiting),
    );
    const { calls, answered, failure } = await suggestAllergens({
      llm: this.llm,
      config: this.env,
      organizationId: at.organizationId,
      dishes,
    });
    logAiCalls(this.logger, { restaurantId: at.restaurantId }, calls);
    const kept = await this.keep(at, dishes, answered);
    const total = {
      dishes: [...earlier.dishes, ...kept.dishes],
      suggestions: earlier.suggestions + kept.suggestions,
    };
    if (failure?.temporary === true && !lastAttempt) {
      await job.updateProgress(total);
      throw new SuggestionsNotDone('the AI service did not answer');
    }
    const result = {
      dishes: total.dishes.length,
      suggestions: total.suggestions,
      left: at.itemIds.length - total.dishes.length,
      failure: failure && runFailure(failure),
    };
    this.logger.log({ restaurantId: at.restaurantId, ...result }, 'allergens were suggested');
    return result;
  }

  /** The dishes as they are now; one that was deleted is not among them. */
  private async read(
    { restaurantId }: Payload,
    itemIds: readonly string[],
  ): Promise<DishToCheck[]> {
    const names = new Map(
      (await this.categories.list(restaurantId)).map(({ id, name }) => [id, name]),
    );
    const items = await this.items.findMany(restaurantId, itemIds);
    return items.map(({ id, categoryId, name, description, ingredients }) => ({
      id,
      name,
      description,
      ingredients: ingredients.map((ingredient) => ingredient.name),
      category: names.get(categoryId) ?? {},
    }));
  }

  private async keep(
    at: Payload,
    asked: readonly DishToCheck[],
    answered: ReadonlyMap<string, readonly AiAllergenSuggestion[]>,
  ): Promise<{ dishes: string[]; suggestions: number }> {
    if (answered.size === 0) return NOTHING_YET;
    const { organizationId, restaurantId } = at;
    return withTenant(this.handle.db, organizationId, async (tx) => {
      // As every change to a dish's allergens does, so that none is halfway.
      if (!(await this.categories.lockRestaurant(restaurantId))) return NOTHING_YET;
      const now = new Map(
        (await this.read(at, [...answered.keys()])).map((dish) => [dish.id, dish]),
      );
      const same = new Map(
        asked.flatMap((dish) => {
          const [current, suggestions] = [now.get(dish.id), answered.get(dish.id)];
          return current && suggestions && sameDishToCheck(current, dish)
            ? [[dish.id, suggestions] as const]
            : [];
        }),
      );
      const suggestions = await this.allergens.keepAiSuggestions(same);
      const dishes = [...same.keys()];
      if (dishes.length > 0) {
        await insertAuditLog(tx, {
          organizationId,
          restaurantId,
          actorType: 'system',
          actorId: null,
          action: 'allergens.suggested',
          entityType: 'restaurant',
          entityId: restaurantId,
          before: null,
          after: { itemIds: dishes, suggestions },
          ipHash: null,
          requestId: null,
        });
      }
      return { dishes, suggestions };
    });
  }
}
