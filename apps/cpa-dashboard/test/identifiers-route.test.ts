import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'u', getToken: async () => 't' }) }));
const { POST } = await import('../app/api/cases/[caseId]/identifiers/route.ts');

const ID = '00000000-0000-4000-8000-0000000000c1';
const OLD = '00000000-0000-4000-8000-0000000000d1';
const VALUE = '412-70-1234';
const summary = (id: string) => ({ id, caseId: ID, kind: 'ssn', subject: 'taxpayer', placeholder: '[SSN:taxpayer]', masked: '***-**-1234', createdAt: '2027-01-01T00:00:00Z' });
let list: unknown[];
let put: Response;
const calls: Array<{ method: string; url: string }> = [];
beforeEach(() => {
  calls.length = 0;
  list = [];
  put = Response.json(summary(ID));
  process.env['VAULT_URL'] = 'http://vault.test';
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    calls.push({ method: init.method!, url: String(url) });
    return init.method === 'GET' ? Response.json(list) : put;
  });
});
const send = (body: object, headers = {}) => POST(new Request('http://localhost/x', { method: 'POST', headers, body: JSON.stringify({ kind: 'ssn', subject: 'taxpayer', value: VALUE, replaces: null, ...body }) }), { params: Promise.resolve({ caseId: ID }) });

it('sends the value to the vault only, in the body, and answers with the masked form', async () => {
  const log = (['log', 'error', 'warn', 'info'] as const).map((m) => vi.spyOn(console, m));
  const res = await send({});
  const text = await res.text();
  expect([res.status, JSON.parse(text)]).toEqual([200, { masked: '***-**-1234' }]);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(calls.map((c) => c.method)).toEqual(['GET', 'PUT']);
  expect(JSON.stringify(calls)).not.toContain('1234');
  for (const l of log) expect(l).not.toHaveBeenCalled();
});

it('saves nothing when a detail has come in since, or cannot be seen', async () => {
  list = [summary(OLD)];
  const res = await send({});
  expect([res.status, await res.json()]).toEqual([409, { error: 'identifier_changed' }]);
  list = [{ nonsense: true }];
  expect((await send({})).status).toBe(502);
  expect(calls.every((c) => c.method === 'GET')).toBe(true);
});

it('replaces the one that was on the page, and passes the vault\'s reason on', async () => {
  list = [summary(OLD)];
  put = Response.json({ error: 'ssn_invalid' }, { status: 400 });
  const res = await send({ replaces: OLD });
  expect([res.status, await res.json()]).toEqual([400, { error: 'ssn_invalid' }]);
});

it('refuses another site, and a body it does not know', async () => {
  expect((await send({}, { origin: 'http://evil.test', host: 'localhost' })).status).toBe(403);
  expect((await send({ extra: 1 })).status).toBe(400);
  expect(calls).toEqual([]);
});
