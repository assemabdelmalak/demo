import { describe, expect, it, vi } from 'vitest';

import { type MemberRole, uuidv7 } from '@radd/shared';

import { type AuthSession } from '../auth/auth-session';
import { checkStaffHandshake, type StaffHandshakeChecks, staffRoomsFor } from './staff-handshake';

const CONSOLE = 'https://app.radd.test';

function signedIn(overrides: Partial<AuthSession> = {}): AuthSession {
  return {
    sessionId: uuidv7(),
    userId: uuidv7(),
    email: 'a@radd.test',
    emailVerified: true,
    activeOrganizationId: null,
    pinSession: false,
    staffDeviceId: null,
    twoFactorVerifiedAt: null,
    twoFactorEnabled: false,
    createdAt: new Date(),
    ...overrides,
  };
}

const organizationId = uuidv7();
const restaurantId = uuidv7();

function checks(role: MemberRole | null = 'staff', overrides: Partial<StaffHandshakeChecks> = {}) {
  const session = signedIn();
  return {
    session: vi.fn(() => Promise.resolve<AuthSession | undefined>(session)),
    consoleOrigin: CONSOLE,
    allowUser: vi.fn(() => Promise.resolve(true)),
    membership: vi.fn(() => Promise.resolve(role === null ? undefined : { organizationId, role })),
    signedIn: session,
    ...overrides,
  };
}

describe('staffRoomsFor (ADR-060)', () => {
  const actor = (role: MemberRole, pinSession = false) => ({
    kind: 'member' as const,
    userId: uuidv7(),
    organizationId,
    role,
    pinSession,
  });

  it('gives the floor roles both rooms, the kitchen its own, and imports to who may run one', () => {
    expect(staffRoomsFor(actor('owner'))).toEqual(['staff', 'kitchen', 'imports']);
    expect(staffRoomsFor(actor('manager'))).toEqual(['staff', 'kitchen', 'imports']);
    expect(staffRoomsFor(actor('staff'))).toEqual(['staff', 'kitchen']);
    expect(staffRoomsFor(actor('kitchen'))).toEqual(['kitchen']);
    expect(staffRoomsFor(actor('staff', true))).toEqual(['staff', 'kitchen']);
  });
});

describe('checkStaffHandshake (ADR-060)', () => {
  it('accepts a member of the restaurant on the console', async () => {
    const c = checks('kitchen');
    expect(await checkStaffHandshake({ origin: CONSOLE, auth: { restaurantId } }, c)).toEqual({
      ok: true,
      session: c.signedIn,
      restaurantId,
      membership: { organizationId, role: 'kitchen' },
      rooms: ['kitchen'],
    });
    expect(c.allowUser).toHaveBeenCalledWith(c.signedIn.userId);
    expect(c.membership).toHaveBeenCalledWith(restaurantId, c.signedIn);
  });

  it('refuses another site or a malformed handshake before reading the session', async () => {
    const cases = [
      [{ origin: 'https://m.radd.test', auth: { restaurantId } }, 'ORIGIN_NOT_ALLOWED'],
      [{ origin: CONSOLE, auth: undefined }, 'HANDSHAKE_INVALID'],
      [{ origin: CONSOLE, auth: { restaurantId: 'x' } }, 'HANDSHAKE_INVALID'],
      [{ origin: undefined, auth: { restaurantId, token: 't' } }, 'HANDSHAKE_INVALID'],
    ] as const;
    for (const [request, refusal] of cases) {
      const c = checks();
      expect(await checkStaffHandshake(request, c)).toEqual({ ok: false, refusal });
      expect(c.session).not.toHaveBeenCalled();
    }
  });

  it('refuses nobody signed in, a busy member, a stranger, and a failing read', async () => {
    const request = { origin: CONSOLE, auth: { restaurantId } };
    expect(
      await checkStaffHandshake(
        request,
        checks('staff', { session: () => Promise.resolve(undefined) }),
      ),
    ).toEqual({ ok: false, refusal: 'UNAUTHENTICATED' });
    expect(
      await checkStaffHandshake(
        request,
        checks('staff', { allowUser: () => Promise.resolve(false) }),
      ),
    ).toEqual({ ok: false, refusal: 'RATE_LIMITED' });
    expect(await checkStaffHandshake(request, checks(null))).toEqual({
      ok: false,
      refusal: 'RESTAURANT_NOT_FOUND',
    });
    expect(
      await checkStaffHandshake(
        request,
        checks('staff', { session: () => Promise.reject(new Error('db down')) }),
      ),
    ).toEqual({ ok: false, refusal: 'UNAVAILABLE' });
    expect(
      await checkStaffHandshake(
        request,
        checks('staff', { membership: () => Promise.reject(new Error('db down')) }),
      ),
    ).toEqual({ ok: false, refusal: 'UNAVAILABLE' });
  });
});
