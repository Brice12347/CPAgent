import type { cases, tax } from '@cpagent/contracts';
import { computeReturn } from '../src/return.ts';
import { YEAR_2026 } from '../src/years/2026.ts';

export const CASE = '00000000-0000-4000-8000-0000000000c1';
export type Answers = Record<string, unknown>;

/** Facts as the case service returns them. All people, payers and amounts in these tests are made up. */
export const factsOf = (answers: Answers): cases.Fact[] =>
  Object.entries(answers).map(([key, value], i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    caseId: CASE,
    key,
    value: value as cases.Fact['value'],
    source: { type: 'answer', messageId: 'msg-1' },
    status: 'active',
    supersedes: null,
    recordedBy: { type: 'service', id: 'interview' },
    createdAt: '2027-01-15T00:00:00.000Z',
  }));

type Amounts = {
  /** [wages, federal tax withheld] of each W-2. */
  w2?: Array<[number, number]>;
  interest?: number[];
  /** [ordinary, qualified] of each payer. */
  dividends?: Array<[number, number]>;
};

/** A client in Ohio who answered no to everything out of scope. */
export function client(status: string, { w2 = [], interest = [], dividends = [] }: Amounts = {}): Answers {
  return {
    'filing.status': status,
    'address.state': 'OH',
    'dependents.any': false,
    'income.w2_count': w2.length,
    ...Object.fromEntries(w2.flatMap(([wages, tax], i) => [[`income.w2[${i}].wages`, wages], [`income.w2[${i}].federal_withholding`, tax]])),
    'income.interest_count': interest.length,
    ...Object.fromEntries(interest.flatMap((n, i) => [[`income.interest[${i}].payer`, `Bank ${i + 1}`], [`income.interest[${i}].amount`, n]])),
    'income.dividends_count': dividends.length,
    ...Object.fromEntries(dividends.flatMap(([o, q], i) => [[`income.dividends[${i}].payer`, `Fund ${i + 1}`], [`income.dividends[${i}].ordinary`, o], [`income.dividends[${i}].qualified`, q]])),
    'income.other_any': false,
    'deductions.wants_to_itemize': false,
    'payments.estimated_any': false,
    'refund.direct_deposit': true,
  };
}

export const without = (answers: Answers, ...keys: string[]): Answers => Object.fromEntries(Object.entries(answers).filter(([k]) => !keys.includes(k)));

export const recordOf = (answers: Answers, forms: cases.RecordedForm[] = []): cases.CaseRecord => ({ facts: factsOf(answers), forms });

export const compute = (answers: Answers, forms?: cases.RecordedForm[]) => computeReturn(YEAR_2026, recordOf(answers, forms));

/** A line of Form 1040 by its number, or of Schedule B as schedule_b.4. */
export function line(r: tax.ComputedReturn, id: string): tax.TaxLine {
  const found = r.lines.find((l) => l.id === (id.includes('.') ? id : `1040.${id}`));
  if (!found) throw new Error(`no line ${id}`);
  return found;
}
export const values = (r: tax.ComputedReturn, ...ids: string[]) => Object.fromEntries(ids.map((id) => [id, line(r, id).value]));
