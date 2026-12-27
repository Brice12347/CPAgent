import { z } from 'zod';
import { Actor, Uuid } from './common.ts';

/**
 * Metadata must never contain client tax data or identifiers. Keep it to ids, keys, counts and
 * status names. The audit service rejects values that look like identifiers.
 */
export const AuditMetadata = z
  .record(z.string().max(64), z.union([z.string().max(200), z.number(), z.boolean(), z.null()]))
  .refine((m) => Object.keys(m).length <= 20, 'too many metadata entries');

export const AuditEventInput = z.object({
  tenantId: Uuid.nullable(),
  actor: Actor,
  action: z.string().regex(/^[a-z][a-z_]*(\.[a-z][a-z_]*)+$/).max(100),
  subject: z
    .object({
      type: z.string().regex(/^[a-z][a-z_]*$/).max(50),
      id: z.string().min(1).max(100),
    })
    .nullable(),
  caseId: Uuid.nullable(),
  metadata: AuditMetadata.default({}),
});
export type AuditEventInput = z.input<typeof AuditEventInput>;

export const AuditEvent = z.object({
  id: Uuid,
  seq: z.number(),
  occurredAt: z.string(),
  tenantId: Uuid.nullable(),
  actor: Actor,
  action: z.string(),
  subject: z.object({ type: z.string(), id: z.string() }).nullable(),
  caseId: Uuid.nullable(),
  metadata: z.record(z.string(), z.unknown()),
  hash: z.string(),
});
export type AuditEvent = z.infer<typeof AuditEvent>;

export const RecordedAuditEvent = z.object({ id: Uuid, seq: z.number() });

export const AuditChainStatus = z.object({
  valid: z.boolean(),
  checked: z.number(),
  firstInvalidSeq: z.number().nullable(),
});
