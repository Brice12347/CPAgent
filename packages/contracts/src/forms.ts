import { z } from 'zod';
import { Uuid } from './common.ts';
import { TaxForm, ComputedReturn } from './tax.ts';

/**
 * The official IRS forms of a finished interview, filled in for the CPA. A file is made when it is
 * asked for and is not stored. This list says what stays blank on it, and holds no private detail.
 */

/** Something on a form that is left blank, and the reason. */
export const Blank = z.object({ where: z.string(), why: z.string() });
export type Blank = z.infer<typeof Blank>;

export const FilledForm = z.object({
  form: TaxForm,
  title: z.string(),
  /** The date the IRS printed on the form that is filled in. */
  created: z.string(),
  blanks: z.array(Blank),
  /** Whether the file shows private details in full. */
  shows: z.object({ taxpayerId: z.boolean(), bankAccount: z.boolean() }),
});
export type FilledForm = z.infer<typeof FilledForm>;

export const CaseForms = z.object({
  caseId: Uuid,
  taxYear: z.number(),
  /** That of the computed return: incomplete when there is no refund or amount owed yet. */
  computed: ComputedReturn.shape.status,
  forms: z.array(FilledForm),
});
export type CaseForms = z.infer<typeof CaseForms>;
