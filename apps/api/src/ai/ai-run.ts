import { type AiRunStatus, parseQueuePayload } from '@radd/shared';

import { type QueueProducer } from '../queues/queue-producer';

/** An AI service that is busy or down needs more than the usual second: 10, 20 and 40 of them. */
export const AI_RUN_RETRIES = {
  attempts: 4,
  backoff: { type: 'exponential', delay: 10_000 },
} as const;

/**
 * How a piece of work is going that a restaurant gave to AI, read from its job, which the queue keeps
 * for a day. `result` is what the worker handed in, unchecked. Null when the restaurant has none with
 * this ID: the queue knows no tenants, so another restaurant's job is no job at all.
 */
export async function readAiRun(
  queues: QueueProducer,
  queue: 'ai.translate' | 'ai.allergen_suggest',
  id: string,
  of: { organizationId: string; restaurantId: string },
): Promise<{ status: AiRunStatus; result: unknown } | null> {
  const job = await queues.queue(queue).getJob(id);
  if (!job) return null;
  const own = parseQueuePayload(queue, job.data);
  if (own.organizationId !== of.organizationId || own.restaurantId !== of.restaurantId) return null;
  const state = await job.getState();
  if (state === 'completed') return { status: 'done', result: job.returnvalue as unknown };
  if (state === 'failed') return { status: 'failed', result: null };
  // Between two attempts it waits, and is still on its way.
  const running = state === 'active' || job.attemptsMade > 0;
  return { status: running ? 'running' : 'queued', result: null };
}
