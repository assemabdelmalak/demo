/**
 * Stable error codes for RFC 9457 problem responses (API §1). Clients branch on `code`,
 * never on `title` or `detail`, so codes are never renamed once shipped.
 */
export const ERROR_CATALOGUE = {
  // Generic HTTP conditions
  BAD_REQUEST: { status: 400, title: 'Bad request' },
  VALIDATION_FAILED: { status: 400, title: 'Validation failed' },
  UNAUTHENTICATED: { status: 401, title: 'Authentication required' },
  FORBIDDEN: { status: 403, title: 'Forbidden' },
  NOT_FOUND: { status: 404, title: 'Not found' },
  METHOD_NOT_ALLOWED: { status: 405, title: 'Method not allowed' },
  CONFLICT: { status: 409, title: 'Conflict' },
  GONE: { status: 410, title: 'Gone' },
  PAYLOAD_TOO_LARGE: { status: 413, title: 'Payload too large' },
  URI_TOO_LONG: { status: 414, title: 'URI too long' },
  UNSUPPORTED_MEDIA_TYPE: { status: 415, title: 'Unsupported media type' },
  RATE_LIMITED: { status: 429, title: 'Too many requests' },
  INTERNAL: { status: 500, title: 'Internal error' },
  SERVICE_UNAVAILABLE: { status: 503, title: 'Service unavailable' },

  // Idempotency (ADR-015)
  IDEMPOTENCY_KEY_REQUIRED: { status: 400, title: 'Idempotency-Key header required' },
  IDEMPOTENCY_IN_PROGRESS: {
    status: 409,
    title: 'A request with this Idempotency-Key is in progress',
  },
  IDEMPOTENCY_MISMATCH: { status: 422, title: 'Idempotency-Key reused with a different request' },

  // Domain
  ITEM_UNAVAILABLE: { status: 409, title: 'Item unavailable' },
  TABLE_NOT_FOUND: { status: 404, title: 'Table not found' },
  TABLE_INACTIVE: { status: 410, title: 'Table inactive' },
  ORDERING_DISABLED: { status: 409, title: 'Ordering is disabled' },
  PRICE_CHANGED: { status: 409, title: 'Prices changed' },
  SESSION_CLOSED: { status: 410, title: 'Session closed' },

  // Accounts and organisations (P1-T04)
  EMAIL_NOT_VERIFIED: { status: 403, title: 'Email address not verified' },
  NOT_A_MEMBER: { status: 403, title: 'Not a member of this organisation' },
  ORG_SUSPENDED: { status: 403, title: 'Organisation suspended' },
  ORG_LIMIT_REACHED: { status: 409, title: 'Organisation limit reached' },
  ALREADY_A_MEMBER: { status: 409, title: 'Already a member of this organisation' },

  // Super admin, staff devices and PIN sessions (P1-T06)
  TWO_FACTOR_REQUIRED: { status: 403, title: 'A recent two-factor check is required' },
  DEVICE_REVOKED: { status: 403, title: 'This device has been revoked' },
  PIN_LOCKED: { status: 429, title: 'PIN temporarily locked' },

  // Restaurant settings (P2-T01, ADR-037)
  SLUG_TAKEN: { status: 409, title: 'This web address is already taken' },
  SLUG_LOCKED: { status: 409, title: 'The web address has already been changed once' },

  // Uploads (P2-T02, ADR-040)
  /** Carries `reason`, one of `UPLOAD_REJECTION_REASONS`. */
  UPLOAD_REJECTED: { status: 422, title: 'Upload rejected' },
  ASSET_NOT_READY: { status: 409, title: 'This file is not ready yet' },

  // Menu (P2-T03, ADR-038)
  CATEGORY_NOT_EMPTY: { status: 409, title: 'This category still has dishes' },
  ORDER_OUT_OF_DATE: { status: 409, title: 'The list has changed; reload it and try again' },
  /** A confirmation named allergens that are no longer the option's (P2-T05). */
  ALLERGENS_OUT_OF_DATE: {
    status: 409,
    title: 'The allergens have changed; check them again before confirming',
  },

  // Allergen confirmation of a dish (P2-T07, ADR-039)
  /** The dish's recipe or statuses changed since the screen that asked to confirm was loaded. */
  ALLERGENS_CHANGED: {
    status: 409,
    title: 'This dish changed since you checked it; check its allergens again',
  },
  /** Fewer than all 14 statuses were chosen explicitly (ALLERGEN_SAFETY §3.3). */
  ALLERGENS_INCOMPLETE: {
    status: 409,
    title: 'Choose a status for all 14 allergens before confirming',
  },

  // Publishing (P2-T08, ADR-041)
  /** No visible dish in a visible category: diners would scan a QR code into nothing. */
  MENU_EMPTY: { status: 409, title: 'Add a visible dish before publishing the menu' },
  /** The draft is what diners already see: a publish would add a version and change nothing. */
  NOTHING_TO_PUBLISH: { status: 409, title: 'Nothing has changed since the last publish' },
  /** A preview link older than its hour, cancelled, or one that never existed. */
  PREVIEW_EXPIRED: { status: 404, title: 'This preview link has expired or was cancelled' },
  /** Every open preview link is a way into the draft; a restaurant keeps a few at a time. */
  PREVIEW_LIMIT: { status: 409, title: 'Cancel an open preview link before making another' },

  // Tables and QR codes (P2-T10, ADR-043)
  /** Another live table of the restaurant already has this label. */
  TABLE_LABEL_TAKEN: { status: 409, title: 'Another table already has this name' },
  /** Diners are seated: the table cannot be deleted or deactivated until the session closes. */
  TABLE_HAS_LIVE_SESSION: { status: 409, title: 'This table has an open session' },

  // Diner analytics (P3-T07.a, ADR-056)
  /** A diner route that counts per device was called without a genuine `rm_dev` cookie. */
  DEVICE_REQUIRED: { status: 401, title: 'A device cookie is required' },

  // Table sessions (P4-T02.a, ADR-059)
  /** No participant token, or one that is forged, expired or another phone's. */
  PARTICIPANT_TOKEN_REQUIRED: { status: 401, title: 'Join the table first' },
  /** The token's person is waiting for the table's yes, left, or was removed or turned away. */
  PARTICIPANT_NOT_ACTIVE: { status: 403, title: 'You are not at this table right now' },
  /** Only the table's host (or staff) may do this. */
  HOST_ONLY: { status: 403, title: 'Only the host of the table can do this' },
  /** The table has as many people as a session allows. */
  SESSION_FULL: { status: 409, title: 'This table is full' },
  /** The person was not waiting to join: already let in, turned away or gone. */
  NOT_PENDING: { status: 409, title: 'This person is no longer waiting to join' },

  // Draft items (P4-T05.a, ADR-062). `ITEM_UNAVAILABLE` and `ORDERING_DISABLED` above serve too.
  /** The size, options or left-out ingredients break the dish's rules; carries `issues`. */
  OPTION_RULES: { status: 422, title: 'These choices do not fit this dish' },
  /** The dish or its category is outside its hours now. */
  SCHEDULE_CLOSED: { status: 409, title: 'This dish is not served at this time' },
  /** Quantity outside 1 to 20. */
  QTY_RANGE: { status: 422, title: 'Quantity must be between 1 and 20' },
  /** A note over 140 characters. */
  NOTE_TOO_LONG: { status: 422, title: 'The note is too long' },
  /** The table asked for the bill (or the session ended): nothing more can be added or changed. */
  SESSION_NOT_OPEN: { status: 409, title: 'This table is no longer taking orders' },
  /** Only the person whose line it is may change it (staff come with P4-T10). */
  NOT_ITEM_OWNER: { status: 403, title: 'This line belongs to someone else' },
  /** The line was already sent: it can no longer be changed from the phone. */
  ITEM_NOT_DRAFT: { status: 409, title: 'This line was already sent' },
  /** A line can only move to someone active at the same table. */
  MOVE_TARGET_INVALID: { status: 409, title: 'That person is not at this table' },

  // Shared lines (P4-T06, ADR-062; GROUP_ORDERING §5.2)
  /** A split that leaves out the line's owner: the owner always shares their own line. */
  SHARE_OWNER_REQUIRED: { status: 422, title: 'The person who added the dish must share it' },
  /** A sharer who is not active at this table (gone, waiting, turned away or unknown). */
  SHARE_TARGET_INVALID: { status: 409, title: 'Someone in this split is not at this table' },

  // Rounds (P4-T08.a, ADR-063). `PRICE_CHANGED` and `ITEM_UNAVAILABLE` above serve too.
  /** A send with no drafts in it: nothing of this person's, or nobody ready. */
  NOTHING_TO_SEND: { status: 409, title: 'There is nothing to send' },

  // Each phone on its own (P4-T08.c, ADR-067)
  /**
   * A group action (a host's lock or yes, "I'm ready", sharing a line, sending everyone's, an
   * equal split, "I'll pay for…") at a table where each phone orders on its own.
   */
  GROUP_ORDERING_OFF: { status: 409, title: 'Each person orders on their own at this table' },

  // Staff decisions on rounds (P4-T09.a, ADR-063, ADR-064)
  /** The round is no longer waiting for staff: someone already accepted or turned it down. */
  ROUND_ALREADY_DECIDED: { status: 409, title: 'This order was already decided' },
  /** The decision does not name exactly the round's pending lines: read the floor again. */
  ROUND_OUT_OF_DATE: { status: 409, title: 'This order changed; check it again' },
  /** Only a line waiting for staff can be changed or taken off from the floor. */
  ITEM_NOT_PENDING: { status: 409, title: 'This line is no longer waiting for staff' },
  /** Taking off the round's last pending line: turn the round down instead, with a reason. */
  ROUND_LAST_LINE: {
    status: 409,
    title: 'This is the order’s last line; decline the order instead',
  },

  // Table detail (P4-T09.b, ADR-064; GROUP_ORDERING §3.2, §5.1, §6, E14)
  /** A line turned down, voided or taken off: nothing more can be done with it. */
  ITEM_NOT_LIVE: { status: 409, title: 'This line is no longer on the order' },
  /** Only a line the restaurant took on (accepted or later) can be voided. */
  ITEM_NOT_VOIDABLE: { status: 409, title: 'This line cannot be voided' },
  /** The kitchen started the line: only a manager can void it now. */
  VOID_NEEDS_MANAGER: { status: 403, title: 'Ask a manager to void a dish the kitchen started' },
  /** The table to move to is not free: it has a live session, or is switched off or gone. */
  TABLE_NOT_FREE: { status: 409, title: 'That table is not free' },

  // Kitchen display (P4-T10, ADR-064)
  /**
   * The line is no longer where the kitchen tablet saw it (another tablet, the floor or a void got
   * there first); `currentStatus` says where it is now.
   */
  ITEM_STATUS_CHANGED: { status: 409, title: 'This dish changed on another screen' },
  /** Only a line in the kitchen (accepted, preparing or ready) moves on the kitchen display. */
  ITEM_NOT_IN_KITCHEN: { status: 409, title: 'This dish is not in the kitchen' },
  /** Nothing of the order is left to make: every line is ready, served or off the order. */
  NOTHING_TO_BUMP: { status: 409, title: 'Nothing left to make in this order' },
  /** Only a ready dish is marked served. */
  ITEM_NOT_READY: { status: 409, title: 'This dish is not ready yet' },

  // Waiter calls (P4-T11, ADR-065)
  /** The call was already marked done (or cancelled): nothing more to do with it. */
  CALL_CLOSED: { status: 409, title: 'This call is already done' },

  // The session's life (P4-T12, ADR-065; GROUP_ORDERING §3.1, §3.4)
  /**
   * The person has dishes that were sent (or shares one): the host cannot remove them, and staff
   * move those dishes to someone else first.
   */
  PARTICIPANT_HAS_ITEMS: { status: 409, title: 'This person still has dishes on the order' },
  /** An order still waits for staff: accept or decline it before closing the table. */
  ROUNDS_PENDING: { status: 409, title: 'An order is still waiting for a decision' },
  /** A rating before the table was closed: the thank-you screen comes after closing. */
  SESSION_NOT_ENDED: { status: 409, title: 'This table is still open' },

  // The bill (P5-T02.a, ADR-070, ADR-071)
  /** Asking for the bill at a table that sent nothing. */
  NOTHING_TO_BILL: { status: 409, title: 'Nothing was ordered at this table yet' },
  /** A payment was recorded: the split stays as it is unless staff void the payment. */
  SPLIT_LOCKED: { status: 409, title: 'The split cannot change after a payment' },
  /** Custom amounts that do not come to the bill; carries `customLeftMinor` and `totalMinor`. */
  CUSTOM_SPLIT_TOTAL: { status: 422, title: 'These amounts do not add up to the bill' },
  /** A person named for a split or a note is not on this bill; carries `participantIds`. */
  BILL_PERSON_INVALID: { status: 409, title: 'Someone named is not on this bill' },

  // Payments and discounts (P5-T03.a, ADR-072)
  /**
   * A payment for more than someone still has to pay (another payment may have come first);
   * carries `people`, each with `participantId` and the `dueMinor` they have now.
   */
  PAYMENT_OVER_DUE: { status: 409, title: 'This is more than what is left to pay' },
  /**
   * Cash that does not come to the payment and its tip; carries `differenceMinor`: above 0 is still
   * missing, below 0 must be handed back or counted as a tip.
   */
  CASH_MISMATCH: { status: 422, title: 'The cash and the change do not come to this payment' },
  /** The dish or person a discount is for is not on this bill. */
  DISCOUNT_TARGET_INVALID: { status: 409, title: 'This discount is for something not on the bill' },

  // Closing the table (P5-T04.a, ADR-073)
  /**
   * Somebody still has to pay, and nobody forced the close; carries `dueMinor`, `currency` and
   * `people`, each with `participantId` and `dueMinor`.
   */
  BALANCE_DUE: { status: 409, title: 'This table still has something to pay' },
  /**
   * Somebody paid above their part (a dish came off after they paid) and staff did not say it was
   * given back; carries `overpaidMinor`, `currency` and `people`, each with `participantId` and
   * `overpaidMinor`.
   */
  MONEY_TO_RETURN: { status: 409, title: 'Someone at this table is owed money back' },

  // Menu import (P6-T02.a, ADR-075, ADR-076)
  /** AI is switched off, for everyone or for this organisation; the menu can be typed by hand. */
  AI_DISABLED: { status: 409, title: 'AI features are switched off' },
  /** The restaurant has an import that is not applied or cancelled yet; carries `importId`. */
  IMPORT_IN_PROGRESS: { status: 409, title: 'Finish or cancel the open import first' },
  /** More pages than one import takes; carries `pages` and `limit`. */
  IMPORT_TOO_MANY_PAGES: { status: 422, title: 'Too many pages for one import' },
  /** More pages than an organisation imports in 24 hours; carries `usedPages` and `limit`. */
  IMPORT_DAILY_LIMIT: { status: 409, title: 'The daily limit of imported pages is reached' },
  /** Only an import that is still open can be cancelled; carries `importStatus`. */
  IMPORT_ENDED: { status: 409, title: 'This import has already ended' },
  /** The pages are still being read, or read again; carries `importStatus`. */
  IMPORT_NOT_READY: { status: 409, title: 'This import is still being read' },
  /** Somebody changed the draft since it was read; carries `version`. */
  DRAFT_OUT_OF_DATE: { status: 409, title: 'This draft changed; reload it and try again' },

  // Translation (P6-T04.a, ADR-079)
  /** One translation at a time for a restaurant; carries `translationId`. */
  TRANSLATION_IN_PROGRESS: { status: 409, title: 'This menu is being translated already' },
  /** The words somebody called right are not the ones on the menu any more. */
  TRANSLATION_OUT_OF_DATE: { status: 409, title: 'These words changed; read them again' },

  // Allergen suggestions (P6-T05, ADR-080)
  /** One run at a time for a restaurant; carries `suggestionId`. */
  SUGGESTIONS_IN_PROGRESS: {
    status: 409,
    title: 'Allergens are being suggested for this menu already',
  },
} as const satisfies Record<string, { status: number; title: string }>;

export type ErrorCode = keyof typeof ERROR_CATALOGUE;

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && Object.hasOwn(ERROR_CATALOGUE, value);
}

export interface ProblemFieldError {
  path: string;
  message: string;
}

/** RFC 9457 body. `requestId` lets support find the request in the logs. */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: ErrorCode;
  detail?: string;
  requestId?: string;
  errors?: ProblemFieldError[];
  [extension: string]: unknown;
}

export interface DomainErrorOptions {
  detail?: string;
  errors?: ProblemFieldError[];
  /** Extra members merged into the problem body, e.g. a price diff for PRICE_CHANGED. */
  extensions?: Record<string, unknown>;
}

/** Members every problem body owns; extensions may not shadow them. */
export const RESERVED_PROBLEM_MEMBERS: ReadonlySet<string> = new Set([
  'type',
  'title',
  'status',
  'code',
  'detail',
  'errors',
  'requestId',
  'instance',
]);

/** Thrown by services; the API maps it to a problem response with the catalogue status. */
export class DomainError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly detail: string | undefined;
  readonly errors: ProblemFieldError[] | undefined;
  readonly extensions: Record<string, unknown> | undefined;

  constructor(code: ErrorCode, options: DomainErrorOptions = {}) {
    super(options.detail ?? ERROR_CATALOGUE[code].title);
    this.name = 'DomainError';
    this.code = code;
    this.status = ERROR_CATALOGUE[code].status;
    this.detail = options.detail;
    this.errors = options.errors;
    // An extension named e.g. `status` (a session status) must never replace the HTTP status or
    // the stable code clients branch on.
    this.extensions = options.extensions
      ? Object.fromEntries(
          Object.entries(options.extensions).filter(([key]) => !RESERVED_PROBLEM_MEMBERS.has(key)),
        )
      : undefined;
  }
}

/** Generic code for a bare HTTP status, used when an error carries no code of its own. */
export function codeForStatus(status: number): ErrorCode {
  switch (status) {
    case 400:
      return 'BAD_REQUEST';
    case 401:
      return 'UNAUTHENTICATED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 405:
      return 'METHOD_NOT_ALLOWED';
    case 409:
      return 'CONFLICT';
    case 410:
      return 'GONE';
    case 413:
      return 'PAYLOAD_TOO_LARGE';
    case 414:
      return 'URI_TOO_LONG';
    case 415:
      return 'UNSUPPORTED_MEDIA_TYPE';
    case 429:
      return 'RATE_LIMITED';
    case 503:
      return 'SERVICE_UNAVAILABLE';
    default:
      return status >= 500 ? 'INTERNAL' : 'BAD_REQUEST';
  }
}
