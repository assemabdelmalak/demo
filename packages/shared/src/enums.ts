import { LOCALES } from './i18n.js';

/**
 * Single source for every enumerated value in DATA_MODEL §1. `packages/db` builds its Postgres
 * enums from these arrays, and zod schemas use them through `z.enum(...)`, so the database, the
 * API and the UI cannot drift apart. Values are append-only: Postgres cannot drop an enum value
 * that rows still use.
 */
export const LOCALE_VALUES = LOCALES;

export const CURRENCIES = ['USD', 'LBP'] as const;
export type Currency = (typeof CURRENCIES)[number];

export const MEMBER_ROLES = ['owner', 'manager', 'staff', 'kitchen'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

export const RESTAURANT_STATUSES = ['draft', 'live', 'suspended'] as const;
export type RestaurantStatus = (typeof RESTAURANT_STATUSES)[number];

export const ORDERING_MODES = [
  'browse_only',
  'staff_entry',
  'diner_with_approval',
  'diner_direct',
] as const;
export type OrderingMode = (typeof ORDERING_MODES)[number];

/** The 14 EU allergens (ALLERGEN_SAFETY §2). */
export const ALLERGEN_CODES = [
  'gluten',
  'crustaceans',
  'eggs',
  'fish',
  'peanuts',
  'soybeans',
  'milk',
  'tree_nuts',
  'celery',
  'mustard',
  'sesame',
  'sulphites',
  'lupin',
  'molluscs',
] as const;
export type AllergenCode = (typeof ALLERGEN_CODES)[number];

export const ALLERGEN_STATUSES = ['contains', 'may_contain', 'free', 'unknown'] as const;
export type AllergenStatus = (typeof ALLERGEN_STATUSES)[number];

export const SUGGESTION_SOURCES = ['ai', 'import_text', 'owner'] as const;
export type SuggestionSource = (typeof SUGGESTION_SOURCES)[number];
/** What may be suggested. Never `free`: that a dish is without something is the owner's to say (ADR-080). */
export const SUGGESTED_STATUSES = [
  'contains',
  'may_contain',
] as const satisfies readonly AllergenStatus[];
export type SuggestedStatus = (typeof SUGGESTED_STATUSES)[number];

export const DIET_TAGS = [
  'vegetarian',
  'vegan',
  'pescatarian',
  'halal',
  'alcohol',
  'contains_pork',
] as const;
export type DietTag = (typeof DIET_TAGS)[number];

/** `free` allows (and requires) a price of 0, e.g. tap water (ADR-038, P2-T04). */
export const ITEM_TAGS = ['new', 'chef_pick', 'popular', 'signature', 'seasonal', 'free'] as const;
export type ItemTag = (typeof ITEM_TAGS)[number];

/** `menu_page` is a photographed page of a paper menu: private, for an import only (ADR-076). */
export const ASSET_KINDS = ['image', 'pdf', 'spreadsheet', 'export', 'other', 'menu_page'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

/** `assets.status` (DATA_MODEL §4): `pending` until the worker has checked and processed it. */
export const ASSET_STATUSES = ['pending', 'ready', 'failed'] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];

/**
 * Why the worker failed an asset (ADR-040), stored in `assets.failure_reason`. All but
 * `processing_failed` describe the file; that one means the worker gave up after its retries.
 */
export const ASSET_FAILURE_REASONS = [
  'missing',
  'size_mismatch',
  'type_mismatch',
  'too_large',
  'unreadable',
  'processing_failed',
  /** A menu page too small to be read: take the photo again, closer (ADR-076). */
  'too_small',
] as const;
export type AssetFailureReason = (typeof ASSET_FAILURE_REASONS)[number];

export const IMPORT_STATUSES = [
  'queued',
  'processing',
  'needs_review',
  'applying',
  'applied',
  'failed',
  'cancelled',
] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

/** `import_job_pages.status`: a page that failed leaves the others usable. */
export const IMPORT_PAGE_STATUSES = ['queued', 'processing', 'done', 'failed'] as const;
export type ImportPageStatus = (typeof IMPORT_PAGE_STATUSES)[number];

/**
 * What an import is busy with while it is `processing` (`import_jobs.progress.stage`). Allergens are
 * suggested while the draft is translated; `suggesting` is for a draft that needs no translation.
 */
export const IMPORT_STAGES = ['reading', 'merging', 'translating', 'suggesting'] as const;
export type ImportStage = (typeof IMPORT_STAGES)[number];
/** The draft is kept, and AI adds to it: no page can be read again and nothing changed meanwhile. */
export const IMPORT_AI_STAGES = [
  'translating',
  'suggesting',
] as const satisfies readonly ImportStage[];
export type ImportAiStage = (typeof IMPORT_AI_STAGES)[number];
export const isImportAiStage = (stage: ImportStage | null): stage is ImportAiStage =>
  IMPORT_AI_STAGES.some((one) => one === stage);

/** Why a page was given up (`import_job_pages.error.reason`, ADR-077). */
export const IMPORT_PAGE_FAILURES = [
  /** No model gave an answer that can be used: take the photo again. */
  'unreadable',
  /** The AI service did not answer, after the retries. */
  'ai_unavailable',
  /** The page's file is gone from storage. */
  'file_missing',
  /** A fault of ours. */
  'internal',
  // Only when a page of a draft is read again: otherwise these end the import (ADR-078).
  'ai_off',
  'ai_not_set_up',
  'ai_limit_reached',
] as const;
export type ImportPageFailure = (typeof IMPORT_PAGE_FAILURES)[number];

/** Why an import ended as `failed` (`import_jobs.error.reason`, ADR-077). */
export const IMPORT_FAILURES = [
  /** Switched off, for everyone or for this organisation. */
  'ai_off',
  /** No key, no price for the model, or the provider refuses the account. */
  'ai_not_set_up',
  /** The month's limit does not cover another page. */
  'ai_limit_reached',
  /** It could not be asked just now. */
  'ai_unavailable',
  /** Every page was given up. */
  'no_page_read',
  /** The pages were read and hold no dish. */
  'no_dishes',
  /** A fault of ours while the pages were put together. */
  'internal',
] as const;
export type ImportFailure = (typeof IMPORT_FAILURES)[number];

/** Why AI left out some of what it was asked for: a translation, suggestions (ADR-079). */
export const AI_RUN_FAILURES = [
  'ai_off',
  'ai_not_set_up',
  'ai_limit_reached',
  'ai_unavailable',
  /** The model answered, and nothing in it could be used. */
  'unusable_answer',
  /** A fault of ours. */
  'internal',
] as const;
export type AiRunFailure = (typeof AI_RUN_FAILURES)[number];

/** How far a piece of work is that an owner gave to AI. */
export const AI_RUN_STATUSES = ['queued', 'running', 'done', 'failed'] as const;
export type AiRunStatus = (typeof AI_RUN_STATUSES)[number];

/** What the owner decided about a dish of an import's draft (ADR-078). */
export const IMPORT_DISH_DECISIONS = ['pending', 'accepted', 'left_out'] as const;
export type ImportDishDecision = (typeof IMPORT_DISH_DECISIONS)[number];

export const SESSION_STATUSES = ['open', 'bill_requested', 'closed', 'abandoned'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export const PARTICIPANT_ROLES = ['host', 'guest'] as const;
export type ParticipantRole = (typeof PARTICIPANT_ROLES)[number];

export const PARTICIPANT_STATUSES = ['active', 'left', 'removed', 'pending_approval'] as const;
export type ParticipantStatus = (typeof PARTICIPANT_STATUSES)[number];

export const SESSION_ITEM_STATUSES = [
  'draft',
  'pending_approval',
  'accepted',
  'preparing',
  'ready',
  'served',
  'rejected',
  'voided',
  'removed',
] as const;
export type SessionItemStatus = (typeof SESSION_ITEM_STATUSES)[number];

export const ROUND_STATUSES = [
  'pending_approval',
  'accepted',
  'partially_accepted',
  'rejected',
] as const;
export type RoundStatus = (typeof ROUND_STATUSES)[number];

export const WAITER_CALL_TYPES = [
  'call_waiter',
  'request_bill',
  'water',
  'allergy_help',
  'other',
] as const;
export type WaiterCallType = (typeof WAITER_CALL_TYPES)[number];

export const WAITER_CALL_STATUSES = ['open', 'acknowledged', 'resolved', 'cancelled'] as const;
export type WaiterCallStatus = (typeof WAITER_CALL_STATUSES)[number];

export const PAYMENT_METHODS = [
  'cash_usd',
  'cash_lbp',
  'card',
  'whish',
  'omt',
  'bank_transfer',
  'other',
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const DISCOUNT_SCOPES = ['item', 'participant', 'bill'] as const;
export type DiscountScope = (typeof DISCOUNT_SCOPES)[number];

export const DISCOUNT_TYPES = ['percent', 'amount'] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];

export const SPLIT_MODES = ['by_person', 'equal', 'custom'] as const;
export type SplitMode = (typeof SPLIT_MODES)[number];

export const CHAT_ROLES = ['user', 'assistant'] as const;
export type ChatRole = (typeof CHAT_ROLES)[number];

export const CHAT_INTENTS = [
  'ingredients',
  'allergen',
  'diet',
  'recommendation',
  'price',
  'substitution',
  'availability',
  'restaurant_info',
  'ordering_help',
  'off_topic',
  'other',
] as const;
export type ChatIntent = (typeof CHAT_INTENTS)[number];

export const ANSWER_STATUSES = [
  'answered',
  'deferred_to_staff',
  'data_missing',
  'refused',
  'error',
] as const;
export type AnswerStatus = (typeof ANSWER_STATUSES)[number];

export const PLAN_CODES = ['free', 'pro', 'bundle'] as const;
export type PlanCode = (typeof PLAN_CODES)[number];

export const SUBSCRIPTION_STATUSES = ['active', 'grace', 'expired', 'suspended'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const ACTOR_TYPES = ['user', 'staff_device', 'diner', 'system', 'super_admin'] as const;
export type ActorType = (typeof ACTOR_TYPES)[number];

/** `organization.status` (DATA_MODEL §2); plain text in the database, checked there. */
export const ORGANIZATION_STATUSES = ['active', 'suspended'] as const;
export type OrganizationStatus = (typeof ORGANIZATION_STATUSES)[number];
