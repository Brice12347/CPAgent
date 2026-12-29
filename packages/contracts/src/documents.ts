import { z } from 'zod';
import { Uuid } from './common.ts';

/** The forms this version reads. */
export const FormKind = z.enum(['w2', '1099_int', '1099_div']);
export type FormKind = z.infer<typeof FormKind>;

export const MediaType = z.enum(['application/pdf', 'image/png', 'image/jpeg']);
export type MediaType = z.infer<typeof MediaType>;

/**
 * uploaded -> scanning -> reading -> needs_review -> confirmed. A document can also be rejected
 * (malware, or the wrong document) or failed, after which it can be retried.
 */
export const DocumentStatus = z.enum(['uploaded', 'scanning', 'reading', 'needs_review', 'confirmed', 'rejected', 'failed']);
export type DocumentStatus = z.infer<typeof DocumentStatus>;

/** Why an item needs the CPA's attention. */
export const ItemFlag = z.enum([
  'low_confidence',
  /** The box is empty, unreadable or not a valid value. The item has no value. */
  'no_value',
  /** The box held something that looks like an SSN or account number, so it was dropped. */
  'identifier_removed',
  /** A different value is already recorded. It is never overwritten. */
  'conflict',
]);
export type ItemFlag = z.infer<typeof ItemFlag>;

export const FormFlag = z.enum([
  /** The form is for another year than the case. Its values cannot be recorded. */
  'wrong_tax_year',
  'tax_year_unreadable',
  'corrected_form',
  /** A W-2AS, W-2CM, W-2GU or W-2VI. */
  'territory_form',
  /** The client gave a smaller number of these forms than there are now. */
  'more_forms_than_answered',
  /** Copies of one W-2 in one file, the same in every box, were read as one. */
  'copies_merged',
  /**
   * Not recorded yet: the case has a form with the same amount, or one that cannot be told from
   * this one. The person must say whether it is the same form or a separate one.
   */
  'possible_duplicate',
  'unclear_match',
]);
export type FormFlag = z.infer<typeof FormFlag>;

export const ItemStatus = z.enum([
  'open',
  /** Recorded in the case with this document as its source. */
  'recorded',
  /** The case already held the same value. */
  'matched',
  /** The case holds another value, which stays. For the CPA. */
  'conflict',
  /** Dropped by the person, alone or with its form. */
  'rejected',
  /** The box had no usable value. */
  'missing',
]);
export type ItemStatus = z.infer<typeof ItemStatus>;

/** One box of a form. */
export const DocumentItem = z.object({
  id: Uuid,
  /** For example wages. */
  field: z.string(),
  /** The fact it belongs to, for example income.w2[0].wages. Null until its form is accepted. */
  key: z.string().nullable(),
  label: z.string(),
  /** For example "W-2 box 1". */
  box: z.string(),
  page: z.number().nullable(),
  value: z.union([z.string(), z.number()]).nullable(),
  /** 0 to 1. Null when there is no value. */
  confidence: z.number().nullable(),
  flags: z.array(ItemFlag),
  status: ItemStatus,
});
export type DocumentItem = z.infer<typeof DocumentItem>;

/** Something a form could be the same as. */
export const LookAlike = z.object({
  /** Cite this in the answer. It names what was shown, so it no longer fits once that has changed. */
  ref: z.string(),
  /** Where it is in the case, for example income.w2[0]. Null for another form of the same file that is not in the case yet: then ref is its id. */
  place: z.string().nullable(),
});
export type LookAlike = z.infer<typeof LookAlike>;

export const DocumentForm = z.object({
  id: Uuid,
  kind: FormKind,
  decision: z.enum(['accepted', 'rejected']).nullable(),
  /** When its values went into the case. Absent until it is accepted. */
  acceptedAt: z.string().optional(),
  flags: z.array(FormFlag),
  /** What it could be the same as. With possible_duplicate or unclear_match, the person must say. */
  resembles: z.array(LookAlike),
  /** Identifiers seen on the form. Only that they were there: the values are never kept. */
  identifiersSeen: z.array(z.enum(['taxpayer_id', 'account_number'])),
  items: z.array(DocumentItem),
});
export type DocumentForm = z.infer<typeof DocumentForm>;

export const Document = z.object({
  id: Uuid,
  caseId: Uuid,
  mediaType: MediaType,
  sizeBytes: z.number(),
  status: DocumentStatus,
  /** Why it failed or was rejected, for example read_failed or malware. */
  reason: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Document = z.infer<typeof Document>;

/** Something on the paper that CPAgent does not record: a kind of form, or a filled box. For the CPA. */
export const NotRead = z.object({
  /** For example 1099-NEC, or 1099-INT. */
  form: z.string(),
  /** For example "box 3". Null when the whole form is not read. */
  box: z.string().nullable(),
  page: z.number().nullable(),
  /** Amounts only. Text is never shown here, because it could be an identifier. */
  amount: z.number().nullable(),
});
export type NotRead = z.infer<typeof NotRead>;

export const DocumentDetail = Document.extend({ forms: z.array(DocumentForm), notRead: z.array(NotRead) });
export type DocumentDetail = z.infer<typeof DocumentDetail>;

/**
 * The client's or the CPA's decision on one form. It is accepted as a whole; boxes that were read
 * wrong are dropped, and the interview asks for them.
 */
export const FormDecision = z
  .object({
    id: Uuid,
    decision: z.enum(['accept', 'reject']),
    drop: z.array(Uuid).max(20).default([]),
    /** The answer when it looks like something the case has: separate from all of these (every ref that was shown)... */
    separateFrom: z.array(z.string().max(140)).max(50).optional(),
    /** ...or the same as this one. */
    sameAs: z.string().max(140).optional(),
  })
  .refine((f) => !(f.separateFrom && f.sameAs), 'a form cannot be both separate and the same');
export type FormDecision = z.infer<typeof FormDecision>;

export const ReviewRequest = z
  .object({ forms: z.array(FormDecision).min(1).max(50) })
  .refine((r) => new Set(r.forms.map((f) => f.id)).size === r.forms.length, 'a form can be decided once');

/** The 409 answer when a person must say whether a form is separate or the same as another. Nothing was recorded from it. */
export const ReviewQuestion = z.object({
  error: z.enum(['possible_duplicate', 'unclear_match']),
  formId: Uuid,
  resembles: z.array(LookAlike),
});
export type ReviewQuestion = z.infer<typeof ReviewQuestion>;
