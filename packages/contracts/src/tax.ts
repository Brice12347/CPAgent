import { z } from 'zod';
import { Uuid } from './common.ts';
import { CaseStatus, FactSource } from './case.ts';

/**
 * The return computed from a case's facts, for the CPA only. It is never shown to the client, who is
 * not told what they owe.
 */

export const TaxForm = z.enum(['1040', 'schedule_b']);
export type TaxForm = z.infer<typeof TaxForm>;

/** A published document a rule or an amount comes from. */
export const TaxSource = z.object({
  id: z.string(),
  title: z.string(),
  url: z.url(),
  /** Whether the document was final or an IRS draft when the values were taken from it. */
  status: z.enum(['final', 'draft']),
  /** The date printed on the document, or that of its file. */
  dated: z.string(),
});
export type TaxSource = z.infer<typeof TaxSource>;

/** One payer listed on Schedule B, with the amount in whole dollars. A null payer has no recorded name. */
export const PayerRow = z.object({ payer: z.string().nullable(), amount: z.int(), facts: z.array(z.string()) });
export type PayerRow = z.infer<typeof PayerRow>;

export const TaxLine = z.object({
  /** For example 1040.11a or schedule_b.4. */
  id: z.string(),
  form: TaxForm,
  line: z.string(),
  label: z.string(),
  /** Whole dollars. Null when the line could not be computed or is not a dollar amount. Never read it as zero. */
  value: z.int().nullable(),
  /** Why the value is null. Null when there is a value. */
  reason: z.string().nullable(),
  /** How the value was worked out. Null when something is needed first. */
  rule: z.string().nullable(),
  /** Where the rule is published. */
  citations: z.array(z.object({ source: z.string(), section: z.string() })).min(1),
  /** The facts this line reads itself. Those behind the lines it uses are listed on them. */
  facts: z.array(z.string()),
  /** The lines this line uses. */
  lines: z.array(z.string()),
  /** Assumptions this line makes itself. */
  assumptions: z.array(z.string()),
  /** All assumptions this value rests on: its own and those of the lines it uses. */
  restsOn: z.array(z.string()),
  /** What is needed before this line can be computed, here or on a line it uses. Empty when there is a value. */
  needs: z.array(z.string()),
  /** Only on Schedule B lines 1 and 5, which list payers and have no value of their own. */
  payers: z.array(PayerRow).optional(),
});
export type TaxLine = z.infer<typeof TaxLine>;

/** Something missing, unusable or outside what the engine computes. */
export const TaxNeed = z.object({
  id: z.string(),
  text: z.string(),
  facts: z.array(z.string()),
  /** Every line that has no value because of it. */
  lines: z.array(z.string()),
});
export type TaxNeed = z.infer<typeof TaxNeed>;

/** Something the law asks about and the interview does not. */
export const TaxConfirmation = z.object({
  id: z.string(),
  question: z.string(),
  /** The assumption as one short sentence. Null when no line rests on it. */
  statement: z.string().nullable(),
  /** The assumed answer to the question, with what it means for the lines below. Null when no line rests on it. */
  assumed: z.string().nullable(),
  /** What happens to the tax if the assumption is wrong. */
  ifWrong: z.string(),
  /** The lines that make this assumption. */
  lines: z.array(z.string()),
});
export type TaxConfirmation = z.infer<typeof TaxConfirmation>;

/** Given only when certain from the recorded facts. */
export const TaxSuggestion = z.object({
  text: z.string(),
  rule: z.string(),
  citations: z.array(z.object({ source: z.string(), section: z.string() })).min(1),
  facts: z.array(z.string()).min(1),
});
export type TaxSuggestion = z.infer<typeof TaxSuggestion>;

export const FactUsed = z.object({
  key: z.string(),
  factId: Uuid,
  source: FactSource,
  /** Read from a document with less certainty than the documents service asks for. */
  uncertain: z.boolean(),
});
export type FactUsed = z.infer<typeof FactUsed>;

export const ComputedReturn = z.object({
  taxYear: z.number(),
  /** The version of the tax year's rules and amounts. */
  rules: z.string(),
  /**
   * incomplete: the refund or the amount owed could not be computed.
   * to_confirm: it could, but only on the assumptions in toConfirm. There is no "complete": the CPA decides that.
   */
  status: z.enum(['incomplete', 'to_confirm']),
  scheduleB: z.object({ required: z.boolean().nullable(), reason: z.string() }),
  lines: z.array(TaxLine),
  needs: z.array(TaxNeed),
  toConfirm: z.array(TaxConfirmation),
  suggestions: z.array(TaxSuggestion),
  /** Parts of the forms the engine leaves out. */
  notCovered: z.array(z.string()),
  factsUsed: z.array(FactUsed),
  sources: z.array(TaxSource),
});
export type ComputedReturn = z.infer<typeof ComputedReturn>;

export const CaseReturn = ComputedReturn.extend({
  caseId: Uuid,
  /** Facts can still change until the interview is submitted. */
  caseStatus: CaseStatus,
  computedAt: z.string(),
});
export type CaseReturn = z.infer<typeof CaseReturn>;
