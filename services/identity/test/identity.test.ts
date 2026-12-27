import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestAuth, createTestDatabase, memoryAudit } from '@cpagent/service-kit/testing';
import { buildApp } from '../src/app.ts';
import { createStore } from '../src/store.ts';

const BOOTSTRAP_CODE = 'bootstrap-code-for-tests-only-0123456789';

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let auth: Awaited<ReturnType<typeof createTestAuth>>;
let audit: ReturnType<typeof memoryAudit>;
let app: ReturnType<typeof buildApp>;

beforeAll(async () => {
  db = await createTestDatabase(fileURLToPath(new URL('../migrations', import.meta.url)));
  auth = await createTestAuth('identity');
  audit = memoryAudit();
  app = buildApp({ store: createStore(db.pool), audit, ...auth, bootstrapCode: BOOTSTRAP_CODE });
});

afterAll(async () => {
  await app.close();
  await db.drop();
});

describe('identity service', () => {
  let cpaId: string;
  let invitationCode: string;

  it('rejects bootstrap with a wrong code', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/bootstrap',
      headers: await auth.asUser('cpa-sub'),
      payload: { code: 'wrong', practiceName: 'Test Practice', email: 'cpa@example.com', displayName: 'Pat CPA' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('creates the practice and CPA with the bootstrap code, once', async () => {
    const payload = { code: BOOTSTRAP_CODE, practiceName: 'Test Practice', email: 'cpa@example.com', displayName: 'Pat CPA' };
    const res = await app.inject({ method: 'POST', url: '/bootstrap', headers: await auth.asUser('cpa-sub'), payload });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ role: 'cpa', email: 'cpa@example.com' });
    cpaId = res.json().id;
    expect(audit.events.at(-1)?.action).toBe('identity.practice_created');

    const again = await app.inject({ method: 'POST', url: '/bootstrap', headers: await auth.asUser('other-sub'), payload });
    expect(again.statusCode).toBe(409);
  });

  it('returns the signed-in user from /me', async () => {
    const res = await app.inject({ url: '/me', headers: await auth.asUser('cpa-sub') });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ userId: cpaId, role: 'cpa', displayName: 'Pat CPA' });
  });

  it('lets only the CPA create invitations', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/invitations',
      headers: await auth.asUser('cpa-sub'),
      payload: { email: 'client@example.com', displayName: 'Casey Client' },
    });
    expect(res.statusCode).toBe(201);
    invitationCode = res.json().code;
    expect(invitationCode).toHaveLength(43);

    const list = await app.inject({ url: '/invitations', headers: await auth.asUser('cpa-sub') });
    expect(list.json()[0]).not.toHaveProperty('code');
  });

  it('turns an invitation into a client account, once', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/invitations/accept',
      headers: await auth.asUser('client-sub'),
      payload: { code: invitationCode },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ role: 'client', displayName: 'Casey Client' });

    const reuse = await app.inject({
      method: 'POST',
      url: '/invitations/accept',
      headers: await auth.asUser('someone-else'),
      payload: { code: invitationCode },
    });
    expect(reuse.statusCode).toBe(400);
  });

  it('keeps clients out of CPA routes', async () => {
    const res = await app.inject({ url: '/clients', headers: await auth.asUser('client-sub') });
    expect(res.statusCode).toBe(403);
    const cpa = await app.inject({ url: '/clients', headers: await auth.asUser('cpa-sub') });
    expect(cpa.json()).toHaveLength(1);
  });

  it('resolves principals for services only', async () => {
    const asService = await app.inject({
      method: 'POST',
      url: '/internal/principals/resolve',
      headers: await auth.asService('case'),
      payload: { subject: 'client-sub' },
    });
    expect(asService.statusCode).toBe(200);
    expect(asService.json()).toMatchObject({ role: 'client' });

    const asUser = await app.inject({
      method: 'POST',
      url: '/internal/principals/resolve',
      headers: await auth.asUser('cpa-sub'),
      payload: { subject: 'client-sub' },
    });
    expect(asUser.statusCode).toBe(401);

    const unknown = await app.inject({
      method: 'POST',
      url: '/internal/principals/resolve',
      headers: await auth.asService('case'),
      payload: { subject: 'nobody' },
    });
    expect(unknown.statusCode).toBe(404);
  });

  it('fails the action when the audit log cannot be written', async () => {
    audit.failNext = true;
    const res = await app.inject({
      method: 'POST',
      url: '/invitations',
      headers: await auth.asUser('cpa-sub'),
      payload: { email: 'second@example.com', displayName: 'Second Client' },
    });
    expect(res.statusCode).toBe(500);
  });
});
