import { describe, expect, it } from 'vitest';

import {
  activeMembership,
  adminLinkFor,
  destinationFor,
  floorLinks,
  homeForRole,
  isActivePath,
  isRestaurantId,
  type Me,
  NAV_ITEMS,
  ONBOARDING_PATH,
  ownerNavItems,
  RESTAURANT_ONBOARDING_PATH,
  restaurantHome,
  restaurantIdFromPath,
  restaurantPath,
  safeNextPath,
  shellForRole,
  signInHref,
  switchRestaurantHref,
  verifyEmailHref,
  withNext,
} from './navigation';

const ORG_A = '0199f2a4-5b6c-7d8e-9f01-23456789abcd';
const ORG_B = '0199f2a4-5b6c-7d8e-9f01-23456789abce';
const RID_A = '0199f2a4-5b6c-7d8e-9f01-0000000000a1';
const RID_B = '0199f2a4-5b6c-7d8e-9f01-0000000000b2';

function me(
  memberships: Me['memberships'],
  activeOrganizationId: string | null = memberships[0]?.organizationId ?? null,
  isSuperAdmin = false,
): Me {
  return {
    user: {
      id: '0199f2a4-5b6c-7d8e-9f01-000000000001',
      name: 'Rana',
      email: 'rana@example.com',
      emailVerified: true,
      twoFactorEnabled: false,
    },
    session: {
      id: '0199f2a4-5b6c-7d8e-9f01-000000000002',
      activeOrganizationId,
      pinSession: false,
      staffDeviceId: null,
      twoFactorVerifiedAt: null,
      createdAt: '2026-11-15T00:00:00.000Z',
    },
    isSuperAdmin,
    memberships,
  };
}

const member = (organizationId: string, role: Me['memberships'][number]['role']) => ({
  organizationId,
  name: `Org ${organizationId.slice(-1)}`,
  slug: 'org',
  role,
});

describe('safeNextPath', () => {
  it('keeps same-site paths with their query and hash', () => {
    expect(safeNextPath('/menu')).toBe('/menu');
    expect(safeNextPath('/accept-invitation/abc?x=1#top')).toBe('/accept-invitation/abc?x=1#top');
  });

  it('refuses anything that could leave the site', () => {
    for (const next of [
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      '\\\\evil.example',
      '/\nevil',
      '/\tevil',
      'javascript:alert(1)',
      'menu',
      '',
      `/${'a'.repeat(2048)}`,
      undefined,
      ['/menu'],
    ]) {
      expect(safeNextPath(next), JSON.stringify(next)).toBeNull();
    }
  });

  it('keeps an encoded control character encoded, which stays on the site', () => {
    expect(safeNextPath('/%0a/evil')).toBe('/%0a/evil');
  });

  it('normalises dot segments without leaving the site', () => {
    expect(safeNextPath('/a/../../menu')).toBe('/menu');
    expect(safeNextPath('/./evil.example')).toBe('/evil.example');
    expect(safeNextPath('/..//evil.example')).toBeNull();
    expect(safeNextPath('/a/..//evil.example')).toBeNull();
  });
});

describe('links that carry next', () => {
  it('encode a valid next and drop an invalid one', () => {
    expect(withNext('/sign-up', '/accept-invitation/1')).toBe(
      '/sign-up?next=%2Faccept-invitation%2F1',
    );
    expect(withNext('/sign-up', '//evil.example')).toBe('/sign-up');
    expect(signInHref('/menu?tab=2')).toBe('/sign-in?next=%2Fmenu%3Ftab%3D2');
    expect(signInHref('/')).toBe('/sign-in');
    expect(verifyEmailHref('a+b@c.co', '/team')).toBe(
      '/verify-email?email=a%2Bb%40c.co&next=%2Fteam',
    );
    expect(verifyEmailHref('a@c.co', null)).toBe('/verify-email?email=a%40c.co');
  });
});

describe('roles and shells', () => {
  it('puts owners and managers in one shell and gives each role its home', () => {
    expect(shellForRole('owner')).toBe('owner');
    expect(shellForRole('manager')).toBe('owner');
    expect(shellForRole('staff')).toBe('staff');
    expect(shellForRole('kitchen')).toBe('kitchen');
    // The root picks an owner's or manager's restaurant (ADR-036).
    expect(homeForRole('owner')).toBe('/');
    expect(homeForRole('manager')).toBe('/');
    expect(homeForRole('staff')).toBe('/floor');
    expect(homeForRole('kitchen')).toBe('/kitchen');
  });

  it('lists the sections of each shell', () => {
    const keys = (shell: keyof typeof NAV_ITEMS) => NAV_ITEMS[shell].map((item) => item.key);
    expect(ownerNavItems(RID_A).map((item) => item.key)).toEqual([
      'menu',
      'allergens',
      'tables',
      'floor',
      'reports',
      'team',
      'insights',
      'settings',
    ]);
    expect(keys('staff')).toEqual(['floor', 'bills']);
    expect(keys('kitchen')).toEqual(['kitchen']);
    expect(keys('admin')).toEqual(['organizations', 'queues']);
    // No two shells share a URL, so a role can never land on another role's page by its link.
    const hrefs = [...Object.values(NAV_ITEMS), ownerNavItems(RID_A)].flatMap((items) =>
      items.map((item) => item.href),
    );
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("puts every owner section under the restaurant's ID", () => {
    expect(ownerNavItems(RID_A).map((item) => item.href)).toEqual([
      `/r/${RID_A}/menu`,
      `/r/${RID_A}/allergens`,
      `/r/${RID_A}/tables`,
      `/r/${RID_A}/floor`,
      `/r/${RID_A}/reports`,
      `/r/${RID_A}/team`,
      `/r/${RID_A}/insights`,
      `/r/${RID_A}/settings`,
    ]);
    expect(restaurantPath(RID_B)).toBe(`/r/${RID_B}/menu`);
  });

  it('marks a section and its sub-pages active, not a page that only shares a prefix', () => {
    expect(isActivePath('/menu', '/menu')).toBe(true);
    expect(isActivePath('/menu/items/1', '/menu')).toBe(true);
    expect(isActivePath('/menus', '/menu')).toBe(false);
  });
});

describe('where a signed-in person goes', () => {
  it('sends someone without an organisation to onboarding', () => {
    expect(destinationFor(me([]))).toBe(ONBOARDING_PATH);
  });

  it('sends members to their role home in the active organisation', () => {
    const both = me([member(ORG_A, 'owner'), member(ORG_B, 'kitchen')], ORG_B);
    expect(activeMembership(both)?.organizationId).toBe(ORG_B);
    expect(destinationFor(both)).toBe('/kitchen');
    expect(destinationFor(me([member(ORG_A, 'staff')]))).toBe('/floor');
  });

  it('falls back to the first membership when none is active', () => {
    expect(activeMembership(me([member(ORG_A, 'manager')], null))?.role).toBe('manager');
  });

  it('honours a safe next, also before onboarding (an invitation link)', () => {
    expect(destinationFor(me([]), '/accept-invitation/1')).toBe('/accept-invitation/1');
    expect(destinationFor(me([member(ORG_A, 'owner')]), '//evil.example')).toBe('/');
    expect(destinationFor(me([member(ORG_A, 'owner')]), '/')).toBe('/');
    expect(destinationFor(me([member(ORG_A, 'owner')]), `/r/${RID_A}/team`)).toBe(
      `/r/${RID_A}/team`,
    );
  });
});

describe('super admins', () => {
  it('go to the admin shell when they belong to no organisation', () => {
    expect(destinationFor(me([], null, true))).toBe('/admin/organizations');
    expect(destinationFor(me([member(ORG_A, 'owner')], ORG_A, true))).toBe('/');
  });

  it('get a link to the admin shell from the other shells only', () => {
    expect(adminLinkFor(me([member(ORG_A, 'owner')], ORG_A, true), 'owner')).toBe(
      '/admin/organizations',
    );
    expect(adminLinkFor(me([], null, true), 'admin')).toBeNull();
    expect(adminLinkFor(me([member(ORG_A, 'owner')]), 'owner')).toBeNull();
  });
});

describe('restaurant scope (ADR-036)', () => {
  it('reads a well-formed restaurant ID from an owner path, in lower case', () => {
    expect(restaurantIdFromPath(`/r/${RID_A}/menu`)).toBe(RID_A);
    expect(restaurantIdFromPath(`/r/${RID_A.toUpperCase()}`)).toBe(RID_A);
    expect(restaurantIdFromPath(`/r/${RID_A}/menu/items/1?x=1`)).toBe(RID_A);
    for (const path of ['/menu', '/r/', '/r/abc/menu', `/x/r/${RID_A}/menu`, `/r/${RID_A}x/menu`]) {
      expect(restaurantIdFromPath(path), path).toBeNull();
    }
    expect(isRestaurantId(RID_B)).toBe(true);
    expect(isRestaurantId(`${RID_B} `)).toBe(false);
  });

  it('keeps the section when switching restaurant, and nothing deeper', () => {
    expect(switchRestaurantHref(`/r/${RID_A}/allergens`, RID_B)).toBe(`/r/${RID_B}/allergens`);
    expect(switchRestaurantHref(`/r/${RID_A}/menu/items/7`, RID_B)).toBe(`/r/${RID_B}/menu`);
    expect(switchRestaurantHref(`/r/${RID_A}`, RID_B)).toBe(`/r/${RID_B}/menu`);
    expect(switchRestaurantHref(`/r/${RID_A}/unknown`, RID_B)).toBe(`/r/${RID_B}/menu`);
    expect(switchRestaurantHref('/floor', RID_B)).toBe(`/r/${RID_B}/menu`);
  });

  it("keeps the floor's links in the shell it is open in", () => {
    const owner = floorLinks(`/r/${RID_A}/floor/sessions/${ORG_A}`, RID_A);
    expect(owner.floor).toBe(`/r/${RID_A}/floor`);
    expect(owner.table(ORG_B)).toBe(`/r/${RID_A}/floor/sessions/${ORG_B}`);
    const staff = floorLinks('/floor', RID_A);
    expect(staff.floor).toBe(`/floor?r=${RID_A}`);
    expect(staff.table(ORG_B)).toBe(`/floor/sessions/${ORG_B}?r=${RID_A}`);
    // A table belongs to its restaurant: the switcher goes back to the other one's floor.
    expect(switchRestaurantHref(`/r/${RID_A}/floor/sessions/${ORG_A}`, RID_B)).toBe(
      `/r/${RID_B}/floor`,
    );
  });

  it('opens the restaurant used last only while the API still lists it', () => {
    const restaurants = [{ id: RID_A }, { id: RID_B }];
    expect(restaurantHome(restaurants, RID_B)).toBe(`/r/${RID_B}/menu`);
    expect(restaurantHome(restaurants, null)).toBe(`/r/${RID_A}/menu`);
    expect(restaurantHome(restaurants, undefined)).toBe(`/r/${RID_A}/menu`);
    // Another organisation's restaurant, or one since removed, is ignored.
    expect(restaurantHome(restaurants, ORG_A)).toBe(`/r/${RID_A}/menu`);
    expect(restaurantHome([{ id: RID_A }], RID_B)).toBe(`/r/${RID_A}/menu`);
  });

  it('sends an organisation without restaurants to "Create your restaurant"', () => {
    expect(restaurantHome([], RID_A)).toBe(RESTAURANT_ONBOARDING_PATH);
  });
});
