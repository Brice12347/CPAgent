import { z } from 'zod';
import { Role, Uuid } from './common.ts';

export const Principal = z.object({
  userId: Uuid,
  tenantId: Uuid,
  role: Role,
});
export type Principal = z.infer<typeof Principal>;

export const ResolvePrincipalRequest = z.object({
  subject: z.string().min(1).max(200),
});

export const Me = Principal.extend({
  email: z.string(),
  displayName: z.string(),
});
export type Me = z.infer<typeof Me>;

export const BootstrapRequest = z.object({
  code: z.string().min(1).max(200),
  practiceName: z.string().trim().min(1).max(200),
  email: z.email().max(320),
  displayName: z.string().trim().min(1).max(200),
});

export const CreateInvitationRequest = z.object({
  email: z.email().max(320),
  displayName: z.string().trim().min(1).max(200),
});

export const InvitationStatus = z.enum(['pending', 'accepted', 'revoked']);

export const Invitation = z.object({
  id: Uuid,
  email: z.string(),
  displayName: z.string(),
  status: InvitationStatus,
  expiresAt: z.string(),
  createdAt: z.string(),
});
export type Invitation = z.infer<typeof Invitation>;

/** Returned once, when the invitation is created. The code is never stored or shown again. */
export const CreatedInvitation = Invitation.extend({
  code: z.string(),
});

export const AcceptInvitationRequest = z.object({
  code: z.string().min(1).max(200),
});

export const UserSummary = z.object({
  id: Uuid,
  tenantId: Uuid,
  role: Role,
  email: z.string(),
  displayName: z.string(),
  createdAt: z.string(),
});
export type UserSummary = z.infer<typeof UserSummary>;
