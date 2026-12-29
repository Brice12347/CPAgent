import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { forms, type cases, type tax } from '@cpagent/contracts';
import { HttpError, type ServiceClient } from '@cpagent/service-kit';
import { createTestAuth, memoryAudit } from '@cpagent/service-kit/testing';
import { buildApp } from '../src/app.ts';
import { remotePorts, type FormsPorts } from '../src/ports.ts';
import { FORMS_2026 } from '../src/years/2026.ts';
import { ANSWERS, CASE, IDS, SECRETS, VALUES, computedOf, factsOf, readBack } from './helpers.ts';

const TENANT = '00000000-0000-4000-8000-0000000000aa';
const OTHER_TENANT = '00000000-0000-4000-8000-0000000000bb';
const CLIENT = '00000000-0000-4000-8000-000000000002';
const f = FORMS_2026['1040'];

let auth: Awaited<ReturnType<typeof createTestAuth>>;
let audit: ReturnType<typeof memoryAudit>;
let access: cases.CaseAccess;
let app: ReturnType<typeof buildApp>;
let ports: FormsPorts;
/** What happened, in order: audit events and reveals. */
let steps: string[];
let computed: () => tax.CaseReturn;

beforeAll(async () => {
  auth = await createTestAuth('forms');
  const user = (id: number, tenantId: string, role: 'cpa' | 'client') => ({ userId: `00000000-0000-4000-8000-00000000000${id}`, tenantId, role });
  auth.addUser('cpa', user(1, TENANT, 'cpa'));
  auth.addUser('client', user(2, TENANT, 'client'));
  auth.addUser('other-cpa', user(3, OTHER_TENANT, 'cpa'));
});
beforeEach(() => {
  audit = memoryAudit();
  steps = [];
  access = { id: CASE, tenantId: TENANT, clientUserId: CLIENT, taxYear: 2026, status: 'submitted' };
  computed = () => computedOf({ '1a': 58_240, '34': 1_266, '35a': 1_266 });
  ports = {
    getCase: async (id) => (id === CASE ? access : null),
    facts: async () => factsOf(ANSWERS),
    computed: async () => computed(),
    identifiers: async () => Object.values(IDS),
    reveal: async (id) => {
      steps.push(`reveal after ${audit.events.length} event`);
      return VALUES[id] ?? null;
    },
  };
  app = buildApp({ ...auth.deps, audit, ports });
});
const get = async (path: string, who: string | null = 'cpa', id = CASE) => app.inject({ url: `/cases/${id}/forms${path}`, headers: who ? await auth.asUser(who) : {} });

describe('the list of forms', () => {
  it('says what stays blank, and holds and asks for no private detail', async () => {
    const res = await get('');
    expect(res.statusCode).toBe(200);
    const body = forms.CaseForms.parse(res.json());
    expect(body.forms.map((x) => x.form)).toEqual(['1040']);
    expect(body.forms[0]!.shows).toEqual({ taxpayerId: true, bankAccount: true });
    expect(steps).toEqual([]);
    for (const value of Object.values(SECRETS)) expect(res.body).not.toContain(`"${value}"`);
  });
});

describe('a filled form', () => {
  it('is the official PDF with the amounts and the private details', async () => {
    const res = await get('/1040');
    expect(res.statusCode).toBe(200);
    expect(res.headers).toMatchObject({ 'content-type': 'application/pdf', 'cache-control': 'no-store' });
    const { texts, checks } = await readBack(res.rawPayload);
    expect(texts).toMatchObject({ [f.lines['1a']]: '58,240', [f.lines['35a']]: '1,266', [f.taxpayerId]: SECRETS.ssn, [f.routing]: SECRETS.routing, [f.account]: SECRETS.account });
    expect(checks.sort()).toEqual([f.status.single, f.checking].sort());
  });

  it('is recorded, without a value, before the vault is asked', async () => {
    await get('/1040');
    expect(steps).toEqual(Array(4).fill('reveal after 1 event'));
    expect(audit.events).toMatchObject([{ action: 'forms.form_opened', caseId: CASE, tenantId: TENANT, actor: { type: 'user' }, metadata: { form: '1040', privateDetails: 4 } }]);
    expect(JSON.stringify(audit.events)).not.toMatch(/123456789|58,?240|Sample/i);
    steps = [];
    audit.failNext = true;
    expect((await get('/1040')).statusCode).toBe(500);
    expect(steps).toEqual([]);
  });

  it('is not made with a private detail that has just been replaced', async () => {
    ports.reveal = async () => null;
    const res = await get('/1040');
    expect([res.statusCode, res.json().error]).toEqual([409, 'case_changed']);
  });

  it('is not made from names and amounts of two different moments', async () => {
    let n = 0;
    // The state is on no line, and still decides whether some of them have an amount.
    ports.facts = async () => factsOf(ANSWERS).map((f) => (f.key === 'address.state' ? { ...f, id: `00000000-0000-4000-8000-${String(n++).padStart(12, '9')}` } : f));
    expect((await get('/1040')).json().error).toBe('case_changed');
    expect(steps).toEqual([]);
    // A change that is over by the second try is no reason to refuse.
    n = 0;
    ports.facts = async () => factsOf(n++ === 0 ? { ...ANSWERS, 'address.state': 'TX', extra: 1 } : ANSWERS);
    expect((await get('/1040')).statusCode).toBe(200);
  });

  it('is there only for a form the return needs', async () => {
    expect((await get('/schedule_b')).json().error).toBe('form_not_needed');
    expect((await get('/w2')).statusCode).toBe(400);
  });
});

describe('who gets the forms', () => {
  it('is only the CPA of the practice', async () => {
    for (const path of ['', '/1040']) {
      expect((await get(path, null)).statusCode).toBe(401);
      expect((await get(path, 'client')).statusCode).toBe(403);
      expect((await get(path, 'other-cpa')).statusCode).toBe(404);
      expect((await get(path, 'cpa', '00000000-0000-4000-8000-0000000000c9')).statusCode).toBe(404);
      expect((await app.inject({ url: `/cases/${CASE}/forms${path}`, headers: await auth.asService('documents') })).statusCode).toBeGreaterThanOrEqual(401);
    }
    expect(steps).toEqual([]);
    expect(audit.events).toEqual([]);
  });

  it('is nobody before the interview is finished, or for a year without forms', async () => {
    for (const status of ['open', 'interviewing'] as const) {
      access.status = status;
      expect((await get('/1040')).json().error).toBe('interview_not_finished');
    }
    access.status = 'closed';
    expect((await get('/1040')).statusCode).toBe(200);
    access.taxYear = 2025;
    expect((await get('/1040')).json().error).toBe('tax_year_not_supported');
  });
});

describe('the ports', () => {
  it('ask the right services, and take a 404 for "gone" and nothing else', async () => {
    const paths: string[] = [];
    const answer = (reply: unknown): ServiceClient => ({
      async request(name, req) {
        paths.push(`${name} ${req.method} ${req.path}`);
        return req.schema.parse(reply);
      },
    });
    expect(await remotePorts(answer({ id: IDS.taxpayer.id, kind: 'ssn', subject: 'taxpayer', value: SECRETS.ssn })).reveal(IDS.taxpayer.id, 'Fill in Form 1040')).toBe(SECRETS.ssn);
    expect(await remotePorts(answer(access)).getCase(CASE)).toEqual(access);
    expect(paths).toEqual([`vault POST /identifiers/${IDS.taxpayer.id}/reveal`, `case GET /internal/cases/${CASE}`]);
    const failing = (code: number) => remotePorts({ request: async () => { throw new HttpError(502, 'x', 'x', code); } });
    expect(await failing(404).reveal('x', 'y')).toBeNull();
    await expect(failing(500).reveal('x', 'y')).rejects.toThrow();
  });
});
