import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { cases, documents } from '@cpagent/contracts';
import { HttpError } from '@cpagent/service-kit';
import { createTestAuth, createTestDatabase, memoryAudit } from '@cpagent/service-kit/testing';
import { createAdapters } from '../src/adapters.ts';
import { buildApp } from '../src/app.ts';
import { fakeReader, fakeScanner, sample1099Int, samplePdf, sampleW2 } from '../src/fakes.ts';
import { localStorage } from '../src/local-storage.ts';
import type { AnalyzedDocument } from '../src/mapping.ts';
import type { DocumentsPorts, DocumentReader, FileStorage, MalwareScanner } from '../src/ports.ts';
import { createStore } from '../src/store.ts';
import { createWorker } from '../src/worker.ts';

const TENANT = '00000000-0000-4000-8000-0000000000aa';
const CPA = '00000000-0000-4000-8000-000000000001';
const CLIENT = '00000000-0000-4000-8000-000000000002';
const OTHER = '00000000-0000-4000-8000-000000000003';
let CASE = randomUUID() as string;

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let auth: Awaited<ReturnType<typeof createTestAuth>>;
let audit: ReturnType<typeof memoryAudit>;
let app: ReturnType<typeof buildApp>;
let worker: ReturnType<typeof createWorker>;
let dir: string;
let storage: FileStorage;
/** Makes deleting files fail, as when the storage is down. */
let deleteFails = false;
const kase: cases.CaseAccess = { id: CASE, tenantId: TENANT, clientUserId: CLIENT, taxYear: 2026, status: 'interviewing' };
let consentValid = true;
let facts: cases.Fact[] = [];
let recordError: Error | null = null;
let reader: DocumentReader = fakeReader;
let scanner: MalwareScanner = fakeScanner;

const addFact = (key: string, value: string | number, source: cases.FactSource = { type: 'answer', messageId: 'm1' }) =>
  facts.push({ id: randomUUID(), caseId: CASE, key, value, source, status: 'active', supersedes: null, recordedBy: { type: 'service', id: 'interview' }, createdAt: new Date().toISOString() });

const ports: DocumentsPorts = {
  getCase: async (id) => (id === CASE ? { ...kase, id } : null),
  consentStatus: async () => ({ valid: consentValid, consentId: null, expiresAt: null, reason: consentValid ? 'valid' : 'none' }),
  listFacts: async () => [...facts],
  recordFact: async (_case, req) => {
    if (recordError) throw recordError;
    addFact(req.key, req.value as string | number, req.source);
  },
};

beforeAll(async () => {
  db = await createTestDatabase(fileURLToPath(new URL('../migrations', import.meta.url)));
  auth = await createTestAuth('documents');
  auth.addUser('cpa', { userId: CPA, tenantId: TENANT, role: 'cpa' });
  auth.addUser('client', { userId: CLIENT, tenantId: TENANT, role: 'client' });
  auth.addUser('other', { userId: OTHER, tenantId: TENANT, role: 'client' });
  auth.addUser('other-cpa', { userId: OTHER, tenantId: '00000000-0000-4000-8000-0000000000bb', role: 'cpa' });
  dir = await mkdtemp(join(tmpdir(), 'cpagent-documents-'));
  const files = localStorage(dir, randomBytes(32));
  storage = {
    ...files,
    async delete(ref) {
      if (deleteFails) throw new Error('storage is down');
      await files.delete(ref);
    },
  };
  audit = memoryAudit();
  const store = createStore(db.pool);
  worker = createWorker({ store, audit, ports, storage, scanner: { scan: (b) => scanner.scan(b) }, reader: { read: (f) => reader.read(f) } });
  // Tests start the worker themselves, so each status can be looked at.
  app = buildApp({ store, audit, ports, storage, onWaiting: () => {}, ...auth.deps });
});
afterAll(async () => {
  await app.close();
  await db.drop();
  await rm(dir, { recursive: true, force: true });
});
beforeEach(() => {
  CASE = randomUUID();
  kase.status = 'interviewing';
  consentValid = true;
  facts = [];
  recordError = null;
  deleteFails = false;
  reader = fakeReader;
  scanner = fakeScanner;
  audit.events.length = 0;
});

const upload = async (bytes: Buffer, as = 'client', type = 'application/pdf') =>
  app.inject({ method: 'POST', url: `/cases/${CASE}/documents`, headers: { ...(await auth.asUser(as)), 'content-type': type }, payload: bytes });
const get = async (url: string, as = 'client') => app.inject({ url, headers: await auth.asUser(as) });
const post = async (url: string, payload: object = {}, as = 'client') => app.inject({ method: 'POST', url, headers: await auth.asUser(as), payload });
const detailOf = async (id: string): Promise<documents.DocumentDetail> => (await get(`/documents/${id}`)).json();
/** Uploads a sample and reads it. */
async function ready(name = 'w2') {
  const { id } = (await upload(samplePdf(name))).json();
  await worker.drain();
  const doc = await detailOf(id);
  const items = Object.fromEntries(doc.forms.flatMap((f) => f.items.map((i) => [i.field, i])));
  return { id: id as string, doc, items };
}

const stored = async (id: string) => (await readdir(dir)).some((f) => f.startsWith(id));
const w2 = (o: { name?: string; ein?: string; wages?: number; withheld?: number } = {}): AnalyzedDocument => {
  const sure = { confidence: 0.99, boundingRegions: [{ pageNumber: 1 }] };
  return sampleW2({
    Employer: { valueObject: { Name: { ...sure, valueString: o.name ?? 'Acme Tools' }, IdNumber: { ...sure, valueString: o.ein ?? '11-1111111' } } },
    WagesTipsAndOtherCompensation: { ...sure, valueNumber: o.wages ?? 40000 },
    FederalIncomeTaxWithheld: { ...sure, valueNumber: o.withheld ?? 4000 },
  });
};
const interest = (payer: string, amounts: number[] = [312.48]): AnalyzedDocument => {
  const doc = sample1099Int(amounts);
  doc.fields!['Payer']!.valueObject!['Name']!.valueString = payer;
  return doc;
};
/** Uploads a file in which the reader finds these forms. */
async function readyWith(...found: AnalyzedDocument[]) {
  reader = { read: async () => ({ documents: found }) };
  const { id } = (await upload(samplePdf('w2', randomUUID()))).json();
  await worker.drain();
  const doc = await detailOf(id);
  const box = (field: string, form = 0) => doc.forms[form]!.items.find((i) => i.field === field)!.id;
  return { id: id as string, doc, box };
}
type Answer = { drop?: string[]; separate?: boolean; sameAs?: string };
/** Accepts forms of a document: all of them, or those with an answer. */
const accept = async (d: { id: string; doc: documents.DocumentDetail }, answers: Record<number, Answer> | null = null, as = 'client') =>
  post(`/documents/${d.id}/review`, { forms: d.doc.forms.flatMap((f, i) => (answers && !(i in answers) ? [] : [{ id: f.id, decision: 'accept', ...answers?.[i] }])) }, as);
const rejectForms = async (d: { id: string; doc: documents.DocumentDetail }) => post(`/documents/${d.id}/review`, { forms: d.doc.forms.map((f) => ({ id: f.id, decision: 'reject' })) });
const outcome = (res: { statusCode: number; json(): { error?: string; status?: string } }) => [res.statusCode, res.json().error ?? res.json().status];
const values = () => Object.fromEntries(facts.map((f) => [f.key, f.value]));
const answered = (slot: number, name: string, ein?: string) => {
  addFact(`income.w2[${slot}].employer_name`, name);
  if (ein) addFact(`income.w2[${slot}].employer_ein`, ein);
};

describe('uploading', () => {
  it('takes a file, encrypts it, and audits it without its contents', async () => {
    const res = await upload(samplePdf('w2', 'find me'));
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ caseId: CASE, status: 'uploaded', mediaType: 'application/pdf' });
    const stored = await readFile(join(dir, `${res.json().id}.enc`));
    expect(stored.includes('find me')).toBe(false);
    expect(audit.events).toEqual([expect.objectContaining({ action: 'documents.uploaded', actor: { type: 'user', id: CLIENT } })]);
  });

  it('goes by the bytes, whatever type is declared', async () => {
    expect((await upload(samplePdf('w2'), 'client', 'text/html')).statusCode).toBe(201);
    const res = await upload(Buffer.from('<html></html>'));
    expect([res.statusCode, res.json().error]).toEqual([400, 'unsupported_file']);
    expect((await upload(Buffer.alloc(0))).statusCode).toBe(400);
  });

  it('refuses a file over 10 MB', async () => {
    expect((await upload(Buffer.concat([samplePdf('w2'), Buffer.alloc(10 * 1024 * 1024)]))).statusCode).toBe(413);
  });

  it('refuses the same file twice, and keeps no copy of the second', async () => {
    await upload(samplePdf('w2'));
    const before = (await readdir(dir)).length;
    const res = await upload(samplePdf('w2'));
    expect([res.statusCode, res.json().error]).toEqual([409, 'duplicate_document']);
    expect((await readdir(dir)).length).toBe(before);
  });

  it('needs a valid consent and an open case', async () => {
    consentValid = false;
    expect((await upload(samplePdf('w2'))).json().error).toBe('consent_required');
    consentValid = true;
    kase.status = 'submitted';
    expect((await upload(samplePdf('w2'))).json().error).toBe('case_locked');
  });

  it('is only for the client the case belongs to', async () => {
    expect((await upload(samplePdf('w2'), 'other')).statusCode).toBe(404);
    expect((await upload(samplePdf('w2'), 'cpa')).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: `/cases/${CASE}/documents`, payload: samplePdf('w2') })).statusCode).toBe(401);
  });

  it('saves nothing when the audit fails', async () => {
    const before = (await readdir(dir)).length;
    audit.failNext = true;
    expect((await upload(samplePdf('w2'))).statusCode).toBe(500);
    expect((await get(`/cases/${CASE}/documents`)).json()).toEqual([]);
    expect((await readdir(dir)).length).toBe(before);
  });
});

describe('reading', () => {
  it('goes through scanning and reading to review, and records no facts by itself', async () => {
    const { doc, items } = await ready('mixed');
    expect(doc.status).toBe('needs_review');
    expect(doc.forms.map((f) => f.kind)).toEqual(['w2', '1099_int', '1099_div']);
    expect(items['wages']).toMatchObject({ key: null, value: 58240, box: 'W-2 box 1', page: 1, confidence: 0.97, status: 'open', flags: [] });
    expect(items['qualified']!.flags).toEqual(['low_confidence']);
    expect(facts).toEqual([]);
    expect(audit.events.filter((e) => e.action === 'documents.status_changed' && e.caseId === CASE).map((e) => e.metadata!['to'])).toEqual(['scanning', 'reading', 'needs_review']);
  });

  it('keeps identifiers out of the database and the audit log', async () => {
    await ready('mixed');
    const stored = JSON.stringify([(await db.pool.query('SELECT * FROM document_forms')).rows, (await db.pool.query('SELECT * FROM document_items')).rows, audit.events]);
    expect(stored).not.toMatch(/123-?45-?6789|000123456789|Dana/);
    // Values stay out of the audit log too.
    expect(JSON.stringify(audit.events)).not.toMatch(/58240|Harbor/);
  });

  it('rejects malware and deletes the file', async () => {
    const { id } = (await upload(samplePdf('w2', 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE'))).json();
    await worker.drain();
    expect(await detailOf(id)).toMatchObject({ status: 'rejected', reason: 'malware', forms: [] });
    expect((await readdir(dir)).some((f) => f.startsWith(id))).toBe(false);
  });

  it('does not make up values for a file it cannot recognise', async () => {
    const { id } = (await upload(samplePdf('holiday-photo'))).json();
    await worker.drain();
    expect(await detailOf(id)).toMatchObject({ status: 'failed', reason: 'no_known_form', forms: [] });
  });

  it('does not send the file to the reader once consent is gone', async () => {
    let read = 0;
    reader = { read: async (f) => (read++, fakeReader.read(f)) };
    const { id } = (await upload(samplePdf('w2'))).json();
    consentValid = false;
    await worker.drain();
    expect(await detailOf(id)).toMatchObject({ status: 'failed', reason: 'consent_required' });
    expect(read).toBe(0);
  });

  it('can be retried after a failure', async () => {
    reader = { read: async () => { throw new Error('reader is down'); } };
    const { id } = (await upload(samplePdf('w2'))).json();
    await worker.drain();
    expect(await detailOf(id)).toMatchObject({ status: 'failed', reason: 'read_failed' });
    reader = fakeReader;
    expect((await post(`/documents/${id}/retry`)).json().status).toBe('uploaded');
    await worker.drain();
    expect((await detailOf(id)).status).toBe('needs_review');
    expect((await post(`/documents/${id}/retry`)).statusCode).toBe(409);
  });

  it('picks up a document left behind by a stopped worker, once its lease has run out', async () => {
    const { id } = (await upload(samplePdf('w2'))).json();
    await db.pool.query(`UPDATE documents SET status = 'reading', scanned_at = now(), attempts = 1, lease_token = gen_random_uuid(), lease_expires_at = now() + interval '1 minute' WHERE id = $1`, [id]);
    await worker.drain();
    expect((await detailOf(id)).status).toBe('reading');
    await db.pool.query(`UPDATE documents SET lease_expires_at = now() - interval '1 second' WHERE id = $1`, [id]);
    await worker.drain();
    expect((await detailOf(id)).forms).toHaveLength(1);
    // One that keeps stopping its worker is given up on.
    await db.pool.query(`UPDATE documents SET status = 'reading', attempts = 3, lease_expires_at = NULL WHERE id = $1`, [id]);
    await worker.drain();
    expect(await detailOf(id)).toMatchObject({ status: 'failed', reason: 'interrupted' });
  });

  it('changes nothing when it finishes after losing its claim', async () => {
    const { id } = (await upload(samplePdf('w2'))).json();
    reader = {
      read: async (f) => {
        await post(`/documents/${id}/reject`);
        return fakeReader.read(f);
      },
    };
    await worker.drain();
    expect(await detailOf(id)).toMatchObject({ status: 'rejected', reason: 'wrong_document', forms: [] });
  });
});

describe('accepting a form', () => {
  it('records the whole form with the document as its source, then confirms the document', async () => {
    const d = { ...(await ready('1099-div')) };
    const res = await accept(d);
    expect(res.json()).toMatchObject({ status: 'confirmed', forms: [{ decision: 'accepted' }] });
    // A value read with doubt keeps its flag for the CPA after the client accepts it.
    expect(res.json().forms[0].items[2]).toMatchObject({ key: 'income.dividends[0].qualified', status: 'recorded', flags: ['low_confidence'] });
    expect(facts.map((f) => [f.key, f.value, f.source])).toContainEqual(['income.dividends[0].qualified', 61.1, { type: 'document', documentId: d.id, field: '1099-DIV box 1b, page 1', confidence: 0.71 }]);
    expect(outcome(await accept(d))).toEqual([409, 'already_decided']);
    expect(JSON.stringify(audit.events)).not.toMatch(/61\.1|Pinecone/);
  });

  it('stays in review until every form is decided', async () => {
    const d = await readyWith(w2(), interest('First Harbor Bank'));
    expect(outcome(await accept(d, { 1: {} }))).toEqual([200, 'needs_review']);
    expect(outcome(await accept(d, { 0: {} }))).toEqual([200, 'confirmed']);
  });

  it('leaves out a box the person drops, so the interview asks for it', async () => {
    const d = await readyWith(w2());
    const res = await accept(d, { 0: { drop: [d.box('federal_withholding')] } });
    expect(res.json().forms[0].items.map((i: documents.DocumentItem) => i.status)).toEqual(['recorded', 'recorded', 'recorded', 'rejected']);
    expect(values()).not.toHaveProperty(['income.w2[0].federal_withholding']);
  });

  it('needs a name: without one the interview could give the place to someone else', async () => {
    const d = await readyWith(w2());
    expect(outcome(await accept(d, { 0: { drop: [d.box('employer_name')] } }))).toEqual([409, 'name_required']);
    expect(facts).toEqual([]);
    // Once the client has said whose it is, the rest can follow.
    answered(0, 'Acme Tools');
    const again = await accept(d, { 0: { drop: [d.box('employer_name')], sameAs: 'income.w2[0]' } });
    expect(outcome(again)).toEqual([200, 'confirmed']);
    expect(values()['income.w2[0].wages']).toBe(40000);
  });

  it('refuses values of another tax year, and forms or boxes it does not know', async () => {
    const d = await readyWith({ ...w2(), fields: { ...w2().fields, TaxYear: { valueString: '2025' } } });
    expect(d.doc.forms[0]!.flags).toEqual(['wrong_tax_year']);
    expect(outcome(await accept(d))).toEqual([409, 'wrong_tax_year']);
    expect(outcome(await post(`/documents/${d.id}/review`, { forms: [{ id: randomUUID(), decision: 'accept' }] }))).toEqual([400, 'unknown_form']);
    expect(outcome(await accept(d, { 0: { drop: [randomUUID()] } }))).toEqual([400, 'unknown_item']);
    expect(facts).toEqual([]);
  });

  it('says so when the case no longer takes facts', async () => {
    const d = await readyWith(w2());
    recordError = new HttpError(502, 'case_not_accepting_facts', undefined, 409);
    expect(outcome(await accept(d, null, 'cpa'))).toEqual([409, 'case_not_accepting_facts']);
  });

  it('is safe to repeat when it stopped halfway', async () => {
    const d = await readyWith(w2());
    // The facts reach the case, but noting them here fails.
    audit.failNext = true;
    expect((await accept(d)).statusCode).toBe(500);
    expect(facts).toHaveLength(4);
    expect(outcome(await accept(d))).toEqual([200, 'confirmed']);
    expect(facts).toHaveLength(4);
  });

  it('stops when someone records the same fact at that moment, so the next try sees it', async () => {
    const d = await readyWith(w2());
    recordError = new HttpError(502, 'fact_exists', undefined, 409);
    expect(outcome(await accept(d))).toEqual([409, 'case_changed']);
    recordError = null;
    expect(outcome(await accept(d))).toEqual([200, 'confirmed']);
  });
});

describe('the right employer', () => {
  it('gives a form its own place beside another employer, and warns when there are more forms than the client said', async () => {
    const d = await readyWith(w2());
    addFact('income.w2_count', 1);
    answered(0, 'Beta LLC', '22-2222222');
    const res = await accept(d);
    // The warning stays with the form for the CPA.
    expect(res.json().forms[0].flags).toEqual(['more_forms_than_answered']);
    expect((await detailOf(d.id)).forms[0]!.flags).toEqual(['more_forms_than_answered']);
    expect(values()).toMatchObject({ 'income.w2[0].employer_name': 'Beta LLC', 'income.w2[1].employer_name': 'Acme Tools', 'income.w2[1].wages': 40000 });
    expect(values()).not.toHaveProperty(['income.w2[0].wages']);
  });

  it('completes what the interview has for the same employer, and replaces nothing', async () => {
    answered(0, 'ACME TOOLS', '11-1111111');
    addFact('income.w2[0].wages', 40000);
    const res = await accept(await readyWith(w2()));
    expect(res.json().forms[0].items.map((i: documents.DocumentItem) => i.status)).toEqual(['matched', 'matched', 'matched', 'recorded']);
    expect(facts.filter((f) => f.source.type === 'document').map((f) => f.key)).toEqual(['income.w2[0].federal_withholding']);
  });

  it('records nothing of a form whose amounts differ, until a person says what it is', async () => {
    addFact('income.w2_count', 2);
    answered(0, 'Acme Tools', '11-1111111');
    addFact('income.w2[0].wages', 1500);
    const d = await readyWith(w2());
    expect(d.doc.forms[0]).toMatchObject({ flags: ['unclear_match'], resembles: ['income.w2[0]'] });
    expect(outcome(await accept(d))).toEqual([409, 'unclear_match']);
    expect(facts).toHaveLength(4);
    expect(outcome(await accept(d, { 0: { separate: true } }))).toEqual([200, 'confirmed']);
    expect(values()).toMatchObject({ 'income.w2[0].wages': 1500, 'income.w2[1].wages': 40000, 'income.w2[1].federal_withholding': 4000 });
    expect(values()).not.toHaveProperty(['income.w2[0].federal_withholding']);
  });

  it('keeps the recorded amount when it is the same form, and leaves the difference to the CPA', async () => {
    answered(0, 'Acme Tools', '11-1111111');
    addFact('income.w2[0].wages', 1500);
    const res = await accept(await readyWith(w2()), { 0: { sameAs: 'income.w2[0]' } });
    expect(res.json().forms[0].items[2]).toMatchObject({ status: 'conflict', flags: ['conflict'], value: 40000 });
    expect(values()).toMatchObject({ 'income.w2[0].wages': 1500, 'income.w2[0].federal_withholding': 4000 });
  });

  it('asks when the name agrees but the EIN does not', async () => {
    answered(0, 'Acme Tools', '99-9999999');
    const d = await readyWith(w2());
    expect(outcome(await accept(d))).toEqual([409, 'unclear_match']);
    expect(facts).toHaveLength(2);
  });

  it('names every place in question, also one that would fit', async () => {
    answered(0, 'Acme Tools', '11-1111111');
    addFact('income.w2[0].wages', 1500);
    answered(1, 'Acme Tools');
    const d = await readyWith(w2());
    expect(d.doc.forms[0]!.resembles).toEqual(['income.w2[0]', 'income.w2[1]']);
    expect(outcome(await accept(d, { 0: { sameAs: 'income.w2[1]' } }))).toEqual([200, 'confirmed']);
    expect(values()['income.w2[1].wages']).toBe(40000);
  });

  it('is not stuck when the client corrects the payer before the form is accepted', async () => {
    addFact('income.interest[0].payer', 'First Harbor Bank');
    const d = await readyWith(interest('First Harbor Bank'));
    facts = [];
    addFact('income.interest[0].payer', 'Beta Bank');
    addFact('income.interest[0].amount', 9);
    expect(outcome(await accept(d))).toEqual([200, 'confirmed']);
    expect(values()).toMatchObject({ 'income.interest[0].amount': 9, 'income.interest[1].payer': 'First Harbor Bank', 'income.interest[1].amount': 312.48 });
  });

  it('does not go by an EIN the person dropped', async () => {
    answered(0, 'Acme Tools', '11-1111111');
    const d = await readyWith(w2({ ein: '11-1111117' }));
    expect((await accept(d)).json()).toEqual({ error: 'unclear_match', formId: d.doc.forms[0]!.id, resembles: ['income.w2[0]'] });
    expect(outcome(await accept(d, { 0: { drop: [d.box('employer_ein')] } }))).toEqual([200, 'confirmed']);
    expect(values()).toMatchObject({ 'income.w2[0].employer_ein': '11-1111111', 'income.w2[0].wages': 40000 });
  });

  it('refuses an answer about a form that the case no longer resembles', async () => {
    const d = await readyWith(w2());
    expect(outcome(await accept(d, { 0: { sameAs: 'income.w2[0]' } }))).toEqual([409, 'case_changed']);
    answered(0, 'Beta LLC', '22-2222222');
    expect(outcome(await accept(d, { 0: { sameAs: 'income.w2[0]' } }))).toEqual([409, 'case_changed']);
    expect(facts).toHaveLength(2);
  });
});

describe('the same form twice', () => {
  it.each([
    ['a 1099-INT under a longer name', interest('JPMorgan Chase Bank, N.A.'), { 'income.interest[0].payer': 'Chase', 'income.interest[0].amount': 312.48 }],
    ['a W-2 whose EIN the client has not given', w2({ name: 'Acme Tools Inc' }), { 'income.w2[0].employer_name': 'Acme', 'income.w2[0].wages': 40000 }],
  ])('asks about %s', async (_name, form, known) => {
    for (const [key, value] of Object.entries(known)) addFact(key, value);
    const d = await readyWith(form);
    expect(outcome(await accept(d))).toEqual([409, 'possible_duplicate']);
    expect(values()).toEqual(known);
    const res = await accept(d, { 0: { sameAs: Object.keys(known)[0]!.replace(/\.[a-z_]+$/, '') } });
    expect(outcome(res)).toEqual([200, 'confirmed']);
    expect(Object.keys(values()).filter((k) => /\[1\]/.test(k))).toEqual([]);
  });

  it.each([
    ['the same reading', w2(), w2()],
    ['one amount misread', w2(), w2({ withheld: 4001 })],
    ['a letter misread in a 1099', interest('First Harbor Bank'), interest('First Harbour Bank')],
  ])('asks before recording a second file of one form: %s', async (_name, one, two) => {
    const [first, second] = [await readyWith(one), await readyWith(two)];
    // The first one is not held up by its copy.
    expect(outcome(await accept(first))).toEqual([200, 'confirmed']);
    const before = values();
    expect((await detailOf(second.id)).forms[0]!.flags).toEqual(['possible_duplicate']);
    expect(outcome(await accept(second))).toEqual([409, 'possible_duplicate']);
    expect(values()).toEqual(before);
    expect(outcome(await accept(second, { 0: { separate: true } }))).toEqual([200, 'confirmed']);
    expect(Object.keys(values()).length).toBe(Object.keys(before).length * 2);
  });

  it('makes one form of the copies of a W-2 in one file', async () => {
    const { doc } = await readyWith(w2(), w2(), w2());
    expect(doc.forms.map((f) => f.flags)).toEqual([['copies_merged']]);
  });

  it.each([
    ['two forms', [interest('First Harbor Bank', [400]), interest('First Harbor Bank', [400])]],
    ['two lines of one form', [interest('Pine Bank', [20, 20])]],
  ])('keeps equal 1099s in one file apart, and asks: %s', async (_name, found) => {
    const d = await readyWith(...found);
    expect(d.doc.forms.map((f) => f.flags)).toEqual([[], ['possible_duplicate']]);
    expect(outcome(await accept(d))).toEqual([409, 'possible_duplicate']);
    expect(facts).toEqual([]);
    expect(outcome(await accept(d, { 0: {}, 1: { separate: true } }))).toEqual([200, 'confirmed']);
    expect(facts.filter((f) => f.key.endsWith('.amount'))).toHaveLength(2);
  });

  it('lets two different W-2s from one employer through', async () => {
    expect(outcome(await accept(await readyWith(w2(), w2({ wages: 1500, withheld: 90 }))))).toEqual([200, 'confirmed']);
    expect([values()['income.w2[0].wages'], values()['income.w2[1].wages']]).toEqual([40000, 1500]);
  });

  it('records one of two copies accepted at the same moment', async () => {
    const results = await Promise.all([await readyWith(w2()), await readyWith(w2())].map((d) => accept(d)));
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(facts.filter((f) => f.key.endsWith('.wages'))).toHaveLength(1);
  });

  it('does not count a document that was rejected', async () => {
    const [first, second] = [await readyWith(w2()), await readyWith(w2())];
    await post(`/documents/${first.id}/reject`);
    expect(outcome(await accept(second))).toEqual([200, 'confirmed']);
  });
});

describe('random cases', () => {
  /** The same numbers on every run, so a failure can be repeated. */
  function random(seed: number) {
    const next = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
    return { chance: (p: number) => next() < p, pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]! };
  }

  /** The papers in the client's drawer: some from one employer, some with equal amounts. */
  type Paper = { kind: 'w2' | 'interest'; company: number; wages: number; withheld: number };
  const NAMES = [['Acme Tools', 'Acme', 'ACME TOOLS INC.'], ['Beta LLC', 'Beta', 'Betta LLC'], ['Harbor Bank', 'Harbour Bank', 'First Harbor Bank, N.A.']];
  const EINS = ['11-1111111', '22-2222222', '33-3333333'];
  const companyOf = (v: unknown) => [NAMES.findIndex((n) => n.includes(v as string)), EINS.indexOf(v as string)].find((i) => i >= 0);

  // For a longer search: RANDOM_CASES=200 npx vitest run -t random
  it.each(Array.from({ length: Number(process.env['RANDOM_CASES'] ?? 6) }, (_, i) => i + 1))('keeps amounts with their employer and counts no form twice (%i)', async (seed) => {
    const r = random(seed);
    const papers: Paper[] = Array.from({ length: 4 }, () => ({ kind: r.pick(['w2', 'interest'] as const), company: r.pick([0, 1, 2]), wages: r.pick([400, 400, 1500, 40000]), withheld: r.pick([0, 35, 35, 90]) }));
    const paperOf = new Map<string, Paper>();
    const typed = new Map<string, Paper>();
    const waiting: Array<{ d: Awaited<ReturnType<typeof readyWith>>; papers: Paper[] }> = [];
    const log: string[] = [];
    const slotOf = (key: string) => key.slice(0, key.lastIndexOf('.'));
    /** Whose paper the values in a place come from. */
    const holder = (slot: string) => {
      const f = facts.find((x) => slotOf(x.key) === slot && x.source.type === 'document');
      return (f?.source.type === 'document' && paperOf.get(`${f.source.documentId} ${slot}`)) || typed.get(slot);
    };

    const actions = {
      /** The interview types a value from a paper: into the place it began for it, or a new one. */
      interview() {
        const paper = r.pick(papers);
        const prefix = `income.${paper.kind}`;
        const slots = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => `${prefix}[${i}]`);
        const slot = slots.find((s) => holder(s) === paper) ?? slots.find((s) => !holder(s))!;
        const name = paper.kind === 'w2' ? 'employer_name' : 'payer';
        if (!holder(slot)) typed.set(slot, paper);
        const boxes: Array<[string, string | number]> = paper.kind === 'w2'
          ? [[name, r.pick(NAMES[paper.company]!)], ['employer_ein', EINS[paper.company]!], ['wages', paper.wages], ['federal_withholding', paper.withheld]]
          : [[name, r.pick(NAMES[paper.company]!)], ['amount', paper.wages]];
        // The name comes first, as in the interview.
        const open = boxes.filter(([f]) => !(`${slot}.${f}` in values()));
        for (const [field, value] of open.slice(0, r.pick([1, 2, 4]))) addFact(`${slot}.${field}`, value);
        log.push(`typed ${slot} from paper ${papers.indexOf(paper)}`);
      },
      async upload() {
        const found = Array.from({ length: r.pick([1, 1, 2]) }, () => r.pick(papers));
        const d = await readyWith(...found.map((p) => {
          const name = r.pick(NAMES[p.company]!);
          if (p.kind === 'interest') return interest(name, [p.wages]);
          const form = w2({ name, ein: EINS[p.company], wages: p.wages, withheld: r.chance(0.2) ? p.withheld + 1 : p.withheld });
          if (r.chance(0.3)) delete form.fields!['Employer']!.valueObject!['IdNumber'];
          return form;
        }));
        // Copies of a W-2 in one file may have become one form.
        const left = d.doc.forms.length === found.length ? found : [found[0]!];
        waiting.push({ d, papers: left });
        log.push(`uploaded papers ${found.map((p) => papers.indexOf(p))}`);
      },
      /** The person knows which paper is which, and answers truthfully when asked. */
      async review() {
        const next = r.pick(waiting);
        if (!next) return;
        const { d } = next;
        const i = r.pick(d.doc.forms.map((_, n) => n));
        const paper = next.papers[i]!;
        const drop = r.chance(0.25) ? [r.pick(d.doc.forms[i]!.items.filter((x) => x.value !== null)).id] : [];
        let res = await accept(d, { [i]: { drop } });
        if (['possible_duplicate', 'unclear_match'].includes(res.json().error)) {
          const same = res.json().resembles.find((slot: string) => holder(slot) === paper);
          res = await accept(d, { [i]: { drop, ...(same ? { sameAs: same } : { separate: true }) } });
        }
        // Also after a review that failed halfway: its facts are in the case.
        for (const f of facts) if (f.source.type === 'document' && f.source.documentId === d.id && !paperOf.has(`${d.id} ${slotOf(f.key)}`)) paperOf.set(`${d.id} ${slotOf(f.key)}`, paper);
        log.push(`review paper ${papers.indexOf(paper)}: ${outcome(res)}`);
      },
      async failHalfway() {
        audit.failNext = true;
        await actions.review();
        audit.failNext = false;
      },
    };

    for (let step = 0; step < 25; step++) {
      await actions[r.pick(['interview', 'upload', 'review', 'review', 'review', 'failHalfway'] as const)]();
      const amounts = facts.filter((f) => /\.(wages|federal_withholding|amount)$/.test(f.key));
      for (const f of amounts.filter((x) => x.source.type === 'document')) {
        const paper = holder(slotOf(f.key))!;
        const whose = facts.filter((x) => slotOf(x.key) === slotOf(f.key)).map((x) => companyOf(x.value)).filter((c) => c !== undefined);
        expect(whose.every((c) => c === paper.company), `employer of ${f.key}\n${log.join('\n')}`).toBe(true);
      }
      const places = new Map<Paper, Set<string>>();
      for (const f of amounts) {
        const paper = holder(slotOf(f.key))!;
        places.set(paper, (places.get(paper) ?? new Set()).add(slotOf(f.key)));
      }
      for (const [paper, slots] of places) expect([...slots], `paper ${papers.indexOf(paper)} twice\n${log.join('\n')}`).toHaveLength(1);
    }
  });
});

describe('a fact and its document', () => {
  it('does not reject a document or form whose facts reached the case before something failed', async () => {
    const d = await readyWith(w2());
    audit.failNext = true;
    expect((await accept(d)).statusCode).toBe(500);
    expect(outcome(await post(`/documents/${d.id}/reject`))).toEqual([409, 'document_in_use']);
    expect(await stored(d.id)).toBe(true);
    expect(outcome(await rejectForms(d))).toEqual([409, 'already_recorded']);
    expect(outcome(await accept(d))).toEqual([200, 'confirmed']);
    expect(facts).toHaveLength(4);
  });

  it('can be decided again, or rejected, while nothing was recorded from it', async () => {
    const d = await readyWith(w2());
    expect(outcome(await rejectForms(d))).toEqual([200, 'confirmed']);
    for (const [field, value] of [['employer_name', 'Acme'], ['employer_ein', '11-1111111'], ['wages', 1], ['federal_withholding', 2]] as const) addFact(`income.w2[0].${field}`, value);
    expect((await detailOf(d.id)).forms[0]).toMatchObject({ decision: 'rejected', resembles: ['income.w2[0]'] });
    // Only conflicts and matches.
    const same = { 0: { sameAs: 'income.w2[0]' } };
    expect(outcome(await accept(d, same))).toEqual([200, 'confirmed']);
    expect(outcome(await accept(d, same))).toEqual([409, 'already_decided']);
    expect(outcome(await rejectForms(d))).toEqual([200, 'confirmed']);
    expect(outcome(await accept(d, same))).toEqual([200, 'confirmed']);
    expect(facts).toHaveLength(4);
    expect(outcome(await post(`/documents/${d.id}/reject`))).toEqual([200, 'rejected']);
  });

  it('keeps trying to delete the file of a rejected document, and never hands it out', async () => {
    const { id } = await readyWith(w2());
    deleteFails = true;
    expect((await post(`/documents/${id}/reject`)).statusCode).toBe(200);
    expect(await stored(id)).toBe(true);
    expect((await get(`/documents/${id}/file`, 'cpa')).statusCode).toBe(404);
    await worker.drain();
    expect(await stored(id)).toBe(true);
    deleteFails = false;
    await worker.drain();
    expect(await stored(id)).toBe(false);
  });

  it('does the same for malware', async () => {
    deleteFails = true;
    const { id } = (await upload(samplePdf('w2', 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE'))).json();
    await worker.drain();
    expect(await detailOf(id)).toMatchObject({ status: 'rejected', reason: 'malware' });
    expect(await stored(id)).toBe(true);
    expect((await get(`/documents/${id}/file`, 'cpa')).statusCode).toBe(404);
    deleteFails = false;
    await worker.drain();
    expect(await stored(id)).toBe(false);
  });
});

describe('access, files and rejecting', () => {
  it('hides documents from other clients and other practices', async () => {
    const { id } = await ready();
    for (const as of ['other', 'other-cpa']) {
      for (const url of [`/documents/${id}`, `/cases/${CASE}/documents`]) expect((await get(url, as)).statusCode, `${as} ${url}`).toBe(404);
      expect((await post(`/documents/${id}/review`, { forms: [{ id: randomUUID(), decision: 'accept' }] }, as)).statusCode).toBe(404);
      expect((await post(`/documents/${id}/reject`, {}, as)).statusCode).toBe(404);
    }
    expect((await get(`/documents/${id}/file`, 'other-cpa')).statusCode).toBe(404);
    // The same answer as for a document that does not exist.
    expect((await get(`/documents/${id}`, 'other')).json()).toEqual((await get(`/documents/${randomUUID()}`, 'other')).json());
    expect((await get(`/documents/${id}`, 'cpa')).statusCode).toBe(200);
  });

  it('gives the file to the CPA only, after scanning, and only once the audit is saved', async () => {
    const { id: waiting } = (await upload(samplePdf('w2', 'waiting'))).json();
    expect((await get(`/documents/${waiting}/file`, 'cpa')).json().error).toBe('not_scanned');
    await worker.drain();
    const res = await get(`/documents/${waiting}/file`, 'cpa');
    expect(res.rawPayload.equals(samplePdf('w2', 'waiting'))).toBe(true);
    expect(res.headers).toMatchObject({ 'content-type': 'application/pdf', 'content-disposition': 'attachment', 'cache-control': 'no-store' });
    expect((await get(`/documents/${waiting}/file`, 'client')).statusCode).toBe(403);
    audit.failNext = true;
    expect((await get(`/documents/${waiting}/file`, 'cpa')).statusCode).toBe(500);
  });

  it('deletes the file of a rejected document, unless a fact came from it', async () => {
    const { id } = await ready();
    expect((await post(`/documents/${id}/reject`)).json()).toMatchObject({ status: 'rejected', reason: 'wrong_document' });
    expect((await readdir(dir)).some((f) => f.startsWith(id))).toBe(false);
    // The same file may be sent again, and takes the same place.
    const again = await ready();
    await accept(again);
    expect((await post(`/documents/${again.id}/reject`)).json().error).toBe('document_in_use');
  });

  it('audits every read', async () => {
    const { id } = await ready();
    audit.events.length = 0;
    await get(`/cases/${CASE}/documents`, 'cpa');
    await get(`/documents/${id}`, 'cpa');
    await get(`/documents/${id}/file`, 'cpa');
    expect(audit.events.map((e) => e.action)).toEqual(['documents.list_viewed', 'documents.viewed', 'documents.file_opened']);
  });
});

describe('local storage and adapters', () => {
  it('does not open a file moved to another document', async () => {
    const a = { id: randomUUID(), tenantId: TENANT, caseId: CASE };
    await storage.put(a, Buffer.from('made up'));
    expect((await storage.get(a))!.toString()).toBe('made up');
    await expect(storage.get({ ...a, caseId: randomUUID() })).rejects.toThrow();
    expect(await storage.get({ ...a, id: randomUUID() })).toBeNull();
  });

  it('refuses to start in production with the stand-ins, or without a key', () => {
    const key = randomBytes(32).toString('base64');
    expect(() => createAdapters({ NODE_ENV: 'production', DOCUMENTS_LOCAL_DIR: dir, DOCUMENTS_LOCAL_KEY_B64: key })).toThrow(/not allowed in production/);
    expect(() => createAdapters({ NODE_ENV: 'development', DOCUMENTS_LOCAL_DIR: dir, DOCUMENTS_LOCAL_KEY_B64: undefined })).toThrow(/required/);
    expect(createAdapters({ NODE_ENV: 'development', DOCUMENTS_LOCAL_DIR: dir, DOCUMENTS_LOCAL_KEY_B64: key }).reader).toBe(fakeReader);
  });
});
