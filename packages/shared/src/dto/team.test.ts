import { describe, expect, it } from 'vitest';

import { invitationParamsSchema } from './invitations.js';
import { memberChangeSchema, updateMemberSchema } from './organizations.js';
import { deviceMembersSchema } from './staff.js';

describe('team management DTOs (ADR-044)', () => {
  it('takes a role, a name or both, never owner, and null clears the name', () => {
    expect(updateMemberSchema.parse({ role: 'kitchen' })).toEqual({ role: 'kitchen' });
    expect(updateMemberSchema.parse({ displayName: '  Chef Rami ' })).toEqual({
      displayName: 'Chef Rami',
    });
    expect(updateMemberSchema.parse({ displayName: null })).toEqual({ displayName: null });
    expect(updateMemberSchema.safeParse({}).success).toBe(false);
    expect(updateMemberSchema.safeParse({ role: 'owner' }).success).toBe(false);
    expect(updateMemberSchema.safeParse({ role: 'staff', pinHash: 'x' }).success).toBe(false);
    expect(updateMemberSchema.safeParse({ displayName: 'a\nb' }).success).toBe(false);
    expect(updateMemberSchema.safeParse({ displayName: 'x'.repeat(61) }).success).toBe(false);
  });

  it('answers a change with the role, name and PIN state only', () => {
    const change = { role: 'staff', displayName: null, hasPin: true, pinDisabled: false };
    expect(memberChangeSchema.parse(change)).toEqual(change);
  });

  it('lists device members without email or user IDs', () => {
    const id = '0199f2a4-5b6c-7d8e-9f01-23456789abcd';
    const parsed = deviceMembersSchema.parse({
      device: { id, name: 'Bar tablet', restaurantId: id },
      members: [{ id, name: 'Sami', role: 'staff', pinDisabled: false, email: 'x@y.z' }],
    });
    expect(parsed.members[0]).toEqual({ id, name: 'Sami', role: 'staff', pinDisabled: false });
  });

  it('needs a UUID to withdraw an invitation', () => {
    expect(invitationParamsSchema.safeParse({ id: 'nope' }).success).toBe(false);
  });
});
