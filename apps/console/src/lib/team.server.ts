import { redirect } from 'next/navigation';

import { serverApiClient } from './api.server';
import { signInHref } from './navigation';
import { requestedPath } from './session.server';
import { type StaffDevice, type TeamMember } from './team';

/**
 * The team page's first view (P2-T11.b): every member of the organisation and the restaurant's
 * registered tablets. Pending invitations are read in the browser through Better Auth.
 */

const PAGE = 100;

async function signedOutOr(status: number, route: string): Promise<never> {
  if (status === 401) redirect(signInHref(await requestedPath()));
  throw new Error(`GET ${route} answered ${String(status)}`);
}

export async function loadMembers(): Promise<TeamMember[]> {
  const api = await serverApiClient();
  const members: TeamMember[] = [];
  let cursor: string | undefined;
  for (;;) {
    const { data, response } = await api.GET('/v1/organizations/current/members', {
      params: { query: { limit: PAGE, ...(cursor ? { cursor } : {}) } },
    });
    if (!data) return signedOutOr(response.status, '/v1/organizations/current/members');
    members.push(...data.items);
    if (!data.nextCursor) return members;
    cursor = data.nextCursor;
  }
}

/** The restaurant's tablets, or null when the caller may not manage them (`devices.manage`). */
export async function loadDevices(rid: string): Promise<StaffDevice[] | null> {
  const api = await serverApiClient();
  const devices: StaffDevice[] = [];
  let cursor: string | undefined;
  for (;;) {
    const { data, response } = await api.GET('/v1/restaurants/{rid}/staff-devices', {
      params: { path: { rid }, query: { limit: PAGE, ...(cursor ? { cursor } : {}) } },
    });
    if (!data) {
      if (response.status === 403) return null;
      return signedOutOr(response.status, '/v1/restaurants/{rid}/staff-devices');
    }
    devices.push(...data.items);
    if (!data.nextCursor) return devices;
    cursor = data.nextCursor;
  }
}
