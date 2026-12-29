import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { cases, documents } from '@cpagent/contracts';
import { HttpError, type ServiceClient } from '@cpagent/service-kit';
import { createTestAuth, createTestDatabase, memoryAudit } from '@cpagent/service-kit/testing';
// Tests run against the real case service: what matters most here is what the two do together.
import { buildApp as buildCaseApp } from '../../case/src/app.ts';
import { createStore as createCaseStore } from '../../case/src/store.ts';
import { buildApp } from '../src/app.ts';
import { fakeReader, fakeScanner, sample1099Int, samplePdf, sampleW2 } from '../src/fakes.ts';
import { localStorage } from '../src/local-storage.ts';
import type { AnalyzedDocument } from '../src/mapping.ts';
import { remotePorts, type DocumentReader, type FileStorage, type MalwareScanner } from '../src/ports.ts';
import { createStore } from '../src/store.ts';
import { createWorker } from '../src/worker.ts';

export const TENANT = '00000000-0000-4000-8000-0000000000aa';
export const CPA = '00000000-0000-4000-8000-000000000001';
export const CLIENT = '00000000-0000-4000-8000-000000000002';
export const OTHER = '00000000-0000-4000-8000-000000000003';
const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** The documents service and the case service, each with its own database, talking as they do in production. */
export async function createHarness() {
  const [db, caseDb] = await Promise.all([createTestDatabase(path('../migrations')), createTestDatabase(path('../../case/migrations'))]);
  // Each test has a case of its own for the same client.
  await caseDb.pool.query('ALTER TABLE cases DROP CONSTRAINT cases_tenant_id_client_user_id_tax_year_key');
  const [auth, caseAuth] = await Promise.all([createTestAuth('documents'), createTestAuth('case')]);
  for (const a of [auth, caseAuth]) {
    a.addUser('cpa', { userId: CPA, tenantId: TENANT, role: 'cpa' });
    a.addUser('client', { userId: CLIENT, tenantId: TENANT, role: 'client' });
    a.addUser('other', { userId: OTHER, tenantId: TENANT, role: 'client' });
    a.addUser('other-cpa', { userId: randomUUID(), tenantId: '00000000-0000-4000-8000-0000000000bb', role: 'cpa' });
  }
  const dir = await mkdtemp(join(tmpdir(), 'cpagent-documents-'));
  const files = localStorage(dir, randomBytes(32));
  const audit = memoryAudit();
  const caseAudit = memoryAudit();
  const users: Record<string, 'client' | 'cpa'> = { [CPA]: 'cpa', [CLIENT]: 'client', [OTHER]: 'client' };
  const caseApp = buildCaseApp({
    store: createCaseStore(caseDb.pool),
    audit: caseAudit,
    ports: {
      getUser: async (id) => (users[id] ? { id, tenantId: TENANT, role: users[id], email: 'made-up@example.com', displayName: 'Made Up', createdAt: new Date().toISOString() } : null),
      consentStatus: async () => ({ valid: true, consentId: null, expiresAt: null, reason: 'valid' }),
    },
    ...caseAuth.deps,
  });

  /** Signing a token takes longer than most requests. They stay valid for a minute or more. */
  const tokens = new Map<string, { at: number; headers: Record<string, string> }>();
  const headersFor = async (who: string, make: () => Promise<Record<string, string>>) => {
    const known = tokens.get(who);
    if (known && Date.now() - known.at < 30_000) return known.headers;
    const headers = await make();
    tokens.set(who, { at: Date.now(), headers });
    return headers;
  };
  const asUser = (name: string) => headersFor(name, () => auth.asUser(name));
  const asService = (name: string) => headersFor(`service ${name}`, () => caseAuth.asService(name));

  const t = {
    db,
    caseDb,
    auth,
    audit,
    caseAudit,
    caseId: '',
    dir,
    consentValid: true,
    /** Makes deleting files fail, as when the storage is down. */
    deleteFails: false,
    reader: fakeReader as DocumentReader,
    scanner: fakeScanner as MalwareScanner,
    /** Runs around every call the documents service makes to another service. Throwing stands for a failure. */
    around: null as null | ((call: () => Promise<unknown>, path: string) => Promise<unknown>),

    async newCase(status: cases.CaseStatus = 'interviewing') {
      const { rows } = await caseDb.pool.query<{ id: string }>(`INSERT INTO cases (tenant_id, client_user_id, tax_year, status, created_by) VALUES ($1, $2, 2026, $3, $4) RETURNING id`, [TENANT, CLIENT, status, CPA]);
      Object.assign(t, { caseId: rows[0]!.id, consentValid: true, deleteFails: false, reader: fakeReader, scanner: fakeScanner, around: null });
      audit.events.length = 0;
      caseAudit.events.length = 0;
      audit.failNext = false;
      caseAudit.failNext = false;
    },
    async setStatus(status: cases.CaseStatus) {
      await caseDb.pool.query('UPDATE cases SET status = $2 WHERE id = $1', [t.caseId, status]);
    },
    async facts(): Promise<cases.Fact[]> {
      return (await caseApp.inject({ url: `/cases/${t.caseId}/facts`, headers: await asService('interview') })).json();
    },
    async values(): Promise<Record<string, unknown>> {
      return Object.fromEntries((await t.facts()).map((f) => [f.key, f.value]));
    },
    /** Records answers as the interview does. An answer given again replaces the earlier one. */
    async typed(answers: Record<string, string | number>) {
      const facts = Object.keys(answers).length > 0 ? await t.facts() : [];
      for (const [key, value] of Object.entries(answers)) {
        const current = facts.find((f) => f.key === key);
        const res = await caseApp.inject({
          method: 'POST',
          url: `/cases/${t.caseId}/facts`,
          headers: await asService('interview'),
          payload: { key, value, source: { type: 'answer', messageId: 'm1' }, ...(current ? { supersedes: current.id } : {}) },
        });
        if (res.statusCode !== 201) throw new Error(`typing ${key} failed: ${res.body}`);
      }
    },
    async get(url: string, as = 'client') {
      return app.inject({ url, headers: await asUser(as) });
    },
    async post(url: string, payload: object = {}, as = 'client') {
      return app.inject({ method: 'POST', url, headers: await asUser(as), payload });
    },
    async upload(bytes: Buffer, as = 'client', type = 'application/pdf') {
      return app.inject({ method: 'POST', url: `/cases/${t.caseId}/documents`, headers: { ...(await asUser(as)), 'content-type': type }, payload: bytes });
    },
    async detail(id: string, as = 'client'): Promise<documents.DocumentDetail> {
      const res = await t.get(`/documents/${id}`, as);
      if (res.statusCode !== 200) throw new Error(`reading a document failed: ${res.body}`);
      return res.json();
    },
    /** Uploads a file in which the reader finds these forms, and reads it. */
    async ready(...found: AnalyzedDocument[]) {
      t.reader = { read: async () => ({ documents: found }) };
      const { id } = (await t.upload(samplePdf('w2', randomUUID()))).json();
      await worker.drain();
      return t.detail(id);
    },
    async stored(id: string) {
      return (await readdir(dir)).some((f) => f.startsWith(id));
    },
    async close() {
      await Promise.all([app.close(), caseApp.close()]);
      await Promise.all([db.drop(), caseDb.drop()]);
      await rm(dir, { recursive: true, force: true });
    },
  };

  const client: ServiceClient = {
    async request(service, req) {
      const call = async () => {
        if (service === 'consent') return { valid: t.consentValid, consentId: null, expiresAt: null, reason: t.consentValid ? 'valid' : 'none' };
        const res = await caseApp.inject({ method: req.method, url: req.path, headers: await asService('documents'), ...(req.body === undefined ? {} : { payload: req.body as object }) });
        if (res.statusCode >= 400) throw new HttpError(502, res.json().error ?? 'upstream_error', undefined, res.statusCode);
        return res.json();
      };
      return req.schema.parse(await (t.around ? t.around(call, req.path) : call()));
    },
  };
  const storage: FileStorage = {
    ...files,
    async delete(ref) {
      if (t.deleteFails) throw new Error('storage is down');
      await files.delete(ref);
    },
  };
  const store = createStore(db.pool);
  const ports = remotePorts(client);
  const worker = createWorker({ store, audit, ports, storage, scanner: { scan: (b) => t.scanner.scan(b) }, reader: { read: (f) => t.reader.read(f) } });
  // Tests start the worker themselves, so each status can be looked at.
  const app = buildApp({ store, audit, ports, storage, onWaiting: () => {}, ...auth.deps });
  return Object.assign(t, { app, worker, storage });
}
export type Harness = Awaited<ReturnType<typeof createHarness>>;

const sure = { confidence: 0.99, boundingRegions: [{ pageNumber: 1 }] };
export const w2 = (o: { name?: string; ein?: string | null; wages?: number | null; withheld?: number | null } = {}): AnalyzedDocument => {
  const ein = o.ein === undefined ? '11-1111111' : o.ein;
  const money = (v: number | null | undefined, usual: number) => (v === null ? undefined : { ...sure, valueNumber: v ?? usual });
  return sampleW2({
    Employer: { valueObject: { Name: { ...sure, valueString: o.name ?? 'Acme Tools' }, ...(ein ? { IdNumber: { ...sure, valueString: ein } } : {}) } },
    WagesTipsAndOtherCompensation: money(o.wages, 40000),
    FederalIncomeTaxWithheld: money(o.withheld, 4000),
  });
};
export const interest = (payer: string, amounts: number[] = [312.48]): AnalyzedDocument => {
  const doc = sample1099Int(amounts);
  doc.fields!['Payer']!.valueObject!['Name']!.valueString = payer;
  return doc;
};
