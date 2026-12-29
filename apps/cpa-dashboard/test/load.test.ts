import { expect, it, vi } from 'vitest';

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'u', getToken: async () => 't' }) }));
const { loadCase } = await import('../lib/load.ts');

const ID = '00000000-0000-4000-8000-0000000000c1';
const kase = (status: string) => ({ id: ID, tenantId: ID, clientUserId: ID, taxYear: 2026, status, createdAt: '2027-01-01T00:00:00Z', updatedAt: '2027-01-01T00:00:00Z' });
const asked: string[] = [];
function services(status: string) {
  asked.length = 0;
  for (const s of ['IDENTITY', 'CASE', 'VAULT', 'CONSENT', 'INTERVIEW', 'DOCUMENTS']) process.env[`${s}_URL`] = `http://${s.toLowerCase()}.test`;
  delete process.env['TAX_ENGINE_URL'];
  vi.stubGlobal('fetch', async (url: URL) => {
    asked.push(url.href);
    return Response.json(url.pathname === `/cases/${ID}` ? kase(status) : []);
  });
}

it('still loads the rest of a return when the tax engine is not set up, and says that part is missing', async () => {
  services('submitted');
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const file = await loadCase(ID);
  expect(file).toMatchObject({ ok: true, data: { facts: { ok: true }, computed: { ok: false, error: 'service_unavailable' } } });
  expect(log).toHaveBeenCalledWith('TAX_ENGINE_URL is not set');
});

it('does not ask for numbers before the client has started', async () => {
  services('open');
  process.env['TAX_ENGINE_URL'] = 'http://tax.test';
  expect(await loadCase(ID)).toMatchObject({ ok: true, data: { computed: { ok: true, data: null } } });
  expect(asked.some((u) => u.startsWith('http://tax.test'))).toBe(false);
});
