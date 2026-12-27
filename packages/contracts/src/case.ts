import { z } from 'zod';
import { Actor, TaxYear, Uuid } from './common.ts';

export const CaseStatus = z.enum(['open', 'interviewing', 'submitted', 'in_review', 'closed']);
export type CaseStatus = z.infer<typeof CaseStatus>;

export const CreateCaseRequest = z.object({
  clientUserId: Uuid,
  taxYear: TaxYear,
});

export const Case = z.object({
  id: Uuid,
  tenantId: Uuid,
  clientUserId: Uuid,
  taxYear: z.number(),
  status: CaseStatus,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Case = z.infer<typeof Case>;

/** What other services need to decide who may act on a case. */
export const CaseAccess = Case.pick({ id: true, tenantId: true, clientUserId: true, taxYear: true, status: true });
export type CaseAccess = z.infer<typeof CaseAccess>;

export const UpdateCaseStatusRequest = z.object({
  status: CaseStatus,
});

/** Fact keys are dotted paths, for example income.w2[0].wages or filing.status. */
export const FactKey = z
  .string()
  .max(200)
  .regex(/^[a-z][a-z0-9_]*(\[\d+\])?(\.[a-z][a-z0-9_]*(\[\d+\])?)*$/);

export const FactSource = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('answer'),
    /** The interview message the client answered in. */
    messageId: z.string().min(1).max(100),
  }),
  z.object({
    type: z.literal('document'),
    documentId: Uuid,
    field: z.string().min(1).max(200),
    confidence: z.number().min(0).max(1),
  }),
  z.object({
    type: z.literal('cpa'),
    note: z.string().min(1).max(500),
  }),
]);
export type FactSource = z.infer<typeof FactSource>;

export const RecordFactRequest = z.object({
  key: FactKey,
  value: z.json(),
  source: FactSource,
  /** Required when a fact with this key already exists: the id of the fact being replaced. */
  supersedes: Uuid.optional(),
});
export type RecordFactRequest = z.infer<typeof RecordFactRequest>;

export const Fact = z.object({
  id: Uuid,
  caseId: Uuid,
  key: z.string(),
  value: z.json(),
  source: FactSource,
  status: z.enum(['active', 'superseded']),
  supersedes: Uuid.nullable(),
  recordedBy: Actor,
  createdAt: z.string(),
});
export type Fact = z.infer<typeof Fact>;
