import { describe, expect, it } from 'vitest';

import { SESSION_ITEM_STATUSES } from '../enums.js';
import {
  staffAddGuestBodySchema,
  staffCanReassign,
  voidItemBodySchema,
  voidPermission,
} from './table-detail.js';

describe('a table’s detail for staff (P4-T09.b)', () => {
  it('lets staff move or share any line still on the order, and nothing else', () => {
    const movable = SESSION_ITEM_STATUSES.filter(staffCanReassign);
    expect(movable).toEqual([
      'draft',
      'pending_approval',
      'accepted',
      'preparing',
      'ready',
      'served',
    ]);
  });

  it('voids a line the restaurant took on: a waiter before the kitchen starts, a manager after', () => {
    expect(
      Object.fromEntries(SESSION_ITEM_STATUSES.map((status) => [status, voidPermission(status)])),
    ).toEqual({
      draft: null,
      pending_approval: null,
      accepted: 'item.void.before_preparing',
      preparing: 'item.void.any',
      ready: 'item.void.any',
      served: 'item.void.any',
      rejected: null,
      voided: null,
      removed: null,
    });
  });

  it('wants a reason to void and a real name for a guest', () => {
    expect(voidItemBodySchema.safeParse({ reason: '   ' }).success).toBe(false);
    expect(voidItemBodySchema.parse({ reason: ' Wrong dish ' })).toEqual({ reason: 'Wrong dish' });
    expect(voidItemBodySchema.safeParse({ reason: 'x'.repeat(141) }).success).toBe(false);
    expect(staffAddGuestBodySchema.parse({ displayName: '  Teta  ' })).toEqual({
      displayName: 'Teta',
    });
    expect(staffAddGuestBodySchema.safeParse({ displayName: '' }).success).toBe(false);
  });
});
