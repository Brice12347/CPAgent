import { z } from 'zod';
import { CaseStatus } from './case.ts';
import { Uuid } from './common.ts';
import { ComputedReturn, PayerRow, TaxForm } from './tax.ts';

/**
 * The detailed summary of a finished interview, for the CPA only. It is put together from what is
 * recorded, by fixed rules: no model writes any of it, and nothing in it is stored.
 */

/** A recorded value and where it comes from. */
export const SourcedValue = z.object({
  label: z.string(),
  value: z.string(),
  /** For example "Said in the chat", or "W-2 from Acme, box 1, page 1". */
  source: z.string(),
  at: z.string(),
  /** Read from a document with less certainty than the documents service asks for. */
  uncertain: z.boolean(),
});
export type SourcedValue = z.infer<typeof SourcedValue>;

const Source = z.object({ title: z.string(), section: z.string(), url: z.url() });

export const SummaryLine = z.object({
  form: TaxForm,
  line: z.string(),
  label: z.string(),
  /** Whole dollars. Null only for a list of payers. */
  value: z.int().nullable(),
  payers: z.array(PayerRow.pick({ payer: true, amount: true })),
  why: z.string(),
  values: z.array(SourcedValue),
  uses: z.array(z.object({ form: TaxForm, line: z.string(), value: z.int().nullable() })),
  assumes: z.array(z.string()),
  publishedIn: z.array(Source),
});
export type SummaryLine = z.infer<typeof SummaryLine>;

/** Lines that have the same reason to be $0, or to be empty. */
export const LineGroup = z.object({ form: TaxForm, lines: z.array(z.string()).min(1), why: z.string(), assumes: z.array(z.string()) });
export type LineGroup = z.infer<typeof LineGroup>;

export const SummaryItem = z.object({ what: z.string(), text: z.string() });
export type SummaryItem = z.infer<typeof SummaryItem>;

export const CaseSummary = z.object({
  caseId: Uuid,
  taxYear: z.number(),
  caseStatus: CaseStatus,
  preparedAt: z.string(),
  result: z.object({ status: ComputedReturn.shape.status, refund: z.int().nullable(), owed: z.int().nullable(), assumptions: z.int() }),
  /** 1. Reasoning: why each form is there, and how each line was filled in. */
  forms: z.array(z.object({ form: TaxForm, title: z.string(), used: z.boolean().nullable(), why: z.string() })),
  lines: z.array(SummaryLine),
  zeros: z.array(LineGroup),
  empty: z.array(LineGroup),
  /** Recorded values that are not beside a line with an amount: the address, for example, or an answer that makes a line $0. */
  otherValues: z.array(SourcedValue),
  /** 2. To look at closely. */
  flagged: z.array(SummaryItem),
  /** 3. Papers the answers point to that no accepted form covers. */
  missingDocuments: z.array(SummaryItem),
  /** 4. What could not be resolved with the client. */
  openQuestions: z.array(SummaryItem),
  /** What the numbers assume (with a statement), and what Form 1040 asks that no line answers (without). */
  toConfirm: z.array(z.object({ statement: z.string().nullable(), question: z.string(), ifWrong: z.string(), lines: z.array(z.string()) })),
  /** 5. Only what is certain from the recorded facts. */
  suggestions: z.array(z.object({ text: z.string(), rule: z.string(), values: z.array(SourcedValue), publishedIn: z.array(Source) })),
  /** Rules taken from an IRS draft. */
  drafts: z.array(z.object({ title: z.string(), dated: z.string(), url: z.url() })),
  notCovered: z.array(z.string()),
});
export type CaseSummary = z.infer<typeof CaseSummary>;
