import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { consent } from '@cpagent/contracts';
import { createTestAuth, createTestDatabase, memoryAudit } from '@cpagent/service-kit/testing';
import { buildApp } from '../src/app.ts';
import type { CasePorts } from '../src/ports.ts';
import { createStore } from '../src/store.ts';

const TENANT = '00000000-0000-4000-8000-0000000000aa';
const CPA = '00000000-0000-4000-8000-000000000001';
const CLIENT = '00000000-0000-4000-8000-000000000002';
const OTHER_CLIENT = '00000000-0000-4000-8000-000000000003';

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let auth: Awaited<ReturnType<typeof createTestAuth>>;
let audit: ReturnType<typeof memoryAudit>;
let app: ReturnType<typeof buildApp>;
let consentStatus: consent.ConsentStatus;

const ports: CasePorts = {
  async getUser(id) {
    if (![CLIENT, OTHER_CLIENT, CPA].includes(id)) return null;
    return { id, tenantId: TENANT, role: id === CPA ? 'cpa' : 'client', email: 'c@example.com', displayName: 'Client', createdAt: new Date().toISOString() };
  },
  async consentStatus() {
    return consentStatus;
  },
};

beforeAll(async () => {
  db = await createTestDatabase(fileURLToPath(new URL('../migrations', import.meta.url)));
  auth = await createTestAuth('case');
  auth.addUser('cpa', { userId: CPA, tenantId: TENANT, role: 'cpa' });
  auth.addUser('client', { userId: CLIENT, tenantId: TENANT, role: 'client' });
  auth.addUser('other-client', { userId: OTHER_CLIENT, tenantId: TENANT, role: 'client' });
  audit = memoryAudit();
  app = buildApp({ store: createStore(db.pool), audit, ports, ...auth.deps });
});

afterAll(async () => {
  await app.close();
  await db.drop();
});

beforeEach(() => {
  consentStatus = { valid: true, consentId: '00000000-0000-4000-8000-0000000000f1', expiresAt: null, reason: 'valid' };
});

async function createCase(taxYear: number) {
  const res = await app.inject({ method: 'POST', url: '/cases', headers: await auth.asUser('cpa'), payload: { clientUserId: CLIENT, taxYear } });
  expect(res.statusCode).toBe(201);
  return res.json().id as string;
}

async function setStatus(id: string, status: string, as: Record<string, string>) {
  return app.inject({ method: 'POST', url: `/cases/${id}/status`, headers: as, payload: { status } });
}

const answerFact = (key: string, value: unknown, supersedes?: string) => ({
  key,
  value,
  source: { type: 'answer', messageId: 'msg-1' },
  ...(supersedes ? { supersedes } : {}),
});

describe('cases', () => {
  it('lets only the CPA create a case, once per client and year', async () => {
    const id = await createCase(2026);
    expect(audit.events.at(-1)).toMatchObject({ action: 'case.created', caseId: id });
    const dup = await app.inject({ method: 'POST', url: '/cases', headers: await auth.asUser('cpa'), payload: { clientUserId: CLIENT, taxYear: 2026 } });
    expect(dup.statusCode).toBe(409);
    const asClient = await app.inject({ method: 'POST', url: '/cases', headers: await auth.asUser('client'), payload: { clientUserId: CLIENT, taxYear: 2025 } });
    expect(asClient.statusCode).toBe(403);
  });

  it('shows a client only their own cases', async () => {
    const id = await createCase(2025);
    expect((await app.inject({ url: `/cases/${id}`, headers: await auth.asUser('client') })).statusCode).toBe(200);
    expect((await app.inject({ url: `/cases/${id}`, headers: await auth.asUser('other-client') })).statusCode).toBe(404);
    const list = await app.inject({ url: '/cases', headers: await auth.asUser('other-client') });
    expect(list.json()).toEqual([]);
  });

  it('will not start the interview without a valid consent', async () => {
    const id = await createCase(2024);
    consentStatus = { valid: false, consentId: null, expiresAt: null, reason: 'none' };
    const res = await setStatus(id, 'interviewing', await auth.asUser('client'));
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('consent_required');
  });

  it('enforces who may change the status', async () => {
    const id = await createCase(2023);
    expect((await setStatus(id, 'in_review', await auth.asUser('cpa'))).statusCode).toBe(409);
    expect((await setStatus(id, 'interviewing', await auth.asUser('client'))).statusCode).toBe(200);
    expect((await setStatus(id, 'submitted', await auth.asService('interview'))).statusCode).toBe(200);
    expect((await setStatus(id, 'in_review', await auth.asUser('client'))).statusCode).toBe(409);
    expect((await setStatus(id, 'in_review', await auth.asUser('cpa'))).statusCode).toBe(200);
  });
});

describe('facts', () => {
  let caseId: string;

  beforeAll(async () => {
    caseId = await createCase(2022);
    await setStatus(caseId, 'interviewing', await auth.asUser('client'));
  });

  const record = async (payload: object, as?: Record<string, string>) =>
    app.inject({ method: 'POST', url: `/cases/${caseId}/facts`, headers: as ?? (await auth.asService('interview')), payload });

  it('records a fact from the interview, and audits the key but not the value', async () => {
    const res = await record(answerFact('income.w2[0].wages', 52000));
    expect(res.statusCode).toBe(201);
    const event = audit.events.at(-1)!;
    expect(event.action).toBe('case.fact_recorded');
    expect(JSON.stringify(event)).not.toContain('52000');
  });

  it('requires supersedes to replace a fact, and keeps the history', async () => {
    const first = await record(answerFact('filing.status', 'single'));
    expect((await record(answerFact('filing.status', 'married_joint'))).statusCode).toBe(409);
    const second = await record(answerFact('filing.status', 'married_joint', first.json().id));
    expect(second.statusCode).toBe(201);

    const active = await app.inject({ url: `/cases/${caseId}/facts`, headers: await auth.asUser('cpa') });
    expect(active.json().filter((f: { key: string }) => f.key === 'filing.status')).toHaveLength(1);
    const history = await app.inject({ url: `/cases/${caseId}/facts?history=true`, headers: await auth.asUser('cpa') });
    expect(history.json().filter((f: { key: string }) => f.key === 'filing.status')).toHaveLength(2);
  });

  it('rejects identifiers, and accepts vault placeholders', async () => {
    const ssn = await record(answerFact('taxpayer.ssn', '123-45-6789'));
    expect(ssn.statusCode).toBe(400);
    expect(ssn.json().error).toBe('identifier_not_allowed');
    expect((await record(answerFact('notes.misc', 'my ssn is 123456789'))).statusCode).toBe(400);
    expect((await record(answerFact('taxpayer.ssn', '[SSN:taxpayer]'))).statusCode).toBe(201);
  });

  it('accepts a fact whose source message id happens to hold a long run of digits', async () => {
    const messageId = '3ce0658a-6eca-43d4-8e0b-523152353d78';
    expect((await record({ key: 'income.w2[0].employer_ein', value: '12-3456789', source: { type: 'answer', messageId } })).statusCode).toBe(201);
  });

  it('does not let clients or unknown services record facts', async () => {
    expect((await record(answerFact('income.interest', 10), await auth.asUser('client'))).statusCode).toBe(403);
    expect((await record(answerFact('income.interest', 10), await auth.asService('vault'))).statusCode).toBe(403);
  });

  it('makes the CPA cite a CPA source', async () => {
    expect((await record(answerFact('income.interest', 10), await auth.asUser('cpa'))).statusCode).toBe(400);
    const ok = await record({ key: 'income.interest', value: 10, source: { type: 'cpa', note: 'From client call' } }, await auth.asUser('cpa'));
    expect(ok.statusCode).toBe(201);
  });

  it('rolls back the fact when the audit log cannot be written', async () => {
    audit.failNext = true;
    expect((await record(answerFact('income.dividends', 5))).statusCode).toBe(500);
    const facts = await app.inject({ url: `/cases/${caseId}/facts`, headers: await auth.asUser('cpa') });
    expect(facts.json().some((f: { key: string }) => f.key === 'income.dividends')).toBe(false);
  });
});

describe('forms from documents', () => {
  let caseId: string;
  let year = 2030;
  const DOCUMENT = '00000000-0000-4000-8000-0000000000d1';
  const FORM = '00000000-0000-4000-8000-0000000000f1';

  beforeEach(async () => {
    caseId = await createCase(year++);
    await setStatus(caseId, 'interviewing', await auth.asUser('client'));
  });

  const send = async (path: string, payload: object, as?: Record<string, string>) =>
    app.inject({ method: 'POST', url: `/internal/cases/${caseId}${path}`, headers: as ?? (await auth.asService('documents')), payload });
  const record = async () => (await app.inject({ url: `/internal/cases/${caseId}/record`, headers: await auth.asService('documents') })).json();
  /** What the interview types. */
  const typed = async (key: string, value: unknown, supersedes?: string) =>
    (await app.inject({ method: 'POST', url: `/cases/${caseId}/facts`, headers: await auth.asService('interview'), payload: answerFact(key, value, supersedes) })).json().id as string;
  const form = (over: object = {}) => ({
    formId: crypto.randomUUID(),
    documentId: DOCUMENT,
    userId: CLIENT,
    place: 'income.w2[0]',
    facts: [
      { field: 'employer_name', value: 'Acme', box: 'W-2 box c', confidence: 0.98 },
      { field: 'wages', value: 40000.5, box: 'W-2 box 1, page 1', confidence: 0.97 },
    ],
    known: {},
    answer: null,
    separateFrom: [],
    basis: {},
    notAfter: new Date(Date.now() + 5_000).toISOString(),
    ...over,
  });

  it('records nothing once the caller has stopped waiting', async () => {
    const res = await send('/forms', form({ notAfter: new Date(Date.now() - 1).toISOString() }));
    expect([res.statusCode, res.json().error, (await record()).facts]).toEqual([409, 'too_late', []]);
  });

  it('records every fact and the form together, for the person, and audits no values', async () => {
    const body = form();
    const res = await send('/forms', body);
    expect(res.statusCode).toBe(201);
    const { facts, forms } = await record();
    expect(facts.map((f: { key: string; value: unknown }) => [f.key, f.value]).sort()).toEqual([['income.w2[0].employer_name', 'Acme'], ['income.w2[0].wages', 40000.5]]);
    expect(facts[0]).toMatchObject({ source: { type: 'document', documentId: DOCUMENT, formId: body.formId }, recordedBy: { type: 'user', id: CLIENT } });
    expect(forms).toEqual([expect.objectContaining({ formId: body.formId, place: 'income.w2[0]', boxes: { employer_name: 'recorded', wages: 'recorded' } })]);
    const event = audit.events.at(-1)!;
    expect(event).toMatchObject({ action: 'case.form_recorded', actor: { type: 'user', id: CLIENT }, metadata: { recorded: 'employer_name wages' } });
    expect(JSON.stringify(event)).not.toMatch(/40000|Acme/);
  });

  it('leaves nothing behind when the audit fails', async () => {
    audit.failNext = true;
    expect((await send('/forms', form())).statusCode).toBe(500);
    expect(await record()).toEqual({ facts: [], forms: [] });
  });

  it('records nothing when any fact it rests on has changed, been added or gone', async () => {
    const name = await typed('income.w2[0].employer_name', 'Acme');
    const body = form({ facts: form().facts.slice(1), known: { employer_name: 'matched' }, basis: { 'income.w2[0].employer_name': name } });
    const refused = async () => expect([(await send('/forms', body)).json().error, (await record()).forms]).toEqual(['case_changed', []]);
    // Another employer in the same place.
    const beta = await typed('income.w2[0].employer_name', 'Beta', name);
    await refused();
    body.basis = { 'income.w2[0].employer_name': beta };
    // Something new in another place: it could be the same form.
    const other = await typed('income.w2[1].wages', 40000);
    await refused();
    body.basis = { 'income.w2[0].employer_name': beta, 'income.w2[1].wages': other, 'income.w2[1].employer_ein': beta };
    await refused();
    delete (body.basis as Record<string, string>)['income.w2[1].employer_ein'];
    expect((await send('/forms', body)).statusCode).toBe(201);
    // Other kinds of facts do not matter.
    await typed('income.interest[0].payer', 'Bank');
    expect((await record()).facts).toHaveLength(4);
  });

  it('never replaces a fact', async () => {
    const wages = await typed('income.w2[0].wages', 1);
    expect((await send('/forms', form({ basis: { 'income.w2[0].wages': wages } }))).json().error).toBe('case_changed');
  });

  it('takes the same form again without writing, and refuses it with other content', async () => {
    const body = form({ formId: FORM });
    expect((await send('/forms', body)).statusCode).toBe(201);
    const events = audit.events.length;
    expect((await send('/forms', body)).statusCode).toBe(200);
    expect(audit.events.length).toBe(events);
    for (const other of [{ place: 'income.w2[1]' }, { facts: body.facts.slice(0, 1) }, { facts: [body.facts[0], { ...body.facts[1], value: 1 }] }]) {
      expect((await send('/forms', { ...body, ...other })).json().error).toBe('form_already_recorded');
    }
    expect((await record()).facts).toHaveLength(2);
  });

  it('lets the client record during the interview, and the CPA until the case is closed', async () => {
    await setStatus(caseId, 'submitted', await auth.asService('interview'));
    expect((await send('/forms', form())).json().error).toBe('case_not_accepting_facts');
    expect((await send('/forms', form({ userId: CPA }))).statusCode).toBe(201);
    expect(audit.events.at(-1)!.actor).toEqual({ type: 'user', id: CPA });
    await setStatus(caseId, 'closed', await auth.asUser('cpa'));
    expect((await send('/forms', form({ userId: CPA, place: 'income.w2[1]' }))).json().error).toBe('case_not_accepting_facts');
    // The interview service may still not record after the client has submitted.
    expect((await app.inject({ method: 'POST', url: `/cases/${caseId}/facts`, headers: await auth.asService('interview'), payload: answerFact('filing.status', 'single') })).statusCode).toBe(409);
  });

  it('is for the documents service only, and for people of the case', async () => {
    for (const as of [await auth.asService('interview'), await auth.asUser('cpa')]) expect((await send('/forms', form(), as)).statusCode).toBeGreaterThanOrEqual(401);
    expect((await send('/forms', form({ userId: OTHER_CLIENT }))).statusCode).toBe(404);
    expect((await send('/forms', form({ userId: crypto.randomUUID() }))).statusCode).toBe(403);
  });

  it('refuses identifiers and empty or repeated boxes', async () => {
    const box = (field: string, value: unknown) => ({ field, value, box: 'W-2', confidence: 1 });
    expect((await send('/forms', form({ facts: [box('employer_name', 'Acme 123-45-6789')] }))).json().error).toBe('identifier_not_allowed');
    expect((await send('/forms', form({ facts: [box('ssn', '1')] }))).json().error).toBe('identifier_not_allowed');
    expect((await send('/forms', form({ facts: [] }))).json().error).toBe('invalid_boxes');
    expect((await send('/forms', form({ known: { wages: 'matched' } }))).json().error).toBe('invalid_boxes');
    expect(await record()).toEqual({ facts: [], forms: [] });
  });

  it('does not let the interview replace what a paper confirmed, or the name it stands under', async () => {
    const name = await typed('income.w2[0].employer_name', 'Acme');
    const wages = await typed('income.w2[0].wages', 40000);
    const held = await typed('income.w2[0].federal_withholding', 1);
    const other = await typed('income.w2[1].wages', 5);
    const basis = { 'income.w2[0].employer_name': name, 'income.w2[0].wages': wages, 'income.w2[0].federal_withholding': held, 'income.w2[1].wages': other };
    expect((await send('/forms', form({ facts: [], known: { employer_name: 'conflict', wages: 'matched', federal_withholding: 'conflict' }, basis }))).statusCode).toBe(201);
    const answer = async (key: string, value: unknown, supersedes: string) => {
      const res = await app.inject({ method: 'POST', url: `/cases/${caseId}/facts`, headers: await auth.asService('interview'), payload: answerFact(key, value, supersedes) });
      return res.json().error ?? res.statusCode;
    };
    expect(await answer('income.w2[0].wages', 45000, wages)).toBe('fact_confirmed');
    expect(await answer('income.w2[0].employer_name', 'Beta', name)).toBe('fact_confirmed');
    // What the paper contradicts can still be put right, and other places are free.
    expect(await answer('income.w2[0].federal_withholding', 4000, held)).toBe(201);
    expect(await answer('income.w2[1].wages', 6, other)).toBe(201);
    // The CPA can change anything.
    const cpa = await app.inject({ method: 'POST', url: `/cases/${caseId}/facts`, headers: await auth.asUser('cpa'), payload: { key: 'income.w2[0].wages', value: 45000, source: { type: 'cpa', note: 'checked' }, supersedes: wages } });
    expect(cpa.statusCode).toBe(201);
    expect(await answer('income.w2[0].wages', 1, cpa.json().id)).toBe('fact_confirmed');
  });

  it('does not take a form back once the caller has stopped waiting', async () => {
    const wages = await typed('income.w2[0].wages', 1);
    const only = form({ facts: [], known: { wages: 'conflict' }, basis: { 'income.w2[0].wages': wages } });
    await send('/forms', only);
    expect((await send(`/forms/${only.formId}/withdraw`, { userId: CLIENT, notAfter: new Date(Date.now() - 1).toISOString() })).json().error).toBe('too_late');
    expect((await record()).forms).toHaveLength(1);
  });

  it('can take back a form that added no facts, and only that', async () => {
    const wages = await typed('income.w2[0].wages', 1);
    const only = form({ facts: [], known: { wages: 'conflict' }, basis: { 'income.w2[0].wages': wages } });
    await send('/forms', only);
    expect((await send(`/forms/${only.formId}/withdraw`, { userId: CLIENT, notAfter: new Date(Date.now() + 5_000).toISOString() })).json()).toEqual({ withdrawn: true });
    expect((await send(`/forms/${only.formId}/withdraw`, { userId: CLIENT, notAfter: new Date(Date.now() + 5_000).toISOString() })).json()).toEqual({ withdrawn: false });
    expect((await record()).forms).toEqual([]);
    expect((await send('/forms', only)).statusCode).toBe(201);
    const full = form({ place: 'income.w2[1]', basis: { 'income.w2[0].wages': wages } });
    await send('/forms', full);
    expect((await send(`/forms/${full.formId}/withdraw`, { userId: CLIENT, notAfter: new Date(Date.now() + 5_000).toISOString() })).json().error).toBe('form_has_facts');
  });
});
