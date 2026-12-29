import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'u', getToken: async () => 't' }) }));
const { POST } = await import('../app/api/cases/[caseId]/status/route.ts');

const ID = '00000000-0000-4000-8000-0000000000c1';
let now: { status: number; body: unknown };
const calls: string[] = [];
beforeEach(() => {
  calls.length = 0;
  process.env['CASE_URL'] = 'http://case.test';
  vi.stubGlobal('fetch', async (_url: URL, init: RequestInit) => {
    calls.push(`${init.method} ${String(init.body ?? '')}`.trim());
    return init.method === 'GET' ? Response.json(now.body, { status: now.status }) : Response.json({ status: 'closed' });
  });
});
const kase = (status: string) => ({ id: ID, tenantId: ID, clientUserId: ID, taxYear: 2026, status, createdAt: '2027-01-01T00:00:00Z', updatedAt: '2027-01-01T00:00:00Z' });
const send = (body: unknown) => POST(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ caseId: ID }) });

it('moves a return that still stands where the CPA saw it', async () => {
  now = { status: 200, body: kase('submitted') };
  expect((await send({ from: 'submitted', status: 'closed' })).status).toBe(200);
  expect(calls).toEqual(['GET', 'POST {"status":"closed"}']);
});

it('refuses, and moves nothing, when the return has moved on', async () => {
  now = { status: 200, body: kase('interviewing') };
  const res = await send({ from: 'submitted', status: 'closed' });
  expect([res.status, await res.json()]).toEqual([409, { error: 'status_changed' }]);
  expect(calls).toEqual(['GET']);
});

it('moves nothing when it cannot see where the return stands, or was not told what the CPA saw', async () => {
  now = { status: 503, body: { error: 'x' } };
  expect((await send({ from: 'submitted', status: 'closed' })).status).toBe(502);
  expect((await send({ status: 'closed' })).status).toBe(400);
  expect(calls).toEqual(['GET']);
});
