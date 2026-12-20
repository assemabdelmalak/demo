import {
  type ItemShareInput,
  type SessionItemView,
  type SessionState,
  sessionItemRemovedResultSchema,
  sessionItemResultSchema,
} from '@radd/shared';
import { type OrderLineRequest, type PricedOrderLine } from '@radd/shared/ordering/order-line';

import { draftProblem } from './dish-order';
import { orderRequestId } from './order-request-id';
import { shareProblem } from './share-draft';
import { type DraftAnswer, type ShareAnswer, type TableOrderHandle } from './table-order';

/**
 * The phone's draft-item calls (P4-T05.b, ADR-062, API §3) and the handle the dish sheet adds
 * through (`tableOrder`). Loaded with the rest of the table's code, only at a table (ADR-061).
 *
 * Every call carries the participant token and the device cookie as cookies and an
 * `Idempotency-Key`. Each answer names the session's version after the change; the change is laid
 * over the table's state (`optimistic`) until the state reaches that version, so the phone shows
 * it at once even when the table's event comes later.
 */

type FetchImpl = typeof fetch;

const JSON_HEADERS = { accept: 'application/json', 'content-type': 'application/json' };

/** A change the store shows until the server's version reaches it (`SessionStore.optimistic`). */
export interface Overlay {
  confirm(version: number): void;
  cancel(): void;
}

export type Optimistic = (apply: (state: SessionState) => SessionState) => Overlay;

/** The state with `item` in it, in place of the line with its ID. */
export function withItem(state: SessionState, item: SessionItemView): SessionState {
  return { ...state, items: [...state.items.filter((entry) => entry.id !== item.id), item] };
}

export function withoutItem(state: SessionState, itemId: string): SessionState {
  return { ...state, items: state.items.filter((entry) => entry.id !== itemId) };
}

/** A draft as an edit leaves it: the new choices and the phone's own price for them. */
export function editedItem(item: SessionItemView, line: PricedOrderLine): SessionItemView {
  return {
    ...item,
    variantId: line.variantId,
    quantity: line.quantity,
    optionIds: line.optionIds,
    removedIngredientIds: line.removedIngredientIds,
    note: line.note,
    unitPriceMinor: line.unitPriceMinor,
    optionsPriceMinor: line.optionsPriceMinor,
    lineTotalMinor: line.lineTotalMinor,
    variantName: line.variantName,
    optionsSnapshot: line.options,
    removedIngredients: line.removedIngredients,
  };
}

function fields(request: OrderLineRequest) {
  return {
    variantId: request.variantId,
    quantity: request.quantity,
    optionIds: request.optionIds,
    removedIngredientIds: request.removedIngredientIds,
    note: request.note === null || request.note.trim() === '' ? null : request.note,
  };
}

async function problemCode(res: Response): Promise<string | null> {
  try {
    const parsed = (await res.json()) as { code?: unknown };
    return typeof parsed.code === 'string' ? parsed.code : null;
  } catch {
    return null;
  }
}

type Sent<T, P> = { ok: true; value: T } | { ok: false; answer: { ok: false; problem: P } };

async function send<T, P extends string>(
  fetchImpl: FetchImpl,
  url: string,
  init: RequestInit,
  read: (json: unknown) => T | null,
  problemOf: (status: number, code: string | null) => P,
): Promise<Sent<T, P | 'FAILED'>> {
  try {
    const res = await fetchImpl(url, { credentials: 'include', cache: 'no-store', ...init });
    if (!res.ok) {
      return {
        ok: false,
        answer: { ok: false, problem: problemOf(res.status, await problemCode(res)) },
      };
    }
    const value = read(await res.json());
    return value === null
      ? { ok: false, answer: { ok: false, problem: 'FAILED' } }
      : { ok: true, value };
  } catch {
    return { ok: false, answer: { ok: false, problem: 'FAILED' } };
  }
}

export interface DraftHandleOptions {
  apiUrl: string;
  sessionId: string;
  /** The table's state as the phone shows it now. */
  state: SessionState | null;
  optimistic: Optimistic;
  fetchImpl?: FetchImpl;
  /** A fresh `Idempotency-Key` for an edit or a removal. */
  newKey?: () => string;
}

/** The handle the dish sheet adds, edits and removes one's own drafts through. */
export function draftHandle({
  apiUrl,
  sessionId,
  state,
  optimistic,
  fetchImpl = fetch,
  newKey = () => orderRequestId(),
}: DraftHandleOptions): TableOrderHandle {
  const items = `${apiUrl}/v1/public/sessions/${encodeURIComponent(sessionId)}/items`;
  const readItem = (json: unknown) => {
    const parsed = sessionItemResultSchema.safeParse(json);
    return parsed.success ? parsed.data : null;
  };

  return {
    state,

    async add(request, _line, key): Promise<DraftAnswer> {
      const sent = await send(
        fetchImpl,
        items,
        {
          method: 'POST',
          headers: { ...JSON_HEADERS, 'idempotency-key': key },
          body: JSON.stringify({ menuItemId: request.menuItemId, ...fields(request) }),
        },
        readItem,
        draftProblem,
      );
      if (!sent.ok) return sent.answer;
      // Shown now, whether or not the table's event has come yet.
      optimistic((current) => withItem(current, sent.value.item)).confirm(
        sent.value.session.version,
      );
      return { ok: true };
    },

    async edit(itemId, request, line): Promise<DraftAnswer> {
      const before = state?.items.find((item) => item.id === itemId);
      if (!before) return { ok: false, problem: 'ITEM_NOT_DRAFT' };
      const shown = optimistic((current) => {
        const item = current.items.find((entry) => entry.id === itemId);
        return item ? withItem(current, editedItem(item, line)) : current;
      });
      const sent = await send(
        fetchImpl,
        `${items}/${encodeURIComponent(itemId)}`,
        {
          method: 'PATCH',
          headers: { ...JSON_HEADERS, 'idempotency-key': newKey() },
          body: JSON.stringify(fields(request)),
        },
        readItem,
        draftProblem,
      );
      if (!sent.ok) {
        shown.cancel();
        return sent.answer;
      }
      shown.cancel();
      optimistic((current) => withItem(current, sent.value.item)).confirm(
        sent.value.session.version,
      );
      return { ok: true };
    },

    async remove(itemId): Promise<DraftAnswer> {
      const shown = optimistic((current) => withoutItem(current, itemId));
      const sent = await send(
        fetchImpl,
        `${items}/${encodeURIComponent(itemId)}`,
        { method: 'DELETE', headers: { accept: 'application/json', 'idempotency-key': newKey() } },
        (json) => {
          const parsed = sessionItemRemovedResultSchema.safeParse(json);
          return parsed.success ? parsed.data : null;
        },
        draftProblem,
      );
      if (!sent.ok) {
        shown.cancel();
        return sent.answer;
      }
      shown.confirm(sent.value.session.version);
      return { ok: true };
    },

    async share(itemId, shares: ItemShareInput[]): Promise<ShareAnswer> {
      const shown = optimistic((current) => {
        const item = current.items.find((entry) => entry.id === itemId);
        return item ? withItem(current, { ...item, shares }) : current;
      });
      const sent = await send(
        fetchImpl,
        `${items}/${encodeURIComponent(itemId)}/shares`,
        {
          method: 'PUT',
          headers: { ...JSON_HEADERS, 'idempotency-key': newKey() },
          body: JSON.stringify({ shares }),
        },
        readItem,
        shareProblem,
      );
      shown.cancel();
      if (!sent.ok) return sent.answer;
      // The server's split (sorted and reduced) replaces the phone's guess.
      optimistic((current) => withItem(current, sent.value.item)).confirm(
        sent.value.session.version,
      );
      return { ok: true };
    },
  };
}
