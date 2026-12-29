import { PDFDocument } from 'pdf-lib';
import type { cases, tax, vault } from '@cpagent/contracts';
import { FORMS_2026 } from '../src/years/2026.ts';

export const CASE = '00000000-0000-4000-8000-0000000000c1';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Everyone here is made up. */
export const ANSWERS: Record<string, unknown> = {
  'filing.status': 'single',
  'taxpayer.first_name': 'robin',
  'taxpayer.last_name': "o'sample",
  'taxpayer.occupation': 'Baker',
  'address.street': '9 oak row',
  'address.city': 'salem',
  'address.state': 'OR',
  'address.zip': '97301',
  'dependents.any': false,
  'refund.direct_deposit': true,
};
export const factsOf = (answers: Record<string, unknown>): cases.Fact[] =>
  Object.entries(answers).map(([key, value], i) => ({ id: id(100 + i), caseId: CASE, key, value: value as cases.Fact['value'], source: { type: 'answer', messageId: 'm' }, status: 'active', supersedes: null, recordedBy: { type: 'service', id: 'interview' }, createdAt: '2027-01-15T00:00:00.000Z' }));

type Values = Record<string, number | null>;
/** A computed return with these amounts. Every other line of the form is $0. */
export function computedOf(values: Values = {}, over: Partial<tax.CaseReturn> = {}): tax.CaseReturn {
  const line = (form: tax.TaxForm, name: string): tax.TaxLine => {
    const key = form === '1040' ? name : `b${name}`;
    const value = key in values ? values[key]! : 0;
    return { id: `${form}.${name}`, form, line: name, label: name, value, reason: value === null ? 'x' : null, rule: null, citations: [{ source: 'x', section: 'x' }], facts: [], lines: [], assumptions: [], restsOn: [], needs: [] };
  };
  return {
    taxYear: 2026,
    rules: '2026.1',
    status: 'to_confirm',
    scheduleB: { required: false, reason: '' },
    lines: Object.keys(FORMS_2026['1040'].lines).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((l) => line('1040', l)),
    needs: [],
    toConfirm: [],
    suggestions: [],
    notCovered: [],
    factsUsed: [],
    sources: [],
    caseId: CASE,
    caseStatus: 'submitted',
    computedAt: '2027-01-15T00:00:00.000Z',
    ...over,
  };
}
type Payers = NonNullable<tax.TaxLine['payers']>;
/** The same with a Schedule B. */
export function withScheduleB(r: tax.CaseReturn, interest: Payers, dividends: Payers, values: Values = {}): tax.CaseReturn {
  const base = r.lines[0]!;
  const line = (name: string, over: Partial<tax.TaxLine>): tax.TaxLine => ({ ...base, id: `schedule_b.${name}`, form: 'schedule_b', line: name, value: values[name] ?? 0, ...over });
  const lines = [line('1', { value: null, payers: interest }), line('2', {}), line('3', {}), line('4', {}), line('5', { value: null, payers: dividends }), line('6', {}), line('7a', { value: null }), line('8', { value: null })];
  const foreign = { id: 'foreign_accounts', text: 'Part III must be answered.', facts: [], lines: ['schedule_b.7a', 'schedule_b.8'] };
  return { ...r, scheduleB: { required: true, reason: '' }, lines: [...r.lines, ...lines], needs: [...r.needs, foreign] };
}
export const payer = (name: string | null, amount: number) => ({ payer: name, amount, facts: [] });

export const SECRETS = { ssn: '123456789', spouse: '912701234', routing: '021000021', account: '000123456789', type: 'checking' };
const summary = (n: number, kind: vault.IdentifierSummary['kind'], subject: string): vault.IdentifierSummary => ({ id: id(n), caseId: CASE, kind, subject, placeholder: '', masked: '***', createdAt: '2027-01-15T00:00:00.000Z' });
export const IDS = { taxpayer: summary(1, 'ssn', 'taxpayer'), spouse: summary(2, 'itin', 'spouse'), routing: summary(3, 'bank_routing', 'refund'), account: summary(4, 'bank_account', 'refund'), type: summary(5, 'bank_account_type', 'refund'), born: summary(6, 'date_of_birth', 'taxpayer') };
export const VALUES: Record<string, string> = { [IDS.taxpayer.id]: SECRETS.ssn, [IDS.spouse.id]: SECRETS.spouse, [IDS.routing.id]: SECRETS.routing, [IDS.account.id]: SECRETS.account, [IDS.type.id]: SECRETS.type, [IDS.born.id]: '1980-01-01' };

/** What a filled PDF holds: the texts and the marked boxes, by field name. */
export async function readBack(bytes: Uint8Array) {
  const form = (await PDFDocument.load(bytes)).getForm();
  const texts: Record<string, string> = {};
  const checks: string[] = [];
  for (const f of form.getFields()) {
    const name = f.getName().replace('topmostSubform[0].', '');
    if (f.constructor.name === 'PDFTextField') {
      const text = form.getTextField(f.getName()).getText();
      if (text) texts[name] = text;
    } else if (form.getCheckBox(f.getName()).isChecked()) checks.push(name);
  }
  return { texts, checks };
}
