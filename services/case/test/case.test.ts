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
    if (id !== CLIENT && id !== OTHER_CLIENT) return null;
    return { id, tenantId: TENANT, role: 'client', email: 'c@example.com', displayName: 'Client', createdAt: new Date().toISOString() };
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
