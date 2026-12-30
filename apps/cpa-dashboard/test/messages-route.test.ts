import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'u', getToken: async () => 't' }) }));
const thread = await import('../app/api/cases/[caseId]/messages/route.ts');
const read = await import('../app/api/cases/[caseId]/messages/read/route.ts');
const unread = await import('../app/api/messages/unread/route.ts');

const ID = '00000000-0000-4000-8000-0000000000c1';
const calls: string[] = [];
beforeEach(() => {
  calls.length = 0;
  process.env['MESSAGING_URL'] = 'http://messaging.test';
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    calls.push(`${init.method} ${url.pathname}`);
    return Response.json([]);
  });
});
const at = (caseId: string) => ({ params: Promise.resolve({ caseId }) });
const post = (body: unknown, headers = {}) => new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(body), headers });

it('passes each request on to its own place in the messaging service', async () => {
  await thread.GET(new Request('http://localhost/x'), at(ID));
  await thread.POST(post({ id: ID, text: 'Hello' }), at(ID));
  await read.POST(post({ upTo: ID }), at(ID));
  await unread.GET(new Request('http://localhost/x'));
  expect(calls).toEqual([`GET /cases/${ID}/messages`, `POST /cases/${ID}/messages`, `POST /cases/${ID}/messages/read`, 'GET /messages/unread']);
});

it('sends nothing on for a bad id, a bad body or another site', async () => {
  expect((await thread.GET(new Request('http://localhost/x'), at('../events'))).status).toBe(404);
  expect((await thread.POST(post({ id: ID, text: ' ' }), at(ID))).status).toBe(400);
  expect((await thread.POST(post({ id: ID, text: 'Hello' }, { 'sec-fetch-site': 'cross-site' }), at(ID))).status).toBe(403);
  expect(calls).toEqual([]);
});
