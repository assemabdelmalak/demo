import { type components } from '@radd/api-client';
import { type MemberRole } from '@radd/shared';

/**
 * Where people go in the console. Pure, so the server layouts, the sign-in forms and the tests
 * share one answer to "which shell, which home, which links".
 */
export type Me = components['schemas']['MeDto'];
export type Membership = Me['memberships'][number];

/** The signed-in route groups (ARCHITECTURE §apps/console). Owners and managers share one shell. */
export type Shell = 'owner' | 'staff' | 'kitchen' | 'admin';

export const SIGN_IN_PATH = '/sign-in';
export const ONBOARDING_PATH = '/onboarding/organization';
/** Where an owner or manager goes while their organisation has no restaurant (ADR-036). */
export const RESTAURANT_ONBOARDING_PATH = '/onboarding/restaurant';
/**
 * The console's front door. For owners and managers it is also their home: which restaurant they
 * land in needs the API, so the root page decides it (`restaurantHome`).
 */
export const CONSOLE_HOME = '/';
/**
 * Remembers the restaurant last opened, set by proxy.ts on `/r/{id}/…`. A hint only: the root page
 * uses it just when the API still lists that restaurant for the visitor.
 */
export const LAST_RESTAURANT_COOKIE = 'radd_console_restaurant';

const SHELL_BY_ROLE: Readonly<Record<MemberRole, Exclude<Shell, 'admin'>>> = {
  owner: 'owner',
  manager: 'owner',
  staff: 'staff',
  kitchen: 'kitchen',
};

export function shellForRole(role: MemberRole): Exclude<Shell, 'admin'> {
  return SHELL_BY_ROLE[role];
}

/**
 * The owner shell's sections; each lives under one restaurant, `/r/{id}/{section}` (ADR-036). The
 * live floor is there too (P5-T03.c, ADR-072): discounts and voids are for owners and managers.
 * **Reports** is the daily report (P5-T05.b, ADR-074).
 */
export const OWNER_SECTIONS = [
  'menu',
  'allergens',
  'tables',
  'floor',
  'reports',
  'team',
  'insights',
  'settings',
] as const;
export type OwnerSection = (typeof OWNER_SECTIONS)[number];

/** Message keys under `nav`. */
export type NavKey = OwnerSection | 'bills' | 'kitchen' | 'organizations' | 'queues';

export interface NavItem {
  key: NavKey;
  href: string;
}

/** A page of one restaurant in the owner shell. The restaurant is in the URL, never in a cookie. */
export function restaurantPath(restaurantId: string, section: OwnerSection = 'menu'): string {
  return `/r/${restaurantId}/${section}`;
}

const RESTAURANT_PATH = /^\/r\/([^/?#]+)(?:\/([^/?#]+))?/;
// A local check rather than `isUuid` from `@radd/shared`: this file reaches client bundles, and
// the shared package's root would come with it.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isRestaurantId(value: string): boolean {
  return UUID.test(value);
}

/** The restaurant ID in an owner-shell path, if it is a well-formed one. */
export function restaurantIdFromPath(pathname: string): string | null {
  const id = RESTAURANT_PATH.exec(pathname)?.[1];
  return id && isRestaurantId(id) ? id.toLowerCase() : null;
}

function isOwnerSection(value: string | undefined): value is OwnerSection {
  return (OWNER_SECTIONS as readonly string[]).includes(value ?? '');
}

/**
 * The same section in another restaurant, for the switcher: the menu stays the menu. Anything
 * deeper (a dish, later) belongs to the old restaurant, so only the section is kept.
 */
export function switchRestaurantHref(pathname: string, restaurantId: string): string {
  const section = RESTAURANT_PATH.exec(pathname)?.[2];
  return restaurantPath(restaurantId, isOwnerSection(section) ? section : 'menu');
}

export interface FloorLinks {
  floor: string;
  table: (sessionId: string) => string;
}

/**
 * The live floor's own links, in the shell it is open in: under the restaurant for owners and
 * managers, `/floor?r=` for floor staff.
 */
export function floorLinks(pathname: string, restaurantId: string): FloorLinks {
  if (restaurantIdFromPath(pathname) !== null) {
    const floor = restaurantPath(restaurantId, 'floor');
    return { floor, table: (sessionId) => `${floor}/sessions/${sessionId}` };
  }
  const query = `?r=${restaurantId}`;
  return {
    floor: `/floor${query}`,
    table: (sessionId) => `/floor/sessions/${sessionId}${query}`,
  };
}

/**
 * Where an owner or manager lands: the restaurant they used last if the API still lists it for
 * them, else the first one, else the "Create your restaurant" step.
 */
export function restaurantHome(
  restaurants: readonly { id: string }[],
  lastUsed: string | null | undefined,
): string {
  const remembered = restaurants.find((restaurant) => restaurant.id === lastUsed);
  const chosen = remembered ?? restaurants[0];
  return chosen ? restaurantPath(chosen.id) : RESTAURANT_ONBOARDING_PATH;
}

/** The owner shell's navigation inside one restaurant. */
export function ownerNavItems(restaurantId: string): NavItem[] {
  return OWNER_SECTIONS.map((key) => ({ key, href: restaurantPath(restaurantId, key) }));
}

/**
 * Navigation of the shells that do not depend on a restaurant. The first item is the shell's
 * home. Super admins also get a link to the admin shell from the others (`adminLinkFor`).
 */
export const NAV_ITEMS: Readonly<Record<Exclude<Shell, 'owner'>, readonly NavItem[]>> = {
  staff: [
    { key: 'floor', href: '/floor' },
    { key: 'bills', href: '/bills' },
  ],
  kitchen: [{ key: 'kitchen', href: '/kitchen' }],
  admin: [
    { key: 'organizations', href: '/admin/organizations' },
    { key: 'queues', href: '/admin/queues' },
  ],
};

export function homeForShell(shell: Shell): string {
  if (shell === 'owner') return CONSOLE_HOME;
  const [first] = NAV_ITEMS[shell];
  // Every shell has at least one item; the fallback only satisfies the type checker.
  return first?.href ?? CONSOLE_HOME;
}

export function homeForRole(role: MemberRole): string {
  return homeForShell(shellForRole(role));
}

/** Whether `pathname` is `href` or below it, for `aria-current`. */
export function isActivePath(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * The organisation the console works in: the session's active one, else the first membership.
 * Better Auth only picks an active organisation by itself for people with exactly one.
 */
export function activeMembership(me: Me): Membership | null {
  const active = me.memberships.find(
    (membership) => membership.organizationId === me.session.activeOrganizationId,
  );
  return active ?? me.memberships[0] ?? null;
}

const MAX_NEXT_LENGTH = 2048;
const PROBE_ORIGIN = 'https://console.invalid';

/**
 * `next` from a query string, if it is a path on this site; otherwise null. Rejects absolute and
 * protocol-relative URLs (`//evil.example`), backslashes (browsers read `/\evil.example` as
 * protocol-relative), control characters and anything that resolves to another origin, so a
 * crafted sign-in link cannot send someone elsewhere after they sign in.
 */
export function safeNextPath(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_NEXT_LENGTH) return null;
  if (!raw.startsWith('/') || raw.startsWith('//')) return null;
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is refused
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw, PROBE_ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== PROBE_ORIGIN) return null;
  // Dot segments can collapse into a protocol-relative path: `/..//evil.example` → `//evil.example`.
  if (url.pathname.startsWith('//')) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/** The first value of a search parameter as Next.js hands it to a page. */
export function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** A link to `path` that keeps a valid `next`, e.g. from sign-in to sign-up and back. */
export function withNext(path: string, next: string | null | undefined): string {
  const safe = safeNextPath(next);
  return safe ? `${path}?next=${encodeURIComponent(safe)}` : path;
}

/** The code entry after sign-up (or a sign-in refused for an unconfirmed address). */
export function verifyEmailHref(email: string, next: string | null | undefined): string {
  const params = new URLSearchParams({ email });
  const safe = safeNextPath(next);
  if (safe) params.set('next', safe);
  return `/verify-email?${params.toString()}`;
}

/** Sign-in that returns to `path` afterwards. The bare root needs no `next`. */
export function signInHref(path: string | null | undefined): string {
  return withNext(SIGN_IN_PATH, path === '/' ? null : path);
}

/**
 * Where a signed-in person goes: the page they asked for (an invitation, typically; a shell page
 * still sends someone without an organisation to onboarding), else their role's home, else the
 * admin shell for a super admin, else onboarding while they belong to no organisation. For an
 * owner or manager the home is the root, which picks their restaurant.
 */
export function destinationFor(me: Me, next?: string | null): string {
  const asked = safeNextPath(next);
  if (asked && asked !== '/') return asked;
  const membership = activeMembership(me);
  if (membership) return homeForRole(membership.role);
  // A platform operator usually belongs to no restaurant.
  return me.isSuperAdmin ? homeForShell('admin') : ONBOARDING_PATH;
}

/** The admin shell's home for a super admin outside it; nothing for anyone else. */
export function adminLinkFor(me: Me, shell: Shell): string | null {
  return me.isSuperAdmin && shell !== 'admin' ? homeForShell('admin') : null;
}
