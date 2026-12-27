import { describe, expect, it } from 'vitest';
import { createGuards } from '../src/auth.ts';
import { createServer } from '../src/server.ts';
import { createTestAuth } from '../src/testing.ts';

async function setup() {
  const auth = await createTestAuth('case');
  auth.addUser('cpa-sub', { userId: '00000000-0000-4000-8000-000000000001', tenantId: '00000000-0000-4000-8000-0000000000aa', role: 'cpa' });
  auth.addUser('client-sub', { userId: '00000000-0000-4000-8000-000000000002', tenantId: '00000000-0000-4000-8000-0000000000aa', role: 'client' });
  const guards = createGuards(auth.deps);
  const app = createServer({ logLevel: false });
  app.get('/cpa', { preHandler: guards.user(['cpa']) }, async (req) => req.principal);
  app.get('/internal', { preHandler: guards.service(['interview']) }, async (req) => req.principal);
  app.get('/either', { preHandler: guards.userOrService({ roles: ['client'], services: ['vault'] }) }, async (req) => req.principal);
  return { auth, app };
}

describe('guards', () => {
  it('accepts a registered user with an allowed role', async () => {
    const { auth, app } = await setup();
    const res = await app.inject({ url: '/cpa', headers: await auth.asUser('cpa-sub') });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ kind: 'user', role: 'cpa' });
  });

  it('rejects a missing token, a wrong role and an unregistered user', async () => {
    const { auth, app } = await setup();
    expect((await app.inject({ url: '/cpa' })).statusCode).toBe(401);
    expect((await app.inject({ url: '/cpa', headers: await auth.asUser('client-sub') })).statusCode).toBe(403);
    const unregistered = await app.inject({ url: '/cpa', headers: await auth.asUser('nobody') });
    expect(unregistered.statusCode).toBe(403);
    expect(unregistered.json()).toEqual({ error: 'not_registered' });
  });

  it('rejects a tampered user token', async () => {
    const { auth, app } = await setup();
    const token = await auth.userToken('cpa-sub');
    const tampered = token.slice(0, -4) + (token.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    expect((await app.inject({ url: '/cpa', headers: { authorization: `Bearer ${tampered}` } })).statusCode).toBe(401);
  });

  it('rejects a token requested by another origin', async () => {
    const { auth, app } = await setup();
    const token = await auth.userToken('cpa-sub', { azp: 'https://evil.example' });
    expect((await app.inject({ url: '/cpa', headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(401);
  });

  it('requires the MFA claim when configured', async () => {
    const auth = await createTestAuth('case', { mfaClaim: 'mfa' });
    await expect(auth.verifyUserToken(await auth.userToken('u1'))).rejects.toThrow('mfa_required');
    await expect(auth.verifyUserToken(await auth.userToken('u1', { mfa: 'true' }))).rejects.toThrow('mfa_required');
    await expect(auth.verifyUserToken(await auth.userToken('u1', { mfa: true }))).resolves.toMatchObject({ subject: 'u1' });
  });

  it('accepts only allowed services', async () => {
    const { auth, app } = await setup();
    expect((await app.inject({ url: '/internal', headers: await auth.asService('interview') })).statusCode).toBe(200);
    expect((await app.inject({ url: '/internal', headers: await auth.asService('vault') })).statusCode).toBe(403);
  });

  it('userOrService checks whichever credential is sent', async () => {
    const { auth, app } = await setup();
    expect((await app.inject({ url: '/either', headers: await auth.asService('vault') })).statusCode).toBe(200);
    expect((await app.inject({ url: '/either', headers: await auth.asUser('client-sub') })).statusCode).toBe(200);
    expect((await app.inject({ url: '/either', headers: await auth.asUser('cpa-sub') })).statusCode).toBe(403);
  });
});
