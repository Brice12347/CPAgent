import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { cases } from '@cpagent/contracts';
import { createTestAuth, createTestDatabase, memoryAudit } from '@cpagent/service-kit/testing';
import { buildApp } from '../src/app.ts';
import { createStore } from '../src/store.ts';

const TENANT = '00000000-0000-4000-8000-0000000000aa';
const CPA = '00000000-0000-4000-8000-000000000001';
const CLIENT = '00000000-0000-4000-8000-000000000002';
const OTHER_CLIENT = '00000000-0000-4000-8000-000000000003';
const CASE = '00000000-0000-4000-8000-0000000000c1';

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let auth: Awaited<ReturnType<typeof createTestAuth>>;
let audit: ReturnType<typeof memoryAudit>;

const caseAccess: cases.CaseAccess = { id: CASE, tenantId: TENANT, clientUserId: CLIENT, taxYear: 2026, status: 'open' };

function makeApp(allowUnapprovedText: boolean) {
  return buildApp({
    store: createStore(db.pool),
    audit,
    ports: { getCase: async (id) => (id === CASE ? caseAccess : null) },
    preparerName: 'Pat CPA, CPA',
    allowUnapprovedText,
    ...auth.deps,
  });
}

let app: ReturnType<typeof buildApp>;

beforeAll(async () => {
  db = await createTestDatabase(fileURLToPath(new URL('../migrations', import.meta.url)));
  auth = await createTestAuth('consent');
  auth.addUser('cpa', { userId: CPA, tenantId: TENANT, role: 'cpa' });
  auth.addUser('client', { userId: CLIENT, tenantId: TENANT, role: 'client' });
  auth.addUser('other-client', { userId: OTHER_CLIENT, tenantId: TENANT, role: 'client' });
  audit = memoryAudit();
  app = makeApp(false);
});

afterAll(async () => {
  await app.close();
  await db.drop();
});

const publish = async (version: string, approvedByCounsel: boolean) =>
  app.inject({
    method: 'POST',
    url: '/consent-texts',
    headers: await auth.asUser('cpa'),
    payload: { version, title: 'Consent to Disclose Tax Return Information', body: `Test wording ${version}`, approvedByCounsel },
  });

const sign = async (textId: string, as = 'client', signatureName = 'Casey Client') =>
  app.inject({
    method: 'POST',
    url: `/cases/${CASE}/consents`,
    headers: await auth.asUser(as),
    payload: { consentTextId: textId, taxpayerName: 'Casey Client', signatureName, agree: true },
  });

const status = async (a = app) =>
  (await a.inject({ url: `/internal/cases/${CASE}/consent-status`, headers: await auth.asService('case') })).json();

describe('consent service', () => {
  it('reports no consent before signing', async () => {
    expect(await status()).toMatchObject({ valid: false, reason: 'none' });
  });

  it('lets only the CPA publish wording', async () => {
    const asClient = await app.inject({
      method: 'POST',
      url: '/consent-texts',
      headers: await auth.asUser('client'),
      payload: { version: 'x', title: 't', body: 'b', approvedByCounsel: true },
    });
    expect(asClient.statusCode).toBe(403);
  });

  it('treats consent against unapproved wording as invalid outside development', async () => {
    const text = (await publish('draft-1', false)).json();
    expect((await sign(text.id)).statusCode).toBe(201);
    expect(await status()).toMatchObject({ valid: false, reason: 'text_not_approved' });
    const devApp = makeApp(true);
    expect(await status(devApp)).toMatchObject({ valid: true });
    await devApp.close();
  });

  it('requires a matching typed signature, and returns a copy at signing', async () => {
    const text = (await publish('v1', true)).json();
    expect((await sign(text.id, 'client', 'Someone Else')).statusCode).toBe(400);
    const res = await sign(text.id, 'client', '  casey   client ');
    expect(res.statusCode).toBe(201);
    const { consent, copy } = res.json();
    expect(consent).toMatchObject({ preparerName: 'Pat CPA, CPA', taxpayerName: 'Casey Client', consentTextVersion: 'v1' });
    expect(copy.text).toContain('Test wording v1');
    expect(copy.text).toContain('Tax return preparer: Pat CPA, CPA');
    // One year by default.
    const days = (Date.parse(consent.expiresAt) - Date.parse(consent.signedAt)) / 86_400_000;
    expect(Math.round(days)).toBe(365);
    expect(await status()).toMatchObject({ valid: true, reason: 'valid' });
    expect(audit.events.at(-1)?.action).toBe('consent.signed');
  });

  it('does not let another client sign or read the case consents', async () => {
    const text = (await app.inject({ url: '/consent-texts/active', headers: await auth.asUser('client') })).json();
    expect((await sign(text.id, 'other-client')).statusCode).toBe(404);
    expect((await app.inject({ url: `/cases/${CASE}/consents`, headers: await auth.asUser('other-client') })).statusCode).toBe(404);
  });

  it('requires a new consent when the wording changes', async () => {
    const v2 = (await publish('v2', true)).json();
    expect(await status()).toMatchObject({ valid: false, reason: 'outdated_text' });
    expect((await sign(v2.id)).statusCode).toBe(201);
    expect(await status()).toMatchObject({ valid: true });
  });

  it('lets the taxpayer revoke consent', async () => {
    const list = (await app.inject({ url: `/cases/${CASE}/consents`, headers: await auth.asUser('client') })).json();
    const res = await app.inject({ method: 'POST', url: `/consents/${list[0].id}/revoke`, headers: await auth.asUser('client') });
    expect(res.statusCode).toBe(200);
    expect(await status()).toMatchObject({ valid: false, reason: 'revoked' });
  });
});
