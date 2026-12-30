import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { cases, messaging } from '@cpagent/contracts';
import { createTestAuth, createTestDatabase, memoryAudit } from '@cpagent/service-kit/testing';
import { buildApp } from '../src/app.ts';
import { createStore } from '../src/store.ts';

const TENANT = '00000000-0000-4000-8000-0000000000aa';
const OTHER_TENANT = '00000000-0000-4000-8000-0000000000bb';
const CPA = '00000000-0000-4000-8000-000000000001';
const CLIENT = '00000000-0000-4000-8000-000000000002';
const OTHER_CLIENT = '00000000-0000-4000-8000-000000000003';

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let auth: Awaited<ReturnType<typeof createTestAuth>>;
let audit: ReturnType<typeof memoryAudit>;
let app: ReturnType<typeof buildApp>;
const known = new Map<string, cases.CaseAccess>();
/** The return each test works on: a new one every time. */
let CASE: string;

const newCase = (clientUserId = CLIENT): string => {
  const id = randomUUID();
  known.set(id, { id, tenantId: TENANT, clientUserId, taxYear: 2026, status: 'interviewing' });
  return id;
};

beforeAll(async () => {
  db = await createTestDatabase(fileURLToPath(new URL('../migrations', import.meta.url)));
  auth = await createTestAuth('messaging');
  auth.addUser('cpa', { userId: CPA, tenantId: TENANT, role: 'cpa' });
  auth.addUser('client', { userId: CLIENT, tenantId: TENANT, role: 'client' });
  auth.addUser('other-client', { userId: OTHER_CLIENT, tenantId: TENANT, role: 'client' });
  auth.addUser('other-cpa', { userId: randomUUID(), tenantId: OTHER_TENANT, role: 'cpa' });
  audit = memoryAudit();
  app = buildApp({ store: createStore(db.pool), audit, ports: { getCase: async (id) => known.get(id) ?? null }, ...auth.deps });
});
afterAll(async () => {
  await app.close();
  await db.drop();
});
beforeEach(() => {
  CASE = newCase();
  audit.events.length = 0;
});

const send = async (as: string, text: string, { id = randomUUID() as string, caseId = CASE } = {}) => app.inject({ method: 'POST', url: `/cases/${caseId}/messages`, headers: await auth.asUser(as), payload: { id, text } });
const thread = async (as: string, caseId = CASE) => app.inject({ url: `/cases/${caseId}/messages`, headers: await auth.asUser(as) });
const texts = async (as: string) => (await thread(as)).json<messaging.Message[]>().map((m) => `${m.from}: ${m.text}`);
const read = async (as: string, upTo: string, caseId = CASE) => app.inject({ method: 'POST', url: `/cases/${caseId}/messages/read`, headers: await auth.asUser(as), payload: { upTo } });
const unread = async (as: string, caseId = CASE) => {
  const list = (await app.inject({ url: '/messages/unread', headers: await auth.asUser(as) })).json<messaging.Unread[]>();
  return list.find((u) => u.caseId === caseId)?.count ?? 0;
};

describe('messages', () => {
  it('carries messages between the CPA and the client, in order', async () => {
    expect((await send('cpa', 'Is the W-2 from Acme your only one?')).statusCode).toBe(201);
    expect((await send('client', '  Yes, it is.\n')).statusCode).toBe(201);
    const all = ['cpa: Is the W-2 from Acme your only one?', 'client: Yes, it is.'];
    expect(await texts('client')).toEqual(all);
    expect(await texts('cpa')).toEqual(all);
  });

  it('is closed to other clients, other practices, services and unknown returns', async () => {
    const { id } = (await send('cpa', 'Hello')).json<messaging.Message>();
    for (const as of ['other-client', 'other-cpa']) {
      expect((await thread(as)).statusCode).toBe(404);
      expect((await send(as, 'Hi')).statusCode).toBe(404);
      expect((await read(as, id)).statusCode).toBe(404);
      expect(await unread(as)).toBe(0);
    }
    expect((await thread('cpa', randomUUID())).statusCode).toBe(404);
    expect((await app.inject({ url: `/cases/${CASE}/messages`, headers: await auth.asService('interview') })).statusCode).toBe(401);
  });

  it('refuses identifiers, and lets dates, amounts and phone numbers through', async () => {
    for (const text of ['my ssn is 123-45-6789', 'account 000123456789', 'routing 021-000-021', 'account 1234 5678 9012']) {
      const res = await send('client', text);
      expect([res.statusCode, res.json().error]).toEqual([400, 'identifier_in_message']);
    }
    expect((await send('cpa', 'Call me at 555-201-3344 before 04/15/2027 about the $41,250.17')).statusCode).toBe(201);
    expect(await texts('client')).toHaveLength(1);
  });

  it('refuses an empty and a very long message', async () => {
    expect((await send('client', '   ')).statusCode).toBe(400);
    expect((await send('client', 'x'.repeat(4001))).statusCode).toBe(400);
  });

  it('adds a message once, however often it is sent', async () => {
    const id = randomUUID();
    const all = await Promise.all([1, 2, 3].map(() => send('client', 'Once', { id })));
    expect(all.map((r) => r.statusCode).sort()).toEqual([200, 200, 201]);
    expect(await texts('cpa')).toEqual(['client: Once']);
    expect(audit.events.filter((e) => e.action === 'messaging.message_sent')).toHaveLength(1);
  });

  it('does not take an id for another text, person or return', async () => {
    const id = randomUUID();
    await send('client', 'Mine', { id });
    expect((await send('client', 'Changed', { id })).statusCode).toBe(409);
    expect((await send('cpa', 'Mine', { id })).statusCode).toBe(409);
    expect((await send('client', 'Mine', { id, caseId: newCase() })).json()).toEqual({ error: 'message_id_used' });
    expect(await texts('cpa')).toEqual(['client: Mine']);
  });

  it('takes nothing new once the return is closed, and still shows what was said', async () => {
    const id = randomUUID();
    await send('client', 'Before', { id });
    known.get(CASE)!.status = 'closed';
    expect((await send('cpa', 'After')).json()).toEqual({ error: 'case_closed' });
    // The answer to a message that did go in was lost, and it is sent again.
    expect((await send('client', 'Before', { id })).statusCode).toBe(200);
    expect(await texts('client')).toEqual(['client: Before']);
  });
});

describe('what is unread', () => {
  it('counts only the other side, until it is read', async () => {
    await send('cpa', 'One');
    const two = (await send('cpa', 'Two')).json<messaging.Message>();
    expect([await unread('client'), await unread('cpa')]).toEqual([2, 0]);
    expect((await read('client', two.id)).statusCode).toBe(200);
    expect(await unread('client')).toBe(0);
    await send('cpa', 'Three');
    expect(await unread('client')).toBe(1);
  });

  it('never moves the mark back, and records only when it moves', async () => {
    const one = (await send('cpa', 'One')).json<messaging.Message>();
    const two = (await send('cpa', 'Two')).json<messaging.Message>();
    for (const id of [two.id, one.id, two.id]) await read('client', id);
    expect(await unread('client')).toBe(0);
    expect(audit.events.filter((e) => e.action === 'messaging.marked_read')).toHaveLength(1);
  });

  it('keeps returns apart', async () => {
    const other = newCase(OTHER_CLIENT);
    const here = (await send('client', 'Mine')).json<messaging.Message>();
    await send('other-client', 'Theirs', { caseId: other });
    expect([await unread('cpa'), await unread('cpa', other)]).toEqual([1, 1]);
    expect((await read('cpa', here.id, other)).statusCode).toBe(404);
    await read('cpa', here.id);
    expect([await unread('cpa'), await unread('cpa', other)]).toEqual([0, 1]);
  });
});

describe('the audit log', () => {
  it('records sending and reading, never the words', async () => {
    await send('client', 'My wages were 41250');
    await thread('cpa');
    expect(audit.events.map((e) => [e.action, e.actor.id, e.caseId])).toEqual([
      ['messaging.message_sent', CLIENT, CASE],
      ['messaging.thread_viewed', CPA, CASE],
    ]);
    expect(JSON.stringify(audit.events)).not.toContain('41250');
  });

  it('keeps no message, and shows none, that could not be recorded', async () => {
    audit.failNext = true;
    expect((await send('client', 'Lost')).statusCode).toBe(500);
    expect(await texts('cpa')).toEqual([]);
    audit.failNext = true;
    expect((await thread('cpa')).statusCode).toBe(500);
  });
});
