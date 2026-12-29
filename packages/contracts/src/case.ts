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
    /** The form of the document, when it was recorded as a whole. */
    formId: Uuid.optional(),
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

/** Whether two readings of a case found the same active facts. A changed fact has a new id. */
export function sameFacts(a: readonly Fact[], b: readonly Fact[]): boolean {
  const ids = (facts: readonly Fact[]) => facts.filter((f) => f.status === 'active').map((f) => f.id).sort().join();
  return ids(a) === ids(b);
}

// ---- Forms from documents ----

/** A place for one form, for example income.w2[0]. */
export const FormPlace = z.string().max(100).regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*\[\d+\]$/);
const FieldName = z.string().max(60).regex(/^[a-z][a-z0-9_]*$/);

/**
 * Records an accepted form of a document: all of its facts, or none. The documents service sends it
 * for a signed-in person, and the case service decides whether that person may.
 */
export const RecordFormRequest = z.object({
  formId: Uuid,
  documentId: Uuid,
  /** The person who accepted the form. */
  userId: Uuid,
  place: FormPlace,
  /** The boxes that become facts. */
  facts: z
    .array(z.object({ field: FieldName, value: z.union([z.string(), z.number()]), box: z.string().min(1).max(200), confidence: z.number().min(0).max(1) }))
    .max(20),
  /** The boxes the case has a value for already. That value stays. */
  known: z.record(FieldName, z.enum(['matched', 'conflict'])),
  /** What the person said when the form looked like something already in the case, and which places it is separate from. */
  answer: z.enum(['same', 'separate']).nullable(),
  separateFrom: z.array(FormPlace).max(50),
  /**
   * What the decision rests on: every active fact, by key, in all places for this kind of form. If
   * the case holds anything else by now, nothing is recorded.
   */
  basis: z.record(FactKey, Uuid),
  /** The caller stops waiting then, and may tell the person it failed: past it, nothing is recorded. */
  notAfter: z.iso.datetime(),
});
export type RecordFormRequest = z.infer<typeof RecordFormRequest>;

export const RecordedForm = z.object({
  formId: Uuid,
  documentId: Uuid,
  place: z.string(),
  boxes: z.record(z.string(), z.enum(['recorded', 'matched', 'conflict'])),
  answer: z.enum(['same', 'separate']).nullable(),
  recordedBy: Uuid,
  createdAt: z.string(),
});
export type RecordedForm = z.infer<typeof RecordedForm>;

/** The active facts of a case and the forms recorded in it, as they were at one moment. */
export const CaseRecord = z.object({ facts: z.array(Fact), forms: z.array(RecordedForm) });
export type CaseRecord = z.infer<typeof CaseRecord>;

export const WithdrawFormRequest = z.object({ userId: Uuid, notAfter: z.iso.datetime() });
export type WithdrawFormRequest = z.infer<typeof WithdrawFormRequest>;
