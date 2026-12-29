import type { cases, documents, interview, tax, vault } from '@cpagent/contracts';

export const CASE = '00000000-0000-4000-8000-0000000000c1';
export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const DOC = id(500);
export const FORM = id(501);
export const AT = '2027-01-15T10:00:00.000Z';
const chat: cases.FactSource = { type: 'answer', messageId: 'm' };
export const box = (field: string, confidence = 0.98): cases.FactSource => ({ type: 'document', documentId: DOC, formId: FORM, field, confidence });
export const cpa: cases.FactSource = { type: 'cpa', note: 'Phone call' };

let next = 1000;
export const fact = (key: string, value: cases.Fact['value'], source: cases.FactSource = chat, over: Partial<cases.Fact> = {}): cases.Fact => ({ id: id(++next), caseId: CASE, key, value, source, status: 'active', supersedes: null, recordedBy: { type: 'service', id: 'interview' }, createdAt: AT, ...over });

/** A made-up client with one W-2, read from an accepted form. */
export const facts = (): cases.Fact[] => [
  fact('filing.status', 'single'),
  fact('taxpayer.first_name', 'robin'),
  fact('taxpayer.last_name', 'sample'),
  fact('taxpayer.occupation', 'baker'),
  fact('address.street', '9 oak row'),
  fact('address.city', 'salem'),
  fact('address.state', 'OR'),
  fact('address.zip', '97301'),
  fact('dependents.any', false),
  fact('income.w2_count', 1),
  fact('income.w2[0].employer_name', 'harbor bakery', box('W-2 box c, page 1')),
  fact('income.w2[0].employer_ein', '12-3456789', box('W-2 box b, page 1')),
  fact('income.w2[0].wages', 58_240, box('W-2 box 1, page 1')),
  fact('income.w2[0].federal_withholding', 6_115.32, box('W-2 box 2, page 1', 0.71)),
  fact('income.interest_count', 0),
  fact('income.dividends_count', 0),
  fact('income.other_any', false),
  fact('deductions.wants_to_itemize', false),
  fact('payments.estimated_any', false),
  fact('refund.direct_deposit', false),
];
export const put = (list: cases.Fact[], ...more: cases.Fact[]) => [...list.filter((f) => f.status !== 'active' || !more.some((m) => m.key === f.key && m.status === 'active')), ...more];

const item = (field: string, name: string, value: string | number, confidence = 0.98, over: Partial<documents.DocumentItem> = {}): documents.DocumentItem => ({ id: id(++next), field, key: `income.w2[0].${field}`, label: field, box: name, page: 1, value, confidence, flags: confidence < 0.9 ? ['low_confidence'] : [], status: 'recorded', ...over });
export const paper = (over: Partial<documents.DocumentForm> = {}): documents.DocumentDetail => ({
  id: DOC, caseId: CASE, mediaType: 'application/pdf', sizeBytes: 1, status: 'confirmed', reason: null, createdAt: AT, updatedAt: AT, notRead: [],
  forms: [{ id: FORM, kind: 'w2', decision: 'accepted', flags: [], resembles: [], identifiersSeen: [], items: [item('employer_name', 'W-2 box c', 'Harbor Bakery'), item('wages', 'W-2 box 1', 58_240), item('federal_withholding', 'W-2 box 2', 6_115.32, 0.71)], ...over }],
});
export const conflictItem = item('wages', 'W-2 box 1', 58_420, 0.98, { status: 'conflict', flags: ['conflict'] });
export const note = (kind: interview.NoteKind, text: string, over: Partial<interview.InterviewNote> = {}): interview.InterviewNote => ({ id: id(++next), kind, text, factKey: null, deferred: false, createdAt: AT, ...over });
export const ON_FILE: vault.IdentifierSummary[] = (['ssn', 'date_of_birth'] as const).map((kind) => ({ id: id(++next), caseId: CASE, kind, subject: 'taxpayer', placeholder: '', masked: '***', createdAt: AT }));

type Line = Partial<tax.TaxLine> & { line: string };
const line = ({ line, form = '1040', ...over }: Line): tax.TaxLine => ({ id: `${form}.${line}`, form, line, label: `Label of ${line}`, value: 0, reason: null, rule: `Rule of ${line}.`, citations: [{ source: 'f', section: `line ${line}` }], facts: [], lines: [], assumptions: [], restsOn: [], needs: [], ...over });
export const computed = (lines: Line[], over: Partial<tax.CaseReturn> = {}): tax.CaseReturn => ({
  taxYear: 2026, rules: '2026.1', status: 'to_confirm', scheduleB: { required: false, reason: 'Not over $1,500.' }, lines: lines.map(line), needs: [],
  toConfirm: [
    { id: 'w2_kind', statement: 'Every W-2 is an ordinary one.', question: 'Is every W-2 ordinary?', assumed: 'Yes.', ifWrong: 'The tax changes.', lines: ['1040.1a'] },
    { id: 'digital', statement: null, question: 'Any digital asset?', assumed: null, ifWrong: 'More income.', lines: [] },
  ],
  suggestions: [], notCovered: ['Schedule C.'], factsUsed: [],
  sources: [{ id: 'f', title: 'Form 1040 (2026)', url: 'https://www.irs.gov/x', status: 'final', dated: '2026-11-17' }, { id: 'i', title: 'Instructions, draft', url: 'https://www.irs.gov/y', status: 'draft', dated: '2026-11-24' }],
  caseId: CASE, caseStatus: 'submitted', computedAt: AT, ...over,
});
export const LINES: Line[] = [
  { line: '1a', value: 58_240, facts: ['income.w2_count', 'income.w2[0].wages'], assumptions: ['w2_kind'] },
  { line: '1b', rule: 'Zero: no other income.', facts: ['income.other_any'] },
  { line: '1c', rule: 'Zero: no other income.', facts: ['income.other_any'] },
  { line: '9', value: 58_240, lines: ['1040.1a', '1040.1b'] },
  { line: '34', value: 1_266 },
  { line: '37' },
];
