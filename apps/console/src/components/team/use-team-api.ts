'use client';

import { useCallback } from 'react';

import { useApiClient } from '@radd/api-client/react';
import {
  type CreateInvitationInput,
  type CreateStaffDeviceInput,
  type SetMemberPinInput,
  type UpdateMemberInput,
} from '@radd/shared';

import { authClient } from '@/lib/auth-client';
import { type Result, runApi, runApiEmpty, runAuth } from '@/lib/auth-errors';
import { deviceApiClient } from '@/lib/device-api';
import {
  type MemberChange,
  type RawInvitation,
  type StaffDevice,
  type TeamMember,
} from '@/lib/team';
import { useIdempotentMutation } from '@/lib/use-idempotent-mutation';

/**
 * The team page's reads and writes (P2-T11.b, ADR-044). Inviting and registering a tablet carry
 * an idempotency key per attempt (ADR-046); the other writes are idempotent by nature. Pending
 * invitations come from Better Auth's own read, `organization/list-invitations`.
 */

const PAGE = 100;

/** Every member of the organisation, page by page. */
export function useMembersReload(): () => Promise<Result<TeamMember[]>> {
  const api = useApiClient();
  return useCallback(async () => {
    const members: TeamMember[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await runApi(() =>
        api.GET('/v1/organizations/current/members', {
          params: { query: { limit: PAGE, ...(cursor ? { cursor } : {}) } },
        }),
      );
      if (!page.ok) return page;
      members.push(...page.data.items);
      if (!page.data.nextCursor) return { ok: true, data: members };
      cursor = page.data.nextCursor;
    }
  }, [api]);
}

export function useInvitationsReload(): () => Promise<Result<RawInvitation[]>> {
  return useCallback(
    () =>
      runAuth(() => authClient().organization.listInvitations({ query: {} })) as Promise<
        Result<RawInvitation[]>
      >,
    [],
  );
}

export function useDevicesReload(rid: string): () => Promise<Result<StaffDevice[]>> {
  const api = useApiClient();
  return useCallback(async () => {
    const devices: StaffDevice[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await runApi(() =>
        api.GET('/v1/restaurants/{rid}/staff-devices', {
          params: { path: { rid }, query: { limit: PAGE, ...(cursor ? { cursor } : {}) } },
        }),
      );
      if (!page.ok) return page;
      devices.push(...page.data.items);
      if (!page.data.nextCursor) return { ok: true, data: devices };
      cursor = page.data.nextCursor;
    }
  }, [api, rid]);
}

export function useInvite() {
  const api = useApiClient();
  return useIdempotentMutation((body: CreateInvitationInput, key) =>
    runApi(() =>
      api.POST('/v1/invitations', { params: { header: { 'idempotency-key': key } }, body }),
    ),
  );
}

export function useWithdrawInvitation() {
  const api = useApiClient();
  return useCallback(
    (id: string): Promise<Result<null>> =>
      runApiEmpty(() => api.DELETE('/v1/invitations/{id}', { params: { path: { id } } })),
    [api],
  );
}

export function useUpdateMember() {
  const api = useApiClient();
  return useCallback(
    (id: string, body: UpdateMemberInput): Promise<Result<MemberChange>> =>
      runApi(() => api.PATCH('/v1/members/{id}', { params: { path: { id } }, body })),
    [api],
  );
}

export function useRemoveMember() {
  const api = useApiClient();
  return useCallback(
    (id: string): Promise<Result<null>> =>
      runApiEmpty(() => api.DELETE('/v1/members/{id}', { params: { path: { id } } })),
    [api],
  );
}

export function useSetPin() {
  const api = useApiClient();
  return useCallback(
    (id: string, body: SetMemberPinInput): Promise<Result<null>> =>
      runApiEmpty(() => api.PUT('/v1/members/{id}/pin', { params: { path: { id } }, body })),
    [api],
  );
}

export function useRemovePin() {
  const api = useApiClient();
  return useCallback(
    (id: string): Promise<Result<null>> =>
      runApiEmpty(() => api.DELETE('/v1/members/{id}/pin', { params: { path: { id } } })),
    [api],
  );
}

/**
 * Registers this browser as a shared tablet of the restaurant, through the console's own address
 * so the device cookie is kept on the console's host (P2-T11.c, ADR-026); the answer carries only
 * the device's ID and name, which the page remembers.
 */
export function useRegisterDevice(rid: string) {
  return useIdempotentMutation((body: CreateStaffDeviceInput, key): Promise<Result<StaffDevice>> =>
    runApi(() =>
      deviceApiClient().POST('/v1/restaurants/{rid}/staff-devices', {
        params: { path: { rid }, header: { 'idempotency-key': key } },
        body,
      }),
    ),
  );
}

export function useRevokeDevice() {
  const api = useApiClient();
  return useCallback(
    (id: string): Promise<Result<StaffDevice>> =>
      runApi(() => api.DELETE('/v1/staff-devices/{id}', { params: { path: { id } } })),
    [api],
  );
}
