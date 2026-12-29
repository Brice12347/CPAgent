import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { summary, type cases } from '@cpagent/contracts';
import { HttpError, type ServiceClient } from '@cpagent/service-kit';
import { createTestAuth, memoryAudit } from '@cpagent/service-kit/testing';
import { buildApp } from '../src/app.ts';
import { remotePorts, type SummaryPorts } from '../src/ports.ts';
import { CASE, LINES, ON_FILE, computed, fact, facts, paper } from './helpers.ts';

const TENANT = '00000000-0000-4000-8000-0000000000aa';
const OTHER_TENANT = '00000000-0000-4000-8000-0000000000bb';
const CLIENT = '00000000-0000-4000-8000-000000000002';
const FACTS = facts();
let auth: Awaited<ReturnType<typeof createTestAuth>>;
let audit: ReturnType<typeof memoryAudit>;
let access: cases.CaseAccess;
let ports: SummaryPorts;
let app: ReturnType<typeof buildApp>;

beforeAll(async () => {
  auth = await createTestAuth('summary');
  const user = (id: number, tenantId: string, role: 'cpa' | 'client') => ({ userId: `00000000-0000-4000-8000-00000000000${id}`, tenantId, role });
  auth.addUser('cpa', user(1, TENANT, 'cpa'));
  auth.addUser('client', user(2, TENANT, 'client'));
  auth.addUser('other-cpa', user(3, OTHER_TENANT, 'cpa'));
});
beforeEach(() => {
  audit = memoryAudit();
  access = { id: CASE, tenantId: TENANT, clientUserId: CLIENT, taxYear: 2026, status: 'submitted' };
  ports = {
    getCase: async (id) => (id === CASE ? access : null),
    facts: async () => FACTS,
    computed: async () => computed(LINES),
    notes: async () => [],
    documents: async () => [paper()],
    identifiers: async () => ON_FILE,
  };
  app = buildApp({ ...auth.deps, audit, ports });
});
const get = async (who: string | null = 'cpa', id = CASE) => app.inject({ url: `/cases/${id}/summary`, headers: who ? await auth.asUser(who) : {} });

describe('GET /cases/:caseId/summary', () => {
  it('gives the CPA the summary, and records it with counts only', async () => {
    const res = await get();
    expect(res.statusCode).toBe(200);
    expect(summary.CaseSummary.parse(res.json()).lines.length).toBeGreaterThan(0);
    expect(audit.events).toMatchObject([{ action: 'summary.viewed', caseId: CASE, tenantId: TENANT, metadata: { taxYear: 2026, flagged: 1, missingDocuments: 0, openQuestions: 0, suggestions: 0 } }]);
    expect(JSON.stringify(audit.events)).not.toMatch(/58,?240|sample|harbor/i);
  });

  it('is for the CPA of the practice only', async () => {
    expect((await get(null)).statusCode).toBe(401);
    expect((await get('client')).statusCode).toBe(403);
    expect((await get('other-cpa')).statusCode).toBe(404);
    expect((await get('cpa', '00000000-0000-4000-8000-0000000000c9')).statusCode).toBe(404);
    expect(audit.events).toEqual([]);
  });

  it('is there once the interview is finished', async () => {
    for (const status of ['open', 'interviewing'] as const) {
      access.status = status;
      expect((await get()).json().error).toBe('interview_not_finished');
    }
    access.status = 'closed';
    expect((await get()).statusCode).toBe(200);
  });

  it('gives nothing when it cannot be recorded, or when a part does not load', async () => {
    audit.failNext = true;
    expect((await get()).statusCode).toBe(500);
    ports.notes = async () => { throw new HttpError(502, 'upstream_error'); };
    expect((await get()).statusCode).toBe(502);
  });

  it('is not made from two different moments', async () => {
    ports.facts = async () => [...FACTS, fact('address.zip', String(Math.random()))];
    expect((await get()).json().error).toBe('case_changed');
  });
});

it('asks each service for its own part', async () => {
  const paths: string[] = [];
  const replies: Record<string, unknown> = { 'tax-engine': computed(LINES), interview: [], documents: [paper()], vault: ON_FILE, case: FACTS };
  const client: ServiceClient = { async request(name, req) { paths.push(`${name} ${req.path}`); return req.schema.parse(replies[name]); } };
  const p = remotePorts(client);
  await Promise.all([p.facts(CASE), p.computed(CASE), p.notes(CASE), p.documents(CASE), p.identifiers(CASE)]);
  expect(paths).toEqual([`case /cases/${CASE}/facts?history=true`, `tax-engine /cases/${CASE}/return`, `interview /internal/cases/${CASE}/notes`, `documents /internal/cases/${CASE}/documents`, `vault /cases/${CASE}/identifiers`]);
  const failing = (code: number) => remotePorts({ request: async () => { throw new HttpError(502, 'x', 'x', code); } });
  expect(await failing(404).getCase(CASE)).toBeNull();
  await expect(failing(500).getCase(CASE)).rejects.toThrow();
});
