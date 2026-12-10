import { z } from 'zod';

import { MEMBER_ROLES, ORGANIZATION_STATUSES, PLAN_CODES } from '../enums.js';
import { INVITABLE_ROLES } from './invitations.js';
import { nullableText } from './view.js';

/**
 * A person's or organisation's name as typed in the console. Control characters (newlines in
 * particular) are refused: names end up in email subjects and log-free audit rows.
 */
export const displayNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\p{Cc}]*$/u, 'Must not contain control characters');

/** `POST /v1/organizations` (onboarding step 0). Strict: `plan`, `status`, … are server-only. */
export const createOrganizationSchema = z.strictObject({ name: displayNameSchema });
export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;

/** `PATCH /v1/organizations/current`. Only the name; plan, status, country and terms are not ours to set. */
export const updateOrganizationSchema = z.strictObject({ name: displayNameSchema });
export type UpdateOrganizationInput = z.infer<typeof updateOrganizationSchema>;

export const organizationSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  country: z.string(),
  plan: z.enum(PLAN_CODES),
  status: z.enum(ORGANIZATION_STATUSES),
  createdAt: z.iso.datetime(),
});
export type OrganizationView = z.infer<typeof organizationSchema>;

/** Members list query: cursor pagination (API §1). */
export const listMembersQuerySchema = z.strictObject({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListMembersQuery = z.infer<typeof listMembersQuerySchema>;

/** A member as the console sees it. Never carries the PIN hash. */
export const memberSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  name: z.string(),
  email: z.email(),
  role: z.enum(MEMBER_ROLES),
  displayName: nullableText('Name shown on staff screens, if set'),
  /** Whether a quick-switch PIN is set (never the PIN or its hash). */
  hasPin: z.boolean(),
  /** The PIN was disabled after too many failures and waits for a new one (ADR-026). */
  pinDisabled: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type MemberView = z.infer<typeof memberSchema>;

export const memberListSchema = z.object({
  items: z.array(memberSchema),
  nextCursor: z.uuid().nullable(),
});
export type MemberList = z.infer<typeof memberListSchema>;

/**
 * `PATCH /v1/members/{id}` (ADR-044): a new role, a name for staff screens, or both. `null`
 * clears the name. Nobody becomes `owner` this way; ownership moves only by transfer.
 */
export const updateMemberSchema = z
  .strictObject({
    role: z.enum(INVITABLE_ROLES).optional(),
    displayName: displayNameSchema.max(60).nullable().optional(),
  })
  .refine((input) => input.role !== undefined || input.displayName !== undefined, {
    error: 'Change the role, the name or both',
  });
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;

/** What `PATCH /v1/members/{id}` answers: the member's role, name and PIN state after it. */
export const memberChangeSchema = z.object({
  role: z.enum(MEMBER_ROLES),
  displayName: nullableText('Name shown on staff screens, if set'),
  hasPin: z.boolean(),
  pinDisabled: z.boolean(),
});
export type MemberChange = z.infer<typeof memberChangeSchema>;
