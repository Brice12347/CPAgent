import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { documents } from '@cpagent/contracts';
import { HttpError } from '@cpagent/service-kit';
import { createAdapters } from '../src/adapters.ts';
import { fakeReader, samplePdf } from '../src/fakes.ts';
import { CLIENT, CPA, TENANT, createHarness, interest, w2, type Harness } from './harness.ts';

let t: Harness;
beforeAll(async () => {
  t = await createHarness();
});
afterAll(() => t.close());
beforeEach(() => t.newCase());

type Detail = documents.DocumentDetail;
type Answer = { drop?: string[]; separateFrom?: string[]; sameAs?: string; decision?: 'reject' };
type Res = Awaited<ReturnType<Harness['post']>>;
const outcome = (res: Res) => [res.statusCode, res.json().error ?? res.json().status];
/** Decides forms of a document by their number. `drop` takes field names. Without answers, all are accepted. */
const review = (d: Detail, answers: Record<number, Answer> = Object.fromEntries(d.forms.map((_, i) => [i, {}])), as = 'client') =>
  t.post(
    `/documents/${d.id}/review`,
    { forms: Object.entries(answers).map(([i, a]) => ({ decision: 'accept', ...a, id: d.forms[+i]!.id, ...(a.drop ? { drop: d.forms[+i]!.items.filter((x) => a.drop!.includes(x.field)).map((x) => x.id) } : {}) })) },
    as,
  );
const places = (res: Res) => (res.json() as documents.ReviewQuestion).resembles.map((r) => r.place);
/** Everything that was shown, as the answer "separate". */
const separate = (from: { resembles: documents.LookAlike[] }) => ({ separateFrom: from.resembles.map((r) => r.ref) });
const same = (from: { resembles: documents.LookAlike[] }, place?: string) => ({ sameAs: from.resembles.find((r) => !place || r.place === place)!.ref });
const statuses = (d: Detail, form = 0) => Object.fromEntries(d.forms[form]!.items.map((i) => [i.field, i.status]));
const typed = (place: string, values: Record<string, string | number>) => t.typed(Object.fromEntries(Object.entries(values).map(([k, v]) => [`income.${place}.${k}`, v])));
/** Fails one call to the case service: before it is made, or after it has done its work. */
const failOnce = (path: RegExp, when: 'before' | 'after') => {
  t.around = async (call, p) => {
    if (!path.test(p)) return call();
    t.around = null;
    if (when === 'after') await call();
    throw new HttpError(502, 'upstream_unavailable');
  };
};
const ACME = { employer_name: 'Acme Tools', employer_ein: '11-1111111' };

describe('uploading', () => {
  it('takes a file, encrypts it, and audits it without its contents', async () => {
    const res = await t.upload(samplePdf('w2', 'find me'));
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ caseId: t.caseId, status: 'uploaded', mediaType: 'application/pdf' });
    expect((await readFile(join(t.dir, `${res.json().id}.enc`))).includes('find me')).toBe(false);
    expect(t.audit.events).toEqual([expect.objectContaining({ action: 'documents.uploaded', actor: { type: 'user', id: CLIENT } })]);
  });

  it('goes by the bytes, whatever type is declared', async () => {
    expect((await t.upload(samplePdf('w2'), 'client', 'text/html')).statusCode).toBe(201);
    expect(outcome(await t.upload(Buffer.from('<html></html>')))).toEqual([400, 'unsupported_file']);
    expect((await t.upload(Buffer.alloc(0))).statusCode).toBe(400);
    expect((await t.upload(Buffer.concat([samplePdf('w2'), Buffer.alloc(10 * 1024 * 1024)]))).statusCode).toBe(413);
  });

  it('refuses the same file twice, and keeps no copy of the second', async () => {
    await t.upload(samplePdf('w2'));
    const before = (await readdir(t.dir)).length;
    expect(outcome(await t.upload(samplePdf('w2')))).toEqual([409, 'duplicate_document']);
    expect((await readdir(t.dir)).length).toBe(before);
  });

  it('needs a valid consent and an open case, and only the client of the case may do it', async () => {
    t.consentValid = false;
    expect(outcome(await t.upload(samplePdf('w2')))).toEqual([409, 'consent_required']);
    t.consentValid = true;
    expect((await t.upload(samplePdf('w2'), 'other')).statusCode).toBe(404);
    expect((await t.upload(samplePdf('w2'), 'cpa')).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'POST', url: `/cases/${t.caseId}/documents`, payload: samplePdf('w2') })).statusCode).toBe(401);
    await t.setStatus('submitted');
    expect(outcome(await t.upload(samplePdf('w2')))).toEqual([409, 'case_locked']);
  });

  it('saves nothing when the audit fails', async () => {
    const before = (await readdir(t.dir)).length;
    t.audit.failNext = true;
    expect((await t.upload(samplePdf('w2'))).statusCode).toBe(500);
    expect((await t.get(`/cases/${t.caseId}/documents`)).json()).toEqual([]);
    expect((await readdir(t.dir)).length).toBe(before);
  });
});

describe('reading', () => {
  const read = async (name: string, note = '') => {
    const { id } = (await t.upload(samplePdf(name, note))).json();
    await t.worker.drain();
    return t.detail(id);
  };

  it('goes through scanning and reading to review, and records no facts by itself', async () => {
    const doc = await read('mixed');
    expect(doc.status).toBe('needs_review');
    expect(doc.forms.map((f) => f.kind)).toEqual(['w2', '1099_int', '1099_div']);
    expect(doc.forms[0]!.items.find((i) => i.field === 'wages')).toMatchObject({ key: null, value: 58240, box: 'W-2 box 1', page: 1, confidence: 0.97, status: 'open', flags: [] });
    expect(doc.forms[2]!.items.find((i) => i.field === 'qualified')!.flags).toEqual(['low_confidence']);
    expect(await t.facts()).toEqual([]);
    expect(t.audit.events.filter((e) => e.action === 'documents.status_changed' && e.caseId === t.caseId).map((e) => e.metadata!['to'])).toEqual(['scanning', 'reading', 'needs_review']);
  });

  it('keeps identifiers out of the database and the audit log', async () => {
    await read('mixed');
    const rows = await Promise.all(['document_forms', 'document_items', 'document_not_read'].map(async (table) => (await t.db.pool.query(`SELECT * FROM ${table}`)).rows));
    expect(JSON.stringify([rows, t.audit.events])).not.toMatch(/123-?45-?6789|000123456789|Dana/);
    // Values stay out of the audit log too.
    expect(JSON.stringify(t.audit.events)).not.toMatch(/58240|Harbor/);
  });

  it('rejects malware and deletes the file', async () => {
    const doc = await read('w2', 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE');
    expect(doc).toMatchObject({ status: 'rejected', reason: 'malware', forms: [] });
    expect(await t.stored(doc.id)).toBe(false);
  });

  it('does not make up values for a file it cannot recognise', async () => {
    expect(await read('holiday-photo')).toMatchObject({ status: 'failed', reason: 'no_known_form', forms: [], notRead: [] });
  });

  it('does not send the file to the reader once consent is gone', async () => {
    let reads = 0;
    t.reader = { read: async (f) => (reads++, fakeReader.read(f)) };
    const { id } = (await t.upload(samplePdf('w2'))).json();
    t.consentValid = false;
    await t.worker.drain();
    expect(await t.detail(id)).toMatchObject({ status: 'failed', reason: 'consent_required' });
    expect(reads).toBe(0);
  });

  it('can be retried after a failure', async () => {
    t.reader = { read: async () => { throw new Error('reader is down'); } };
    const { id, ...doc } = await read('w2');
    expect(doc).toMatchObject({ status: 'failed', reason: 'read_failed' });
    t.reader = fakeReader;
    expect((await t.post(`/documents/${id}/retry`)).json().status).toBe('uploaded');
    await t.worker.drain();
    expect((await t.detail(id)).status).toBe('needs_review');
    expect((await t.post(`/documents/${id}/retry`)).statusCode).toBe(409);
  });

  it('picks up a document left behind by a stopped worker, once its lease has run out', async () => {
    const { id } = (await t.upload(samplePdf('w2'))).json();
    await t.db.pool.query(`UPDATE documents SET status = 'reading', scanned_at = now(), attempts = 1, lease_token = gen_random_uuid(), lease_expires_at = now() + interval '1 minute' WHERE id = $1`, [id]);
    await t.worker.drain();
    expect((await t.detail(id)).status).toBe('reading');
    await t.db.pool.query(`UPDATE documents SET lease_expires_at = now() - interval '1 second' WHERE id = $1`, [id]);
    await t.worker.drain();
    expect((await t.detail(id)).forms).toHaveLength(1);
    // One that keeps stopping its worker is given up on.
    await t.db.pool.query(`UPDATE documents SET status = 'reading', attempts = 3, lease_expires_at = NULL WHERE id = $1`, [id]);
    await t.worker.drain();
    expect(await t.detail(id)).toMatchObject({ status: 'failed', reason: 'interrupted' });
  });

  it('changes nothing when it finishes after losing its claim', async () => {
    const { id } = (await t.upload(samplePdf('w2'))).json();
    t.reader = {
      read: async (f) => {
        await t.post(`/documents/${id}/reject`);
        return fakeReader.read(f);
      },
    };
    await t.worker.drain();
    expect(await t.detail(id)).toMatchObject({ status: 'rejected', reason: 'wrong_document', forms: [] });
  });

  it('lists what is on the paper but not recorded', async () => {
    const bank = interest('First Harbor Bank', [10]);
    bank.fields!['Transactions']!.valueArray![0]!.valueObject!['Box3'] = { valueNumber: 700, boundingRegions: [{ pageNumber: 3 }] };
    const nec = { docType: 'tax.us.1099NEC', fields: { Box1: { valueNumber: 9000, boundingRegions: [{ pageNumber: 2 }] } } };
    const doc = await t.ready(w2(), nec, bank);
    expect(doc.forms).toHaveLength(2);
    expect(doc.notRead).toEqual([{ form: '1099-NEC', box: null, page: 2, amount: null }, { form: '1099-INT', box: 'box 3', page: 3, amount: 700 }]);
    // Also when there is nothing else in the file.
    expect(await t.ready(nec)).toMatchObject({ status: 'failed', reason: 'no_known_form', notRead: [{ form: '1099-NEC' }] });
  });
});

describe('accepting a form', () => {
  it('records the whole form for the person, with the document as its source', async () => {
    const doc = await t.ready(w2());
    const res = await review(doc);
    expect(res.json()).toMatchObject({ status: 'confirmed', forms: [{ decision: 'accepted', flags: [] }] });
    expect((await t.facts()).find((f) => f.key === 'income.w2[0].wages')).toMatchObject({
      value: 40000,
      source: { type: 'document', documentId: doc.id, formId: doc.forms[0]!.id, field: 'W-2 box 1, page 1', confidence: 0.99 },
      recordedBy: { type: 'user', id: CLIENT },
    });
    expect((await t.get(`/cases/${t.caseId}/documents`)).json()).toEqual([expect.objectContaining({ id: doc.id, status: 'confirmed' })]);
    expect(t.caseAudit.events.filter((e) => e.action === 'case.form_recorded')).toEqual([expect.objectContaining({ actor: { type: 'user', id: CLIENT } })]);
    expect(JSON.stringify([t.audit.events, t.caseAudit.events])).not.toMatch(/40000|Acme/);
  });

  it('stays in review until every form is decided', async () => {
    const doc = await t.ready(w2(), interest('First Harbor Bank'));
    expect(outcome(await review(doc, { 1: {} }))).toEqual([200, 'needs_review']);
    expect(outcome(await review(doc, { 0: {} }))).toEqual([200, 'confirmed']);
  });

  it('leaves out a box the person drops, so the interview asks for it', async () => {
    const res = await review(await t.ready(w2()), { 0: { drop: ['federal_withholding'] } });
    expect(statuses(res.json())).toEqual({ employer_name: 'recorded', employer_ein: 'recorded', wages: 'recorded', federal_withholding: 'rejected' });
    expect(await t.values()).not.toHaveProperty(['income.w2[0].federal_withholding']);
  });

  it('needs a name: without one the interview could give the place to someone else', async () => {
    const doc = await t.ready(w2());
    expect(outcome(await review(doc, { 0: { drop: ['employer_name'] } }))).toEqual([409, 'name_required']);
    // Once the client has said whose it is, the rest can follow.
    await typed('w2[0]', { employer_name: 'Acme Tools' });
    const asked = await review(doc, { 0: { drop: ['employer_name'] } });
    expect(outcome(asked)).toEqual([409, 'unclear_match']);
    expect(outcome(await review(doc, { 0: { drop: ['employer_name'], ...same(asked.json()) } }))).toEqual([200, 'confirmed']);
    expect((await t.values())['income.w2[0].wages']).toBe(40000);
  });

  it('refuses values of another tax year, and forms or boxes it does not know', async () => {
    const doc = await t.ready({ ...w2(), fields: { ...w2().fields, TaxYear: { valueString: '2025' } } });
    expect(doc.forms[0]!.flags).toEqual(['wrong_tax_year']);
    expect(outcome(await review(doc))).toEqual([409, 'wrong_tax_year']);
    const send = (form: object) => t.post(`/documents/${doc.id}/review`, { forms: [form] });
    expect(outcome(await send({ id: randomUUID(), decision: 'accept' }))).toEqual([400, 'unknown_form']);
    expect(outcome(await send({ id: doc.forms[0]!.id, decision: 'accept', drop: [randomUUID()] }))).toEqual([400, 'unknown_item']);
    expect(await t.facts()).toEqual([]);
  });

  it('is open to the CPA until the case is closed, and to the client only during the interview', async () => {
    const [a, b] = [await t.ready(w2()), await t.ready(interest('First Harbor Bank'))];
    for (const status of ['submitted', 'in_review'] as const) {
      await t.setStatus(status);
      expect(outcome(await review(a))).toEqual([409, 'case_locked']);
    }
    expect(outcome(await review(a, undefined, 'cpa'))).toEqual([200, 'confirmed']);
    expect((await t.facts())[0]!.recordedBy).toEqual({ type: 'user', id: CPA });
    expect(t.caseAudit.events.at(-1)!.actor).toEqual({ type: 'user', id: CPA });
    await t.setStatus('closed');
    expect(outcome(await review(b, undefined, 'cpa'))).toEqual([409, 'case_closed']);
    // Accepted before the interview has begun: the case service says no.
    await t.setStatus('open');
    expect(outcome(await review(b))).toEqual([409, 'case_not_accepting_facts']);
  });

  it('shows how the case stands now, when a fact is changed later', async () => {
    const doc = await t.ready(w2());
    await review(doc);
    await expect(t.typed({ 'income.w2[0].wages': 1 })).rejects.toThrow('fact_confirmed');
    await t.caseDb.pool.query(`UPDATE facts SET value = '1', source = '{"type":"cpa","note":"checked"}' WHERE case_id = $1 AND key = 'income.w2[0].wages'`, [t.caseId]);
    expect(statuses(await t.detail(doc.id))).toMatchObject({ wages: 'conflict', federal_withholding: 'recorded' });
  });
});

describe('the right employer', () => {
  it('gives a form its own place beside another employer, and warns when there are more forms than the client said', async () => {
    const doc = await t.ready(w2());
    await t.typed({ 'income.w2_count': 1 });
    await typed('w2[0]', { employer_name: 'Beta LLC', employer_ein: '22-2222222' });
    expect((await review(doc)).json().forms[0].flags).toEqual(['more_forms_than_answered']);
    expect((await t.detail(doc.id)).forms[0]!.flags).toEqual(['more_forms_than_answered']);
    expect(await t.values()).toMatchObject({ 'income.w2[1].employer_name': 'Acme Tools', 'income.w2[1].wages': 40000 });
    expect(await t.values()).not.toHaveProperty(['income.w2[0].wages']);
  });

  it('completes what the interview has for the same employer, and replaces nothing', async () => {
    await typed('w2[0]', { ...ACME, employer_name: 'ACME TOOLS', wages: 40000 });
    expect(statuses((await review(await t.ready(w2()))).json())).toEqual({ employer_name: 'matched', employer_ein: 'matched', wages: 'matched', federal_withholding: 'recorded' });
  });

  it('records nothing of a form whose amounts differ, until a person says what it is', async () => {
    await typed('w2[0]', { ...ACME, wages: 1500 });
    const doc = await t.ready(w2());
    expect(doc.forms[0]).toMatchObject({ flags: ['unclear_match'], resembles: [{ place: 'income.w2[0]' }] });
    expect(outcome(await review(doc))).toEqual([409, 'unclear_match']);
    expect(await t.facts()).toHaveLength(3);
    expect(outcome(await review(doc, { 0: separate(doc.forms[0]!) }))).toEqual([200, 'confirmed']);
    expect(await t.values()).toMatchObject({ 'income.w2[0].wages': 1500, 'income.w2[1].wages': 40000 });
  });

  it('keeps the recorded amount when it is the same form, and leaves the difference to the CPA', async () => {
    await typed('w2[0]', { ...ACME, wages: 1500 });
    const doc = await t.ready(w2());
    const res = await review(doc, { 0: same(doc.forms[0]!) });
    expect(res.json().forms[0].items[2]).toMatchObject({ status: 'conflict', flags: ['conflict'], value: 40000 });
    expect(await t.values()).toMatchObject({ 'income.w2[0].wages': 1500, 'income.w2[0].federal_withholding': 4000 });
  });

  it('asks when the name agrees but the EIN does not, and does not go by an EIN the person dropped', async () => {
    await typed('w2[0]', ACME);
    const doc = await t.ready(w2({ ein: '11-1111117' }));
    expect(outcome(await review(doc))).toEqual([409, 'unclear_match']);
    expect(outcome(await review(doc, { 0: { drop: ['employer_ein'] } }))).toEqual([200, 'confirmed']);
    expect(await t.values()).toMatchObject({ 'income.w2[0].employer_ein': '11-1111111', 'income.w2[0].wages': 40000 });
  });

  it('asks when only one digit of the EIN is different, also under another name', async () => {
    await typed('w2[0]', ACME);
    expect((await t.ready(w2({ name: 'Acme', ein: '11-1111117' }))).forms[0]!.flags).toEqual(['unclear_match']);
    expect((await t.ready(w2({ name: 'Beta', ein: '11-1111177' }))).forms[0]!.flags).toEqual([]);
  });

  it('asks when the typed EIN has two wrong digits and the name is shortened', async () => {
    await typed('w2[0]', { employer_name: 'Acme Tools', employer_ein: '12-3456798' });
    const doc = await t.ready(w2({ name: 'Acme Tools, Inc.', ein: '12-3456789' }));
    expect(outcome(await review(doc))).toEqual([409, 'unclear_match']);
    expect(await t.facts()).toHaveLength(2);
  });

  it('asks when the EIN agrees but the name is another one', async () => {
    await typed('w2[0]', { ...ACME, employer_name: 'Beta LLC' });
    const doc = await t.ready(w2());
    expect(outcome(await review(doc))).toEqual([409, 'unclear_match']);
    // A trade name: the person says it is the same employer.
    expect(outcome(await review(doc, { 0: same(doc.forms[0]!) }))).toEqual([200, 'confirmed']);
  });

  it.each([['Citi', 'Citibank, N.A.'], ['Citi', 'Citibank'], ['Citibank', 'Citi'], ['Door Dash', 'DoorDash Inc'], ['Wal-Mart', 'Walmart Inc'], ['JP Morgan', 'JPMorganChase']])('knows %s and %s may be the same payer', async (said, printed) => {
    await typed('interest[0]', { payer: said, amount: 300 });
    expect(outcome(await review(await t.ready(interest(printed))))).toEqual([409, 'unclear_match']);
  });

  it('is not stopped by a fact beyond the places it uses', async () => {
    await t.typed({ 'income.w2[20].wages': 1 });
    expect(outcome(await review(await t.ready(w2())))).toEqual([200, 'confirmed']);
  });

  it('refuses a form of which every box is dropped', async () => {
    const doc = await t.ready(w2());
    expect(outcome(await review(doc, { 0: { drop: ['employer_name', 'employer_ein', 'wages', 'federal_withholding'] } }))).toEqual([409, 'nothing_to_accept']);
  });

  it('[9] records nothing when the employer changes while the form is being accepted', async () => {
    await typed('w2[0]', { employer_name: 'Acme Tools' });
    const doc = await t.ready(w2());
    t.around = async (call, path) => {
      if (path.endsWith('/forms')) {
        t.around = null;
        await typed('w2[0]', { employer_name: 'Beta LLC' });
      }
      return call();
    };
    expect(outcome(await review(doc))).toEqual([409, 'case_changed']);
    expect(await t.values()).toEqual({ 'income.w2[0].employer_name': 'Beta LLC' });
  });

  it('does not count an answer about a place that has changed since', async () => {
    await typed('w2[0]', { employer_name: 'Beta LLC' });
    const doc = await t.ready(w2());
    const answer = separate(doc.forms[0]!);
    // It was Acme after all.
    await typed('w2[0]', { employer_name: 'Acme' });
    expect(outcome(await review(doc, { 0: answer }))).toEqual([409, 'unclear_match']);
    expect(await t.facts()).toHaveLength(1);
  });
});

describe('the same form twice', () => {
  const duplicate = async (doc: Detail, before: number) => {
    expect(outcome(await review(doc))).toEqual([409, 'possible_duplicate']);
    expect(await t.facts()).toHaveLength(before);
  };

  it('[1] asks when an EIN digit was misread and the name is printed differently', async () => {
    await review(await t.ready(w2()));
    await duplicate(await t.ready(w2({ name: 'Acme Tools Inc', ein: '11-1111117' })), 4);
  });

  it('[2, 2b] asks when the client typed whole dollars and a short name', async () => {
    await typed('interest[0]', { payer: 'Chase', amount: 312 });
    await typed('w2[0]', { employer_name: 'Acme', wages: 40000, federal_withholding: 4000 });
    await duplicate(await t.ready(interest('JPMorgan Chase Bank, N.A.', [312.48])), 5);
    const doc = await t.ready(w2({ name: 'Acme Tools Inc', wages: 40000.4, withheld: 4000.32 }));
    await duplicate(doc, 5);
    // Whole dollars are what the return uses, so they agree.
    expect(statuses((await review(doc, { 0: same(doc.forms[0]!) })).json())).toMatchObject({ wages: 'matched', federal_withholding: 'matched', employer_name: 'conflict' });
    // Cents that were cut off, not rounded, are noticed too, and so are different cents.
    await duplicate(await t.ready(interest('JPMorgan Chase Bank, N.A.', [312.9])), 6);
    await typed('interest[1]', { payer: 'Pine Bank', amount: 20.32 });
    await duplicate(await t.ready(interest('Pine Bank', [20.48])), 8);
  });

  it('asks when the client typed a short name and a wrong amount', async () => {
    await typed('interest[0]', { payer: 'Chase', amount: 1020 });
    expect((await t.ready(interest('JPMorgan Chase Bank, N.A.', [20]))).forms[0]!.flags).toEqual(['unclear_match']);
    expect((await t.ready(interest('First Harbor Bank', [20]))).forms[0]!.flags).toEqual([]);
  });

  it.each([
    ['one amount misread', w2(), w2({ withheld: 4001 })],
    ['a letter misread in a 1099', interest('First Harbor Bank'), interest('First Harbour Bank')],
  ])('asks before recording a second file of one form: %s', async (_name, one, two) => {
    const [first, second] = [await t.ready(one), await t.ready(two)];
    // The first one is not held up by its copy.
    expect(outcome(await review(first))).toEqual([200, 'confirmed']);
    const before = await t.facts();
    await duplicate(second, before.length);
    const now = (await t.detail(second.id)).forms[0]!;
    expect(outcome(await review(second, { 0: separate(now) }))).toEqual([200, 'confirmed']);
    expect(await t.facts()).toHaveLength(before.length * 2);
    expect(t.caseAudit.events.at(-1)!.metadata).toMatchObject({ answer: 'separate', separateFrom: now.resembles[0]!.place });
  });

  it('compares with the paper of an accepted form, not only with what was typed before it', async () => {
    await typed('w2[0]', { ...ACME, wages: 1500, federal_withholding: 90 });
    const first = await t.ready(w2());
    await review(first, { 0: same(first.forms[0]!) });
    await duplicate(await t.ready(w2()), 4);
  });

  it('[5] shows equal forms of one file to each other, and needs an answer about both', async () => {
    await typed('interest[0]', { payer: 'First Harbor Bank', amount: 9 });
    const doc = await t.ready(interest('First Harbor Bank', [400]), interest('First Harbor Bank', [400]));
    const [a, b] = doc.forms.map((f) => f.id);
    expect(doc.forms.map((f) => f.resembles.map((r) => r.place ?? r.ref))).toEqual([['income.interest[0]', b], ['income.interest[0]', a]]);
    // An answer about the typed interest is not one about the twin.
    const typedOnly = { separateFrom: [doc.forms[0]!.resembles[0]!.ref] };
    const res = await review(doc, { 0: typedOnly, 1: typedOnly });
    expect(outcome(res)).toEqual([409, 'possible_duplicate']);
    expect(places(res)).toEqual(['income.interest[0]', 'income.interest[1]']);
    expect(await t.facts()).toHaveLength(2);
    expect(outcome(await review(doc, { 0: separate(doc.forms[0]!), 1: separate(doc.forms[1]!) }))).toEqual([200, 'confirmed']);
    expect(await t.values()).toMatchObject({ 'income.interest[1].amount': 400, 'income.interest[2].amount': 400 });
  });

  it('asks about the second of two equal 1099 lines, not the first', async () => {
    const doc = await t.ready(interest('Pine Bank', [20, 20]));
    expect(doc.forms.map((f) => f.flags)).toEqual([[], ['possible_duplicate']]);
    expect(outcome(await review(doc, { 0: {} }))).toEqual([200, 'needs_review']);
  });

  it('[5b] asks again when a copy was accepted after the page was opened', async () => {
    await typed('w2[0]', { ...ACME, wages: 1500 });
    const [a, b] = [await t.ready(w2()), await t.ready(w2())];
    expect(outcome(await review(a, { 0: separate(a.forms[0]!) }))).toEqual([200, 'confirmed']);
    const res = await review(b, { 0: separate(b.forms[0]!) });
    expect(outcome(res)).toEqual([409, 'possible_duplicate']);
    expect(places(res)).toEqual(['income.w2[0]', 'income.w2[1]']);
    expect(await t.facts()).toHaveLength(7);
  });

  it('[7] can say in one request that the second form is the first again', async () => {
    const doc = await t.ready(interest('First Harbor Bank', [400]), interest('First Harbor Bank', [400]));
    const answers = { 0: {}, 1: { sameAs: doc.forms[0]!.id } };
    for (let i = 0; i < 2; i++) {
      const res = await review(doc, answers);
      expect(outcome(res)).toEqual([200, 'confirmed']);
      expect([statuses(res.json(), 0), statuses(res.json(), 1)]).toEqual([{ payer: 'recorded', amount: 'recorded' }, { payer: 'matched', amount: 'matched' }]);
    }
    expect(await t.facts()).toHaveLength(2);
  });

  it('[10] still asks about an accepted copy when another place fits exactly', async () => {
    await review(await t.ready(w2()));
    await typed('w2[1]', { employer_name: 'Acme Tools', wages: 40000 });
    const doc = await t.ready(w2());
    expect(doc.forms[0]).toMatchObject({ flags: ['possible_duplicate'], resembles: [{ place: 'income.w2[0]' }, { place: 'income.w2[1]' }] });
    await duplicate(doc, 6);
  });

  it('lets two different W-2s from one employer through, and copies in one file become one', async () => {
    expect(outcome(await review(await t.ready(w2(), w2({ wages: 1500, withheld: 90 }))))).toEqual([200, 'confirmed']);
    expect(await t.values()).toMatchObject({ 'income.w2[0].wages': 40000, 'income.w2[1].wages': 1500 });
    expect((await t.ready(w2({ wages: 7 }), w2({ wages: 7 }))).forms.map((f) => f.flags)).toEqual([['copies_merged', 'possible_duplicate']]);
  });

  it('records one of two copies accepted at the same moment', async () => {
    const both = [await t.ready(w2()), await t.ready(w2())];
    const results = await Promise.all(both.map((d) => review(d)));
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(await t.facts()).toHaveLength(4);
  });
});

describe('when something fails on the way', () => {
  /** Two W-2s of one employer, both begun in the interview. */
  const two = async () => {
    await typed('w2[0]', { employer_name: 'Acme Tools', wages: 40000 });
    await typed('w2[1]', { employer_name: 'Acme Tools', wages: 1500 });
    return t.ready(w2(), w2({ wages: 1500, withheld: 90 }));
  };

  it.each(['before', 'after'] as const)('[3, 3b] a form is in the case as a whole or not at all, and no other takes its place (failure %s the write)', async (when) => {
    const doc = await two();
    failOnce(/\/forms$/, when);
    expect((await review(doc, { 1: {} })).statusCode).toBe(502);
    expect((await t.detail(doc.id)).forms[1]!.decision).toBe(when === 'after' ? 'accepted' : null);
    expect(await t.facts()).toHaveLength(when === 'after' ? 6 : 4);
    expect((await review(doc, { 0: {} })).statusCode).toBe(200);
    expect((await review(doc, { 1: {} })).statusCode).toBe(200);
    expect(await t.values()).toMatchObject({ 'income.w2[0].wages': 40000, 'income.w2[0].federal_withholding': 4000, 'income.w2[1].wages': 1500, 'income.w2[1].federal_withholding': 90 });
  });

  it('[4] a box dropped on the second try is not recorded', async () => {
    const doc = await t.ready(w2({ wages: 90000 }));
    t.caseAudit.failNext = true;
    expect((await review(doc)).statusCode).toBe(502);
    expect(await t.facts()).toEqual([]);
    expect(outcome(await review(doc, { 0: { drop: ['wages'] } }))).toEqual([200, 'confirmed']);
    expect(await t.values()).not.toHaveProperty(['income.w2[0].wages']);
  });

  it('[4, 4b] says so when the first try did reach the case, and the answer has changed', async () => {
    await typed('w2[0]', { employer_name: 'Acme Tools', wages: 1500 });
    const doc = await t.ready(w2());
    failOnce(/\/forms$/, 'after');
    await review(doc, { 0: same(doc.forms[0]!) });
    const before = await t.values();
    for (const other of [separate(doc.forms[0]!), { ...same(doc.forms[0]!), drop: ['federal_withholding'] }]) {
      expect(outcome(await review(doc, { 0: other }))).toEqual([409, 'already_recorded']);
    }
    expect(outcome(await review(doc, { 0: same(doc.forms[0]!) }))).toEqual([200, 'confirmed']);
    expect(await t.values()).toEqual(before);
  });

  it('[6] a form whose value is in the case is not rejected', async () => {
    await review(await t.ready(w2({ withheld: null })));
    const doc = await t.ready(w2());
    failOnce(/\/forms$/, 'after');
    await review(doc, { 0: same(doc.forms[0]!) });
    expect(outcome(await review(doc, { 0: { decision: 'reject' } }))).toEqual([409, 'already_recorded']);
    expect(outcome(await t.post(`/documents/${doc.id}/reject`))).toEqual([409, 'document_in_use']);
    expect(await t.stored(doc.id)).toBe(true);
    expect(statuses(await t.detail(doc.id))).toMatchObject({ wages: 'matched', federal_withholding: 'recorded' });
  });

  it.each(['form', 'document'] as const)('waits for a slow write before rejecting the %s', async (what) => {
    const doc = await t.ready(w2());
    // The audit is slow, so the documents service gives up while the case service is still writing.
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { record } = t.caseAudit;
    t.caseAudit.record = async (event) => {
      await gate;
      return record.call(t.caseAudit, event);
    };
    let writing: Promise<unknown> = Promise.resolve();
    t.around = async (call, p) => {
      if (!/\/forms$/.test(p)) return call();
      writing = call();
      await new Promise((resolve) => setTimeout(resolve, 100));
      throw new HttpError(502, 'upstream_unavailable');
    };
    expect((await review(doc)).statusCode).toBe(502);
    t.around = null;
    const rejecting = what === 'form' ? review(doc, { 0: { decision: 'reject' } }) : t.post(`/documents/${doc.id}/reject`);
    setTimeout(release, 100);
    expect(outcome(await rejecting)).toEqual([409, what === 'form' ? 'already_recorded' : 'document_in_use']);
    await writing;
    t.caseAudit.record = record;
    expect(await t.facts()).toHaveLength(4);
    expect(await t.stored(doc.id)).toBe(true);
  });

  it('[8] a form can always be accepted or rejected', async () => {
    const doc = await t.ready(w2({ ein: '11-1111117' }));
    failOnce(/\/forms$/, 'before');
    await review(doc);
    await typed('w2[0]', ACME);
    expect(outcome(await review(doc))).toEqual([409, 'unclear_match']);
    expect(outcome(await review(doc, { 0: { decision: 'reject' } }))).toEqual([200, 'confirmed']);
    // And accepted after all.
    expect(outcome(await review(doc, { 0: { drop: ['employer_ein'] } }))).toEqual([200, 'confirmed']);
    expect(await t.values()).toMatchObject({ 'income.w2[0].employer_ein': '11-1111111', 'income.w2[0].wages': 40000 });
  });

  it('can take back a form that recorded nothing, and reject its document', async () => {
    await typed('w2[0]', { employer_name: 'Acme', employer_ein: '11-1111111', wages: 1, federal_withholding: 2 });
    const doc = await t.ready(w2());
    const yes = { 0: same(doc.forms[0]!) };
    expect(statuses((await review(doc, yes)).json())).toMatchObject({ employer_ein: 'matched', wages: 'conflict' });
    expect(outcome(await review(doc, { 0: { decision: 'reject' } }))).toEqual([200, 'confirmed']);
    expect((await t.detail(doc.id)).forms[0]).toMatchObject({ decision: 'rejected', resembles: [{ place: 'income.w2[0]' }] });
    expect(outcome(await review(doc, yes))).toEqual([200, 'confirmed']);
    expect(outcome(await t.post(`/documents/${doc.id}/reject`))).toEqual([200, 'rejected']);
    expect(await t.facts()).toHaveLength(4);
  });
});

describe('what the summary is made from', () => {
  it('is every document with what was read from it, for the summary service only', async () => {
    const doc = await t.ready(w2());
    await review(doc);
    const ask = async (as: string) => t.app.inject({ url: `/internal/cases/${t.caseId}/documents`, headers: await t.auth.asService(as) });
    const list = (await ask('summary')).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: doc.id, status: 'confirmed', forms: [{ decision: 'accepted', acceptedAt: expect.any(String) }] });
    for (const other of ['interview', 'forms', 'case']) expect((await ask(other)).statusCode).toBe(403);
  });
});

describe('what the interview waits for', () => {
  const waiting = async (as = 'interview') => (await t.app.inject({ url: `/internal/cases/${t.caseId}/waiting`, headers: await t.auth.asService(as) })).json();

  it('counts documents being read or waiting for a decision, and no others', async () => {
    expect(await waiting()).toEqual({ waiting: 0 });
    const doc = await t.ready(w2());
    expect(await waiting()).toEqual({ waiting: 1 });
    await t.upload(samplePdf('w2', 'second'));
    expect(await waiting()).toEqual({ waiting: 2 });
    await review(doc);
    expect(await waiting()).toEqual({ waiting: 1 });
    // One that got stuck does not hold up the interview for good.
    await t.db.pool.query(`UPDATE documents SET created_at = now() - interval '1 hour' WHERE status = 'uploaded'`);
    // Added long ago, but tried again just now.
    expect(await waiting()).toEqual({ waiting: 1 });
    await t.db.pool.query(`UPDATE documents SET updated_at = now() - interval '1 hour' WHERE status = 'uploaded'`);
    expect(await waiting()).toEqual({ waiting: 0 });
  });

  it('is for the interview service only', async () => {
    expect((await waiting('case')).error).toBe('forbidden');
  });
});

describe('access and files', () => {
  it('hides documents from other clients and other practices', async () => {
    const { id } = await t.ready(w2());
    for (const as of ['other', 'other-cpa']) {
      for (const url of [`/documents/${id}`, `/cases/${t.caseId}/documents`]) expect((await t.get(url, as)).statusCode, `${as} ${url}`).toBe(404);
      expect((await t.post(`/documents/${id}/review`, { forms: [{ id: randomUUID(), decision: 'accept' }] }, as)).statusCode).toBe(404);
      expect((await t.post(`/documents/${id}/reject`, {}, as)).statusCode).toBe(404);
    }
    expect((await t.get(`/documents/${id}/file`, 'other-cpa')).statusCode).toBe(404);
    // The same answer as for a document that does not exist.
    expect((await t.get(`/documents/${id}`, 'other')).json()).toEqual((await t.get(`/documents/${randomUUID()}`, 'other')).json());
  });

  it('gives the file to the CPA only, after scanning, and only once the audit is saved', async () => {
    const { id } = (await t.upload(samplePdf('w2', 'waiting'))).json();
    expect(outcome(await t.get(`/documents/${id}/file`, 'cpa'))).toEqual([409, 'not_scanned']);
    await t.worker.drain();
    const res = await t.get(`/documents/${id}/file`, 'cpa');
    expect(res.rawPayload.equals(samplePdf('w2', 'waiting'))).toBe(true);
    expect(res.headers).toMatchObject({ 'content-type': 'application/pdf', 'content-disposition': 'attachment', 'cache-control': 'no-store' });
    expect((await t.get(`/documents/${id}/file`, 'client')).statusCode).toBe(403);
    t.audit.failNext = true;
    expect((await t.get(`/documents/${id}/file`, 'cpa')).statusCode).toBe(500);
  });

  it('audits every read', async () => {
    const { id } = await t.ready(w2());
    t.audit.events.length = 0;
    for (const url of [`/cases/${t.caseId}/documents`, `/documents/${id}`, `/documents/${id}/file`]) await t.get(url, 'cpa');
    expect(t.audit.events.map((e) => e.action)).toEqual(['documents.list_viewed', 'documents.viewed', 'documents.file_opened']);
  });

  it.each(['the wrong file', 'malware'])('keeps trying to delete the file of a rejected document, and never hands it out: %s', async (what) => {
    t.deleteFails = true;
    const { id } = (await t.upload(samplePdf('w2', what === 'malware' ? 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE' : what))).json();
    await t.worker.drain();
    if (what !== 'malware') expect(outcome(await t.post(`/documents/${id}/reject`))).toEqual([200, 'rejected']);
    expect((await t.detail(id)).status).toBe('rejected');
    expect((await t.get(`/documents/${id}/file`, 'cpa')).statusCode).toBe(404);
    await t.worker.drain();
    expect(await t.stored(id)).toBe(true);
    t.deleteFails = false;
    await t.worker.drain();
    expect(await t.stored(id)).toBe(false);
  });

  it('does not open a stored file moved to another document', async () => {
    const a = { id: randomUUID(), tenantId: TENANT, caseId: t.caseId };
    await t.storage.put(a, Buffer.from('made up'));
    expect((await t.storage.get(a))!.toString()).toBe('made up');
    await expect(t.storage.get({ ...a, caseId: randomUUID() })).rejects.toThrow();
    expect(await t.storage.get({ ...a, id: randomUUID() })).toBeNull();
  });

  it('refuses to start in production with the stand-ins, or without a key', () => {
    const key = randomBytes(32).toString('base64');
    const config = { NODE_ENV: 'development' as const, DOCUMENTS_LOCAL_DIR: t.dir, DOCUMENTS_LOCAL_KEY_B64: key };
    expect(() => createAdapters({ ...config, NODE_ENV: 'production' })).toThrow(/not allowed in production/);
    expect(() => createAdapters({ ...config, DOCUMENTS_LOCAL_KEY_B64: undefined })).toThrow(/required/);
    expect(createAdapters(config).reader).toBe(fakeReader);
  });
});
