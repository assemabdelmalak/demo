import { type FieldValues, type ResolverOptions } from 'react-hook-form';
import { describe, expect, it } from 'vitest';

import {
  applyMemberChange,
  canManageDevices,
  canWithdraw,
  deviceResolver,
  forgetDevice,
  invitableRoles,
  inviteResolver,
  memberAbilities,
  memberInput,
  memberResolver,
  memberToForm,
  minutesFrom,
  parseRememberedDevice,
  pendingInvitations,
  pinResolver,
  pinState,
  readRememberedDevice,
  REMEMBERED_DEVICE_KEY,
  rememberDevice,
  shownName,
  sortDevices,
  sortMembers,
  type StaffDevice,
  switchDestination,
  switchProblem,
  type TeamCaller,
  type TeamMember,
} from './team';

const ORG = '00000000-0000-4000-8000-000000000001';
const OWNER: TeamCaller = {
  userId: '10000000-0000-4000-8000-000000000001',
  organizationId: ORG,
  role: 'owner',
};
const MANAGER: TeamCaller = {
  userId: '10000000-0000-4000-8000-000000000002',
  organizationId: ORG,
  role: 'manager',
};

let next = 10;
function member(overrides: Partial<TeamMember> = {}): TeamMember {
  next += 1;
  return {
    id: `20000000-0000-4000-8000-0000000000${next}`,
    userId: `30000000-0000-4000-8000-0000000000${next}`,
    name: 'Rami Haddad',
    email: `m${next}@example.com`,
    role: 'staff',
    displayName: null,
    hasPin: false,
    pinDisabled: false,
    createdAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

function options<F extends FieldValues>(): ResolverOptions<F> {
  return { fields: {}, shouldUseNativeValidation: false };
}

/** The error types a resolver sets, by dotted path; the values it passes on when valid. */
async function resolve<F extends object>(
  resolver: (values: F, context: unknown, options: ResolverOptions<F>) => unknown,
  values: F,
): Promise<{ errors: Record<string, string>; values: unknown }> {
  const result = (await resolver(values, undefined, options<F>())) as {
    errors: Record<string, unknown>;
    values: unknown;
  };
  const found: Record<string, string> = {};
  const walk = (node: unknown, path: string) => {
    if (!node || typeof node !== 'object') return;
    const { type } = node as { type?: unknown };
    if (typeof type === 'string') found[path] = type;
    for (const [key, child] of Object.entries(node)) {
      if (key !== 'ref' && key !== 'type' && key !== 'message') {
        walk(child, path ? `${path}.${key}` : key);
      }
    }
  };
  walk(result.errors, '');
  return { errors: found, values: result.values };
}

describe('members', () => {
  it('shows the display name when set, else the account name', () => {
    expect(shownName({ name: 'Rami Haddad', displayName: null })).toBe('Rami Haddad');
    expect(shownName({ name: 'Rami Haddad', displayName: 'Rami' })).toBe('Rami');
  });

  it('sorts by role, then by the shown name', () => {
    const sorted = sortMembers(
      [
        member({ role: 'kitchen', name: 'Aya' }),
        member({ role: 'staff', name: 'Zein' }),
        member({ role: 'staff', name: 'Badr', displayName: 'Ali' }),
        member({ role: 'owner', name: 'Nour' }),
        member({ role: 'manager', name: 'Hadi' }),
      ],
      'en',
    );
    expect(sorted.map(shownName)).toEqual(['Nour', 'Hadi', 'Ali', 'Zein', 'Aya']);
  });

  it('tells the PIN state only for staff and kitchen', () => {
    expect(pinState(member({ role: 'manager', hasPin: true }))).toBe('notUsed');
    expect(pinState(member({ role: 'staff' }))).toBe('none');
    expect(pinState(member({ role: 'kitchen', hasPin: true }))).toBe('set');
    expect(pinState(member({ role: 'staff', hasPin: false, pinDisabled: true }))).toBe('disabled');
  });

  it('lets an owner manage managers, staff and kitchen, but not owners or themselves', () => {
    expect(memberAbilities(OWNER, member({ role: 'manager' }))).toEqual({
      edit: true,
      remove: true,
      pin: false,
      roles: ['manager', 'staff', 'kitchen'],
    });
    expect(memberAbilities(OWNER, member({ role: 'staff' }))).toEqual({
      edit: true,
      remove: true,
      pin: true,
      roles: ['manager', 'staff', 'kitchen'],
    });
    expect(memberAbilities(OWNER, member({ role: 'owner' })).edit).toBe(false);
    expect(memberAbilities(OWNER, member({ role: 'owner', userId: OWNER.userId })).edit).toBe(
      false,
    );
  });

  it('lets a manager manage staff and kitchen only, and never promote to manager', () => {
    expect(memberAbilities(MANAGER, member({ role: 'kitchen' }))).toEqual({
      edit: true,
      remove: true,
      pin: true,
      roles: ['staff', 'kitchen'],
    });
    expect(memberAbilities(MANAGER, member({ role: 'manager' })).edit).toBe(false);
    expect(memberAbilities(MANAGER, member({ role: 'manager', userId: MANAGER.userId })).edit).toBe(
      false,
    );
  });

  it('knows who may invite whom and manage tablets', () => {
    expect(invitableRoles(OWNER)).toEqual(['manager', 'staff', 'kitchen']);
    expect(invitableRoles(MANAGER)).toEqual(['staff', 'kitchen']);
    expect(invitableRoles({ ...OWNER, role: 'staff' })).toEqual([]);
    expect(canManageDevices(OWNER)).toBe(true);
    expect(canManageDevices(MANAGER)).toBe(true);
    expect(canManageDevices({ ...OWNER, role: 'kitchen' })).toBe(false);
  });

  it('applies a saved change to one member only', () => {
    const a = member();
    const b = member();
    const changed = applyMemberChange([a, b], b.id, {
      role: 'kitchen',
      displayName: 'Chef',
      hasPin: false,
      pinDisabled: false,
    });
    expect(changed[0]).toBe(a);
    expect(changed[1]).toMatchObject({ role: 'kitchen', displayName: 'Chef', id: b.id });
  });
});

describe('invitations', () => {
  const now = new Date('2026-12-10T12:00:00.000Z');

  it('keeps pending, unexpired invitations with one of our roles, newest expiry first', () => {
    const shown = pendingInvitations(
      [
        {
          id: 'a',
          email: 'a@example.com',
          role: 'staff',
          status: 'pending',
          expiresAt: '2026-12-12T12:00:00.000Z',
        },
        {
          id: 'b',
          email: 'b@example.com',
          role: 'kitchen',
          status: 'pending',
          expiresAt: new Date('2026-12-15T12:00:00.000Z'),
        },
        {
          id: 'c',
          email: 'c@example.com',
          role: 'staff',
          status: 'accepted',
          expiresAt: '2026-12-15T12:00:00.000Z',
        },
        {
          id: 'd',
          email: 'd@example.com',
          role: 'staff',
          status: 'pending',
          expiresAt: '2026-12-09T12:00:00.000Z',
        },
        {
          id: 'e',
          email: 'e@example.com',
          role: 'owner',
          status: 'pending',
          expiresAt: '2026-12-15T12:00:00.000Z',
        },
        { id: 'f', email: 'f@example.com', role: null, status: 'pending', expiresAt: 'not a date' },
      ],
      now,
    );
    expect(shown.map((invitation) => invitation.id)).toEqual(['b', 'a']);
    expect(shown[0]?.expiresAt).toBe('2026-12-15T12:00:00.000Z');
  });

  it('lets only someone who may invite that role withdraw it', () => {
    expect(canWithdraw(OWNER, { role: 'manager' })).toBe(true);
    expect(canWithdraw(MANAGER, { role: 'manager' })).toBe(false);
    expect(canWithdraw(MANAGER, { role: 'staff' })).toBe(true);
  });
});

describe('forms', () => {
  it('checks an invitation as the API does', async () => {
    expect(
      (await resolve(inviteResolver, { email: 'new@example.com', role: 'staff' })).errors,
    ).toEqual({});
    expect((await resolve(inviteResolver, { email: 'nope', role: 'staff' })).errors).toEqual({
      email: 'invalid_format',
    });
  });

  it('turns an empty name into none and refuses a two-line or long one', async () => {
    const valid = await resolve(memberResolver, { role: 'staff', displayName: '  ' });
    expect(valid.errors).toEqual({});
    expect(valid.values).toEqual({ role: 'staff', displayName: null });
    expect((await resolve(memberResolver, { role: 'staff', displayName: 'a\nb' })).errors).toEqual({
      displayName: 'invalid_format',
    });
    expect(
      (await resolve(memberResolver, { role: 'staff', displayName: 'x'.repeat(61) })).errors,
    ).toEqual({ displayName: 'too_big' });
  });

  it('sends only what changed', () => {
    const rami = member({ role: 'staff', displayName: 'Rami' });
    expect(memberToForm(rami)).toEqual({ role: 'staff', displayName: 'Rami' });
    expect(memberInput(rami, { role: 'staff', displayName: 'Rami' })).toBeNull();
    expect(memberInput(rami, { role: 'kitchen', displayName: 'Rami' })).toEqual({
      role: 'kitchen',
    });
    expect(memberInput(rami, { role: 'staff', displayName: null })).toEqual({ displayName: null });
    expect(memberInput(rami, { role: 'owner', displayName: 'Rami' })).toBeNull();
  });

  it('checks a PIN for shape and strength, reading Arabic digits as Western', async () => {
    const arabic = await resolve(pinResolver, { pin: ' ٤٨٢٧ ' });
    expect(arabic.errors).toEqual({});
    expect(arabic.values).toEqual({ pin: '4827' });
    expect((await resolve(pinResolver, { pin: '12' })).errors).toEqual({ pin: 'invalid_format' });
    expect((await resolve(pinResolver, { pin: '1234' })).errors).toEqual({ pin: 'custom' });
    expect((await resolve(pinResolver, { pin: '0000' })).errors).toEqual({ pin: 'custom' });
  });

  it('needs a tablet name', async () => {
    expect((await resolve(deviceResolver, { name: 'Bar tablet' })).errors).toEqual({});
    expect((await resolve(deviceResolver, { name: ' ' })).errors).toEqual({ name: 'too_small' });
  });
});

describe('the remembered tablet', () => {
  const device = {
    id: '40000000-0000-4000-8000-000000000001',
    name: 'Bar tablet',
    restaurantId: '50000000-0000-4000-8000-000000000001',
  };

  function memoryStore() {
    const values = new Map<string, string>();
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
    };
  }

  it('remembers, reads back and forgets a tablet', () => {
    const storage = memoryStore();
    expect(readRememberedDevice(storage)).toBeNull();
    rememberDevice(device, storage);
    expect(readRememberedDevice(storage)).toEqual(device);
    forgetDevice(storage);
    expect(storage.getItem(REMEMBERED_DEVICE_KEY)).toBeNull();
  });

  it('treats anything malformed as nothing remembered', () => {
    expect(parseRememberedDevice(null)).toBeNull();
    expect(parseRememberedDevice('{')).toBeNull();
    expect(parseRememberedDevice('"text"')).toBeNull();
    expect(parseRememberedDevice(JSON.stringify({ ...device, id: 'not-a-uuid' }))).toBeNull();
    expect(parseRememberedDevice(JSON.stringify({ ...device, name: 7 }))).toEqual({
      ...device,
      name: '',
    });
  });

  it('survives storage that throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readRememberedDevice(broken)).toBeNull();
    expect(() => {
      rememberDevice(device, broken);
      forgetDevice(broken);
    }).not.toThrow();
  });

  it('lists removed tablets last, newest first otherwise', () => {
    const tablet = (id: string, createdAt: string, revokedAt: string | null): StaffDevice => ({
      id,
      restaurantId: device.restaurantId,
      name: id,
      lastSeenAt: null,
      revokedAt,
      createdAt,
    });
    const sorted = sortDevices([
      tablet('old', '2026-12-01T00:00:00.000Z', null),
      tablet('gone', '2026-12-09T00:00:00.000Z', '2026-12-10T00:00:00.000Z'),
      tablet('new', '2026-12-05T00:00:00.000Z', null),
    ]);
    expect(sorted.map((d) => d.id)).toEqual(['new', 'old', 'gone']);
  });
});

describe('the PIN switch', () => {
  it('reads each refusal the API gives', () => {
    expect(switchProblem(null, null)).toEqual({ kind: 'network' });
    expect(switchProblem(403, { code: 'FORBIDDEN' })).toEqual({ kind: 'refused' });
    expect(switchProblem(403, { code: 'DEVICE_REVOKED' })).toEqual({ kind: 'revoked' });
    expect(switchProblem(429, { code: 'PIN_LOCKED', retryAfter: 300, pinDisabled: false })).toEqual(
      {
        kind: 'locked',
        retryAfterSeconds: 300,
        pinDisabled: false,
      },
    );
    expect(switchProblem(429, { code: 'PIN_LOCKED', pinDisabled: true })).toEqual({
      kind: 'locked',
      retryAfterSeconds: null,
      pinDisabled: true,
    });
    expect(switchProblem(429, { code: 'RATE_LIMITED' }, '90')).toEqual({
      kind: 'slowDown',
      retryAfterSeconds: 90,
    });
    expect(switchProblem(429, 'not json', 'soon')).toEqual({
      kind: 'slowDown',
      retryAfterSeconds: null,
    });
    expect(switchProblem(503, { code: 'SERVICE_UNAVAILABLE' })).toEqual({ kind: 'unavailable' });
    expect(switchProblem(400, { code: 'VALIDATION_FAILED' })).toEqual({ kind: 'other' });
  });

  it('rounds a wait up to whole minutes and sends each role to its screen', () => {
    expect(minutesFrom(1)).toBe(1);
    expect(minutesFrom(60)).toBe(1);
    expect(minutesFrom(61)).toBe(2);
    expect(switchDestination('kitchen')).toBe('/kitchen');
    expect(switchDestination('staff')).toBe('/floor');
  });
});
