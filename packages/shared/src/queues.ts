import { z } from 'zod';

import { INVITABLE_ROLES } from './dto/invitations.js';
import { LOCALES, UI_LOCALES } from './i18n.js';

/**
 * Payload of a queue whose producer has not been built yet. Enqueueing to it fails validation, so
 * nothing can be scheduled before its phase defines the real schema.
 */
const notYetDefined = z.never().describe('Payload defined by the phase that adds the producer');

/** Sample job used to prove the queue plumbing (P0-T05). */
export const noopPayloadSchema = z.object({
  message: z.string().min(1).max(200),
  /** Makes the processor throw, to exercise retries and backoff. */
  fail: z.boolean().default(false),
  /** Simulated work, to exercise graceful shutdown. */
  delayMs: z.number().int().min(0).max(10_000).default(0),
});

/** How long an invitation link stays valid (the organisation plugin's `invitationExpiresIn`). */
export const INVITATION_TTL_DAYS = 7;

/**
 * Invitation email (ADR-029). It carries the invitation link and the names shown in the message,
 * never a sign-in or reset code: those are sent by the API directly so a live code never waits in
 * Valkey. Strict, so a stray field (a code, a token) fails validation instead of being stored.
 */
export const invitationEmailJobSchema = z.strictObject({
  template: z.literal('invitation'),
  to: z.email().max(254),
  locale: z.enum(UI_LOCALES),
  params: z.strictObject({
    organizationName: z.string().min(1).max(200),
    inviterName: z.string().min(1).max(200),
    role: z.enum(INVITABLE_ROLES),
    url: z.url({ protocol: /^https?$/ }).max(2_048),
    days: z.int().min(1).max(30),
  }),
});

/**
 * `outbox.dispatch` (ADR-028): a tick of the worker's 5-second scheduler. It carries nothing; the
 * outbox table says what to send.
 */
export const outboxDispatchPayloadSchema = z.strictObject({});

/**
 * `events.flush` (ADR-056): a tick of the worker's 10-second scheduler. It carries nothing; the
 * analytics stream says what to insert.
 */
export const eventsFlushPayloadSchema = z.strictObject({});

/**
 * `image.process` (ADR-040): an upload the API has checked and completed. The worker checks it
 * again from the bytes, makes the variants and marks the asset `ready` or `failed`. Every
 * uploadable kind goes through it; only images get variants.
 */
export const imageProcessPayloadSchema = z.strictObject({
  assetId: z.uuid(),
  organizationId: z.uuid(),
});

/**
 * `image.logo_png` (ADR-043): a PNG copy of a restaurant's logo for the printed table tents, which
 * can embed only PNG or JPEG. Queued when a logo is attached, and again by a print that finds no
 * copy. The worker writes it from the logo's largest WebP variant at `logoPngKey`.
 */
export const logoPngPayloadSchema = z.strictObject({
  assetId: z.uuid(),
  organizationId: z.uuid(),
});

/** Where the logo's PNG copy lives in the public bucket. */
export function logoPngKey(organizationId: string, assetId: string): string {
  return `${organizationId}/${assetId}/logo.png`;
}

/**
 * `sessions.join_timeout` (ADR-059): a join request on a locked table, queued with a delay of
 * `JOIN_APPROVAL_TIMEOUT_SECONDS`. The worker turns it away if it is still waiting and is still the
 * same request (`requestedAt` is the participant's `joined_at` when it was made; a later request
 * from the same phone starts a new clock).
 */
export const sessionJoinTimeoutPayloadSchema = z.strictObject({
  organizationId: z.uuid(),
  sessionId: z.uuid(),
  participantId: z.uuid(),
  requestedAt: z.iso.datetime({ offset: true }),
});

/**
 * `sessions.housekeeping` (P4-T12, ADR-065): a scheduler tick every 5 minutes; the job carries
 * nothing, the worker reads the clock.
 */
export const sessionsHousekeepingPayloadSchema = z.strictObject({});

/**
 * `import.extract` (ADR-076): one page of an import to read. Queued just before the import's
 * transaction commits, so a job that finds no page yet must fail and be tried again.
 */
export const importExtractPayloadSchema = z.strictObject({
  organizationId: z.uuid(),
  importId: z.uuid(),
  pageId: z.uuid(),
});

/**
 * `import.finalize` (ADR-078): puts the pages of an import that are read into its draft. Queued just
 * before the last page's transaction commits; running it twice changes nothing.
 */
export const importFinalizePayloadSchema = z.strictObject({
  organizationId: z.uuid(),
  importId: z.uuid(),
  /** The owner asked for the translation: dishes they changed or accepted get it too (ADR-079). */
  translateAll: z.boolean().optional(),
});

/**
 * `ai.translate` (ADR-079): fills the empty languages of a menu, or of some of its dishes and
 * categories. Running it twice changes nothing that is filled.
 */
export const aiTranslatePayloadSchema = z.strictObject({
  organizationId: z.uuid(),
  restaurantId: z.uuid(),
  /** Neither of the two: the whole menu. */
  itemIds: z.array(z.uuid()).optional(),
  categoryIds: z.array(z.uuid()).optional(),
  targetLocales: z.array(z.enum(LOCALES)).min(1),
  clearConfirmations: z.boolean(),
});

/** `ai.allergen_suggest` (ADR-080): dishes to suggest allergens for. It writes suggestions only. */
export const aiAllergenSuggestPayloadSchema = z.strictObject({
  organizationId: z.uuid(),
  restaurantId: z.uuid(),
  itemIds: z.array(z.uuid()).min(1),
});

/**
 * `db.maintenance` (ADR-076): a scheduler tick once a day; the job carries nothing, the tables say
 * what is past its date.
 */
export const dbMaintenancePayloadSchema = z.strictObject({});

/** `notify.email`: one variant per template sent through the queue. */
export const notifyEmailPayloadSchema = z.discriminatedUnion('template', [
  invitationEmailJobSchema,
]);
export type NotifyEmailPayload = z.infer<typeof notifyEmailPayloadSchema>;

interface QueueSpec<S extends z.ZodType> {
  concurrency: number;
  payload: S;
  description: string;
}

function queue<S extends z.ZodType>(spec: QueueSpec<S>): QueueSpec<S> {
  return spec;
}

/**
 * Every background queue (ARCHITECTURE §5). Names use dots because BullMQ reserves `:` as its key
 * separator. Concurrency is per worker process.
 */
export const QUEUES = {
  'image.process': queue({
    concurrency: 4,
    payload: imageProcessPayloadSchema,
    description: 'sharp variants, thumbhash, EXIF strip',
  }),
  'image.logo_png': queue({
    concurrency: 2,
    payload: logoPngPayloadSchema,
    description: 'PNG copy of a restaurant logo for the printed table tents',
  }),
  'menu.publish': queue({
    concurrency: 2,
    payload: notYetDefined,
    description: 'build snapshot + AI context, cache warm, revalidate diner',
  }),
  'import.extract': queue({
    concurrency: 3,
    payload: importExtractPayloadSchema,
    description: 'per-page extraction via Claude (rate-limited per org)',
  }),
  'import.finalize': queue({
    // Most of its time goes on waiting for the translation.
    concurrency: 4,
    payload: importFinalizePayloadSchema,
    description: 'the pages read become one draft menu, translated',
  }),
  'ai.translate': queue({
    concurrency: 2,
    payload: aiTranslatePayloadSchema,
    description: 'the empty languages of a menu, on the owner’s word',
  }),
  'ai.allergen_suggest': queue({
    concurrency: 2,
    payload: aiAllergenSuggestPayloadSchema,
    description: 'allergen suggestions for dishes, on the owner’s word',
  }),
  'events.flush': queue({
    concurrency: 1,
    payload: eventsFlushPayloadSchema,
    description: 'batch-insert analytics events from a Valkey stream',
  }),
  'chat.classify': queue({
    concurrency: 1,
    payload: notYetDefined,
    description: 'nightly Message Batch submit and poll',
  }),
  'insights.daily': queue({
    concurrency: 1,
    payload: notYetDefined,
    description: 'nightly rollups',
  }),
  'insights.weekly': queue({
    concurrency: 1,
    payload: notYetDefined,
    description: 'Monday report generation and delivery',
  }),
  'notify.email': queue({
    concurrency: 4,
    payload: notifyEmailPayloadSchema,
    description: 'outbound email (invitations; auth codes are sent by the API, ADR-029)',
  }),
  'notify.whatsapp': queue({
    concurrency: 2,
    payload: notYetDefined,
    description: 'outbound WhatsApp messages',
  }),
  'sessions.housekeeping': queue({
    concurrency: 1,
    payload: sessionsHousekeepingPayloadSchema,
    description: 'let tables idle 90 minutes with nothing sent go (every 5 min)',
  }),
  'sessions.join_timeout': queue({
    concurrency: 4,
    payload: sessionJoinTimeoutPayloadSchema,
    description: 'turn away a join request nobody answered in 120 s (delayed job)',
  }),
  'db.maintenance': queue({
    concurrency: 1,
    payload: dbMaintenancePayloadSchema,
    description: 'retention: menu files past their date (daily)',
  }),
  'subscriptions.reminders': queue({
    concurrency: 1,
    payload: notYetDefined,
    description: 'expiry reminders, downgrade after grace (daily)',
  }),
  'outbox.dispatch': queue({
    concurrency: 1,
    payload: outboxDispatchPayloadSchema,
    description: 're-emit outbox events the API did not mark dispatched (every 5 s)',
  }),
  noop: queue({
    concurrency: 1,
    payload: noopPayloadSchema,
    description: 'plumbing check (P0-T05)',
  }),
} as const;

export type QueueName = keyof typeof QUEUES;
export type QueuePayload<N extends QueueName> = z.output<(typeof QUEUES)[N]['payload']>;
export type QueuePayloadInput<N extends QueueName> = z.input<(typeof QUEUES)[N]['payload']>;

export const QUEUE_NAMES = Object.keys(QUEUES) as QueueName[];

/** Valkey key prefix for every BullMQ structure. */
export const QUEUE_PREFIX = 'radd';

/**
 * Retry policy for every job unless a queue overrides it (P0-T05): three attempts with
 * exponential backoff, then the job stays in the failed set for a week for inspection.
 */
export const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 1_000 },
  removeOnComplete: { age: 24 * 60 * 60, count: 1_000 },
  removeOnFail: { age: 7 * 24 * 60 * 60 },
} as const;

export function parseQueuePayload<N extends QueueName>(name: N, payload: unknown): QueuePayload<N> {
  return QUEUES[name].payload.parse(payload) as QueuePayload<N>;
}
