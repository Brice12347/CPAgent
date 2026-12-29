import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'u', getToken: async () => 't' }) }));
const { GET } = await import('../app/api/cases/[caseId]/forms/[form]/route.ts');

const ID = '00000000-0000-4000-8000-0000000000c1';
const asked: string[] = [];
let answer: () => Response;
beforeEach(() => {
  asked.length = 0;
  process.env['FORMS_URL'] = 'http://forms.test';
  answer = () => new Response('%PDF-', { headers: { 'content-type': 'application/pdf' } });
  vi.stubGlobal('fetch', async (url: URL) => (asked.push(url.href), answer()));
});
const open = (form: string, site: string | null = 'same-origin', caseId = ID) => GET(new Request('http://localhost/x', { headers: site ? { 'sec-fetch-site': site } : {} }), { params: Promise.resolve({ caseId, form }) });

it('passes a filled form on, to be kept nowhere and under a name that says nothing', async () => {
  const res = await open('1040');
  expect(await res.text()).toBe('%PDF-');
  expect(Object.fromEntries(res.headers)).toMatchObject({ 'content-type': 'application/pdf', 'cache-control': 'no-store', 'content-disposition': 'inline; filename="form-1040.pdf"', 'cross-origin-resource-policy': 'same-origin' });
  expect(asked).toEqual([`http://forms.test/cases/${ID}/forms/1040`]);
});

it('opens only from a link on this site', async () => {
  for (const site of [null, 'none', 'cross-site', 'same-site']) expect((await open('1040', site)).status).toBe(403);
  expect(asked).toEqual([]);
});

it('asks for no other form or address', async () => {
  expect((await open('../facts')).status).toBe(404);
  expect((await open('1040', 'same-origin', 'x')).status).toBe(404);
  expect(asked).toEqual([]);
});

it('says in words why there is no form, and shows nothing else as a PDF', async () => {
  answer = () => Response.json({ error: 'interview_not_finished' }, { status: 409 });
  const res = await open('1040');
  expect([res.status, await res.text()]).toEqual([409, 'The interview is not finished, so there is no form yet.']);
  answer = () => new Response('<script>', { headers: { 'content-type': 'text/html' } });
  expect((await open('1040')).status).toBe(502);
});
