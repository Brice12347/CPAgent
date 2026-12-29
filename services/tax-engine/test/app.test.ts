import { exportPKCS8, exportSPKI, generateKeyPair } from 'jose';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { tax, type cases } from '@cpagent/contracts';
import { HttpError, SERVICE_AUTH_HEADER, createServiceTokenSigner, createServiceTokenVerifier, type ServiceClient } from '@cpagent/service-kit';
import { createTestAuth, memoryAudit } from '@cpagent/service-kit/testing';
import { buildApp } from '../src/app.ts';
import { remotePorts, type TaxEnginePorts } from '../src/ports.ts';
import { CASE, client, recordOf } from './helpers.ts';

const TENANT = '00000000-0000-4000-8000-0000000000aa';
const OTHER_TENANT = '00000000-0000-4000-8000-0000000000bb';
const CLIENT = '00000000-0000-4000-8000-000000000002';
const UNKNOWN = '00000000-0000-4000-8000-0000000000c9';

let auth: Awaited<ReturnType<typeof createTestAuth>>;
let asService: (name: string) => Promise<Record<string, string>>;
let verifyServiceToken: Awaited<ReturnType<typeof createServiceTokenVerifier>>;
let audit: ReturnType<typeof memoryAudit>;
let access: cases.CaseAccess;
let app: ReturnType<typeof buildApp>;

const record = recordOf(client('single', { w2: [[60_123.45, 5_432.1]], interest: [2_345.67] }));
const ports: TaxEnginePorts = {
  getCase: async (id) => (id === CASE ? access : null),
  record: async () => record,
};

beforeAll(async () => {
  auth = await createTestAuth('tax-engine');
  const user = (id: number, tenantId: string, role: 'cpa' | 'client') => ({ userId: `00000000-0000-4000-8000-00000000000${id}`, tenantId, role });
  auth.addUser('cpa', user(1, TENANT, 'cpa'));
  auth.addUser('client', user(2, TENANT, 'client'));
  auth.addUser('other-cpa', user(3, OTHER_TENANT, 'cpa'));
  // The shared test keys do not include the summary service, so this file makes its own.
  const signers = new Map<string, Awaited<ReturnType<typeof createServiceTokenSigner>>>();
  const keys: Record<string, string> = {};
  for (const name of ['forms', 'summary', 'interview', 'documents']) {
    const pair = await generateKeyPair('EdDSA', { extractable: true });
    signers.set(name, await createServiceTokenSigner(name, await exportPKCS8(pair.privateKey)));
    keys[name] = await exportSPKI(pair.publicKey);
  }
  verifyServiceToken = await createServiceTokenVerifier('tax-engine', keys);
  asService = async (name) => ({ [SERVICE_AUTH_HEADER]: `Bearer ${await signers.get(name)!('tax-engine')}` });
});

beforeEach(() => {
  audit = memoryAudit();
  access = { id: CASE, tenantId: TENANT, clientUserId: CLIENT, taxYear: 2026, status: 'submitted' };
  app = buildApp({ ...auth.deps, verifyServiceToken, audit, ports });
});

const get = (headers: Record<string, string>, id = CASE) => app.inject({ url: `/cases/${id}/return`, headers });

describe('GET /cases/:caseId/return', () => {
  it('gives the CPA the computed return', async () => {
    const res = await get(await auth.asUser('cpa'));
    expect(res.statusCode).toBe(200);
    const body = tax.CaseReturn.parse(res.json());
    expect(body).toMatchObject({ caseId: CASE, caseStatus: 'submitted', taxYear: 2026, status: 'to_confirm' });
    expect(body.lines.find((l) => l.id === '1040.1a')?.value).toBe(60_123);
  });

  it('never gives it to a client, not even their own', async () => {
    const res = await get(await auth.asUser('client'));
    expect(res.statusCode).toBe(403);
    expect(res.body).not.toContain('1040');
    expect(audit.events).toEqual([]);
  });

  it('looks the same to a CPA of another practice as a case that does not exist', async () => {
    const other = await get(await auth.asUser('other-cpa'));
    const unknown = await get(await auth.asUser('cpa'), UNKNOWN);
    expect([other.statusCode, unknown.statusCode]).toEqual([404, 404]);
    expect(other.json()).toEqual(unknown.json());
  });

  it('is open to forms and summary, and to no other service or caller', async () => {
    for (const name of ['forms', 'summary']) expect((await get(await asService(name))).statusCode).toBe(200);
    for (const name of ['interview', 'documents']) expect((await get(await asService(name))).statusCode).toBe(403);
    expect((await get({})).statusCode).toBe(401);
  });

  it('audits every read with ids and counts, and no value', async () => {
    await get(await auth.asUser('cpa'));
    await get(await asService('summary'));
    expect(audit.events.map((e) => [e.action, e.actor.type, e.caseId, e.tenantId])).toEqual([
      ['tax.return_viewed', 'user', CASE, TENANT],
      ['tax.return_viewed', 'service', CASE, TENANT],
    ]);
    const { metadata } = audit.events[0]!;
    expect(metadata).toEqual({ taxYear: 2026, rules: '2026.1', facts: expect.any(Number), lines: expect.any(Number), withoutValue: expect.any(Number), needs: expect.any(Number), toConfirm: expect.any(Number) });
    expect(JSON.stringify(audit.events)).not.toMatch(/60123|5432|2345|Bank 1/);
  });

  it('gives nothing when the read cannot be audited', async () => {
    audit.failNext = true;
    const res = await get(await auth.asUser('cpa'));
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('1040.');
  });

  it('refuses a tax year it has no rules for', async () => {
    access.taxYear = 2025;
    const res = await get(await auth.asUser('cpa'));
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('tax_year_not_supported');
  });

  it('rejects an id that is not one', async () => {
    expect((await get(await auth.asUser('cpa'), 'not-an-id')).statusCode).toBe(400);
  });
});

describe('the case service port', () => {
  it('reads the case and its record, and knows a missing case', async () => {
    const paths: string[] = [];
    const service = (reply: (path: string) => unknown): ServiceClient => ({
      async request(name, req) {
        paths.push(`${name} ${req.method} ${req.path}`);
        return req.schema.parse(reply(req.path));
      },
    });
    const found = remotePorts(service((path) => (path.endsWith('/record') ? record : access)));
    expect(await found.getCase(CASE)).toEqual(access);
    expect(await found.record(CASE)).toEqual(record);
    expect(paths).toEqual([`case GET /internal/cases/${CASE}`, `case GET /internal/cases/${CASE}/record`]);
    const status = (code: number) => remotePorts(service(() => { throw new HttpError(502, 'x', 'x', code); })).getCase(CASE);
    expect(await status(404)).toBeNull();
    await expect(status(500)).rejects.toThrow();
  });
});
