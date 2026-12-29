import type { documents, interview } from '@cpagent/contracts';
import type { z } from 'zod';
import { json } from './api.ts';
import { DOCUMENTS_CASE_ID, demoDocumentsState, demoRead, demoView } from './demo-data.ts';
import type { InterviewState } from './types.ts';

/**
 * Demo mode's stand-in for the documents service: made-up tax forms, kept in memory. It follows the
 * service's rules closely enough to try every screen, and no closer.
 */

type Detail = documents.DocumentDetail;
type Item = documents.DocumentItem;
type Form = documents.DocumentForm;
type Demo = { documents: Detail[]; accepted: interview.CollectedItem[]; /** One for each notice: whether a form was accepted. */ said: boolean[]; readAt: Record<string, number> };

/** Kept on globalThis, because the page and the API routes load this module separately. */
const shared = globalThis as { cpagentDemoDocuments?: Map<string, Demo> };
const cases: Map<string, Demo> = (shared.cpagentDemoDocuments ??= new Map());

const uuid = () => crypto.randomUUID();
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const BOXES: Record<documents.FormKind, Array<[field: string, label: string, box: string]>> = {
  w2: [
    ['employer_name', 'Employer name', 'W-2 box c'],
    ['employer_ein', 'Employer EIN', 'W-2 box b'],
    ['wages', 'Wages, tips, other compensation', 'W-2 box 1'],
    ['federal_withholding', 'Federal income tax withheld', 'W-2 box 2'],
  ],
  '1099_int': [
    ['payer', 'Payer name', '1099-INT payer'],
    ['amount', 'Interest income', '1099-INT box 1'],
  ],
  '1099_div': [
    ['payer', 'Payer name', '1099-DIV payer'],
    ['ordinary', 'Total ordinary dividends', '1099-DIV box 1a'],
    ['qualified', 'Qualified dividends', '1099-DIV box 1b'],
  ],
};
/** The names the interview uses in the client's answers. */
const SHEET: Record<string, string> = { employer_name: 'Employer', employer_ein: 'Employer ID (EIN)', wages: 'Wages', federal_withholding: 'Federal tax withheld', payer: 'Paid by', amount: 'Interest', ordinary: 'Total dividends', qualified: 'Qualified dividends' };
const PREFIX: Record<documents.FormKind, [string, string]> = { w2: ['income.w2', 'W-2'], '1099_int': ['income.interest', 'Interest'], '1099_div': ['income.dividends', 'Dividends'] };

function form(kind: documents.FormKind, values: Array<string | number | null>, over: { unsure?: string[]; flags?: documents.FormFlag[]; resembles?: documents.LookAlike[] } = {}): Form {
  return {
    id: uuid(),
    kind,
    decision: null,
    flags: over.flags ?? [],
    resembles: over.resembles ?? [],
    identifiersSeen: ['taxpayer_id'],
    items: BOXES[kind].map(([field, label, box], i): Item => {
      const value = values[i] ?? null;
      const unsure = over.unsure?.includes(field);
      return { id: uuid(), field, key: null, label, box, page: 1, value, confidence: value === null ? null : unsure ? 0.71 : 0.98, flags: value === null ? ['no_value'] : unsure ? ['low_confidence'] : [], status: value === null ? 'missing' : 'open' };
    }),
  };
}

const file = (caseId: string, over: Partial<Detail>): Detail => ({ id: uuid(), caseId, mediaType: 'application/pdf', sizeBytes: 182_400, status: 'needs_review', reason: null, createdAt: ago(9), updatedAt: ago(8), forms: [], notRead: [], ...over });

/** The forms of `?step=documents`: one unsure and incomplete, one that may be a copy, two alike in one file, one unreadable, one done. */
function samples(caseId: string): Detail[] {
  const paid = form('1099_int', ['First Harbor Bank', 312.48]);
  paid.decision = 'accepted';
  paid.items = paid.items.map((i) => ({ ...i, key: `income.interest[0].${i.field}`, status: 'recorded' }));
  // Two equal lines on one paper: the second may be the first again.
  const twins = [form('1099_int', ['Lakeside Savings', 400]), form('1099_int', ['Lakeside Savings', 400], { flags: ['possible_duplicate'] })];
  twins[1]!.resembles = [{ ref: twins[0]!.id, place: null }];
  return [
    file(caseId, { mediaType: 'image/jpeg', createdAt: ago(4), forms: [form('w2', ['Cobalt Street Bakery', null, 9120.5, 684.03], { unsure: ['federal_withholding'], flags: ['more_forms_than_answered'] })], notRead: [{ form: 'W-2', box: 'box 12, code W', page: 1, amount: 450 }] }),
    file(caseId, { createdAt: ago(5), forms: [form('w2', ['Harbor & Pine Outfitters, Inc.', '12-3456789', 58240, 6115.32], { flags: ['possible_duplicate'], resembles: [{ ref: 'income.w2[0]#demo', place: 'income.w2[0]' }] })] }),
    file(caseId, { createdAt: ago(6), forms: twins }),
    file(caseId, { mediaType: 'image/jpeg', createdAt: ago(7), status: 'failed', reason: 'no_known_form' }),
    file(caseId, { createdAt: ago(20), status: 'confirmed', forms: [paid], notRead: [{ form: '1099-INT', box: 'box 3', page: 1, amount: 25 }] }),
  ];
}
const PAID: interview.CollectedItem[] = [
  { key: 'income.interest[0].payer', group: 'Interest from First Harbor Bank', label: 'Paid by', value: 'First Harbor Bank' },
  { key: 'income.interest[0].amount', group: 'Interest from First Harbor Bank', label: 'Interest', value: '$312.48' },
];

/** Opening the step starts it afresh. */
export function startDemoDocuments(): InterviewState {
  cases.set(DOCUMENTS_CASE_ID, { documents: samples(DOCUMENTS_CASE_ID), accepted: [...PAID], said: [], readAt: {} });
  return demoDocumentsState(PAID);
}
const demoOf = (caseId: string): Demo => {
  if (caseId === DOCUMENTS_CASE_ID && !cases.has(caseId)) startDemoDocuments();
  if (!cases.has(caseId)) cases.set(caseId, { documents: [], accepted: [], said: [], readAt: {} });
  return cases.get(caseId)!;
};
const find = (id: string) => {
  for (const demo of cases.values()) {
    const doc = demo.documents.find((d) => d.id === id);
    if (doc) return { demo, doc };
  }
  return null;
};
const plain = ({ forms: _forms, notRead: _notRead, ...doc }: Detail): documents.Document => doc;

/** Moves files along with time: two seconds to check, four to read. */
function advance(demo: Demo) {
  for (const doc of demo.documents) {
    const since = Date.now() - (demo.readAt[doc.id] ?? 0);
    if (!['uploaded', 'scanning', 'reading'].includes(doc.status)) continue;
    doc.status = since < 2_000 ? 'scanning' : since < 6_000 ? 'reading' : 'needs_review';
    if (doc.status === 'needs_review' && doc.forms.length === 0) doc.forms = [form('1099_div', ['Pinecone Index Fund', 84.2, 61.1], { unsure: ['qualified'] })];
  }
}

export function demoList(caseId: string): documents.Document[] {
  const demo = demoOf(caseId);
  advance(demo);
  return demo.documents.map(plain);
}

export function demoUpload(caseId: string, { bytes, type }: { bytes: Uint8Array; type: string }): Response {
  const demo = demoOf(caseId);
  if (demo.documents.some((d) => d.sizeBytes === bytes.length && d.status !== 'rejected')) return json(409, { error: 'duplicate_document' });
  const doc = file(caseId, { mediaType: type as documents.MediaType, sizeBytes: bytes.length, status: 'uploaded', createdAt: ago(0), updatedAt: ago(0) });
  demo.documents.unshift(doc);
  demo.readAt[doc.id] = Date.now();
  return json(201, plain(doc));
}

export function demoDetail(id: string): Response {
  const found = find(id);
  if (!found) return json(404, { error: 'document_not_found' });
  advance(found.demo);
  return json(200, found.doc);
}

export function demoReview(id: string, { forms }: z.infer<typeof documents.ReviewRequest>): Response {
  const found = find(id);
  if (!found) return json(404, { error: 'document_not_found' });
  const { demo, doc } = found;
  for (const d of forms) {
    const f = doc.forms.find((x) => x.id === d.id);
    if (!f) return json(400, { error: 'unknown_form' });
    if (d.decision === 'reject') {
      if (f.items.some((i) => i.status === 'recorded')) return json(409, { error: 'already_recorded' });
      Object.assign(f, { decision: 'rejected', flags: [], resembles: [], items: f.items.map((i) => ({ ...i, status: i.value === null ? 'missing' : 'rejected' })) });
      continue;
    }
    if (f.decision === 'accepted') continue;
    const kept = f.items.filter((i) => i.value !== null && !d.drop.includes(i.id));
    if (kept.length === 0) return json(409, { error: 'nothing_to_accept' });
    const name = kept.find((i) => i.field === 'employer_name' || i.field === 'payer');
    if (!name && !d.sameAs) return json(409, { error: 'name_required' });
    if (f.resembles.length > 0 && !d.sameAs && !f.resembles.every((l) => d.separateFrom?.includes(l.ref))) return json(409, { error: 'possible_duplicate', formId: f.id, resembles: f.resembles });
    const [prefix, group] = PREFIX[f.kind];
    const used = new Set([...demo.accepted.map((c) => c.key), 'income.w2[0].wages'].flatMap((k) => (k.startsWith(`${prefix}[`) ? [k.slice(0, k.indexOf(']') + 1)] : [])));
    const place = f.resembles.find((l) => l.ref === d.sameAs)?.place ?? [...Array(20).keys()].map((i) => `${prefix}[${i}]`).find((p) => !used.has(p))!;
    if (!d.sameAs) {
      demo.accepted.push(...kept.map((i) => ({ key: `${place}.${i.field}`, group: `${group} from ${name!.value}`, label: SHEET[i.field] ?? i.label, value: typeof i.value === 'number' ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(i.value) : String(i.value) })));
    }
    Object.assign(f, { decision: 'accepted', flags: f.flags.filter((x) => x === 'more_forms_than_answered'), resembles: [], items: f.items.map((i) => ({ ...i, key: `${place}.${i.field}`, status: i.value === null ? 'missing' : !kept.includes(i) ? 'rejected' : d.sameAs ? 'matched' : 'recorded' })) });
  }
  // What is accepted has a place now, also in the questions about the other forms of the file.
  for (const f of doc.forms) {
    f.resembles = f.resembles.flatMap((l) => {
      const other = l.place === null ? doc.forms.find((x) => x.id === l.ref) : undefined;
      if (other?.decision === 'rejected') return [];
      return [{ ...l, place: other?.decision === 'accepted' ? other.items.find((i) => i.key)!.key!.replace(/\.[^.]+$/, '') : l.place }];
    });
    if (f.resembles.length === 0) f.flags = f.flags.filter((x) => x !== 'possible_duplicate');
  }
  if (doc.forms.every((f) => f.decision)) doc.status = 'confirmed';
  return json(200, doc);
}

export function demoReject(id: string): Response {
  const found = find(id);
  if (!found) return json(404, { error: 'document_not_found' });
  if (found.doc.forms.some((f) => f.items.some((i) => i.status === 'recorded'))) return json(409, { error: 'document_in_use' });
  Object.assign(found.doc, { status: 'rejected', reason: 'wrong_document' });
  return json(200, plain(found.doc));
}

export function demoRetry(id: string): Response {
  const found = find(id);
  if (!found) return json(404, { error: 'document_not_found' });
  if (found.doc.status !== 'failed') return json(409, { error: 'not_failed' });
  Object.assign(found.doc, { status: 'uploaded', reason: null });
  found.demo.readAt[id] = Date.now();
  return json(200, plain(found.doc));
}

/** The interview after a form was accepted. Null leaves a case to the other demo steps. */
export function demoStateOf(caseId: string): InterviewState | null {
  const demo = cases.get(caseId);
  return caseId === DOCUMENTS_CASE_ID && demo ? demoDocumentsState(demo.accepted, demo.said) : demoRead(caseId);
}

export async function demoConfirmed(caseId: string, accepted: boolean): Promise<InterviewState | null> {
  await new Promise((resolve) => setTimeout(resolve, 3_500));
  if (caseId === DOCUMENTS_CASE_ID) demoOf(caseId).said.push(accepted);
  const view = demoView('interview');
  return demoStateOf(caseId) ?? (view.step === 'interview' ? view.interview : null);
}
