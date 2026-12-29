import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { cases } from '@cpagent/contracts';
import { createTestAuth, createTestDatabase, memoryAudit } from '@cpagent/service-kit/testing';
import { buildApp } from '../src/app.ts';
import { localKeyWrapper } from '../src/crypto.ts';
import { createStore } from '../src/store.ts';

const TENANT = '00000000-0000-4000-8000-0000000000aa';
const CPA = '00000000-0000-4000-8000-000000000001';
const CLIENT = '00000000-0000-4000-8000-000000000002';
const OTHER_CLIENT = '00000000-0000-4000-8000-000000000003';
const CASE = '00000000-0000-4000-8000-0000000000c1';

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let auth: Awaited<ReturnType<typeof createTestAuth>>;
let audit: ReturnType<typeof memoryAudit>;
let app: ReturnType<typeof buildApp>;
let caseAccess: cases.CaseAccess;

beforeAll(async () => {
  db = await createTestDatabase(fileURLToPath(new URL('../migrations', import.meta.url)));
  auth = await createTestAuth('vault');
  auth.addUser('cpa', { userId: CPA, tenantId: TENANT, role: 'cpa' });
  auth.addUser('client', { userId: CLIENT, tenantId: TENANT, role: 'client' });
  auth.addUser('other-client', { userId: OTHER_CLIENT, tenantId: TENANT, role: 'client' });
  audit = memoryAudit();
  caseAccess = { id: CASE, tenantId: TENANT, clientUserId: CLIENT, taxYear: 2026, status: 'interviewing' };
  app = buildApp({
    store: createStore(db.pool),
    audit,
    keys: localKeyWrapper(randomBytes(32)),
    ports: { getCase: async (id) => (id === CASE ? caseAccess : null) },
    ...auth.deps,
  });
});

afterAll(async () => {
  await app.close();
  await db.drop();
});

const put = async (as: string, payload: object) =>
  app.inject({ method: 'PUT', url: `/cases/${CASE}/identifiers`, headers: await auth.asUser(as), payload });

describe('vault service', () => {
  let ssnId: string;

  it('stores an SSN encrypted and returns only the placeholder and masked form', async () => {
    const res = await put('client', { kind: 'ssn', subject: 'taxpayer', value: '123-45-6789' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ placeholder: '[SSN:taxpayer]', masked: '***-**-6789' });
    expect(res.body).not.toContain('123456789');
    ssnId = res.json().id;

    const raw = await db.pool.query('SELECT ciphertext::text AS c FROM identifiers');
    expect(JSON.stringify(raw.rows)).not.toContain('123456789');
    expect(JSON.stringify(audit.events)).not.toContain('6789');
  });

  it('rejects invalid values and other clients', async () => {
    expect((await put('client', { kind: 'ssn', subject: 'taxpayer', value: '000-00-0000' })).statusCode).toBe(400);
    expect((await put('other-client', { kind: 'ssn', subject: 'taxpayer', value: '123-45-6789' })).statusCode).toBe(404);
  });

  it('does not let clients reveal values', async () => {
    const res = await app.inject({ method: 'POST', url: `/identifiers/${ssnId}/reveal`, headers: await auth.asUser('client'), payload: { reason: 'curious' } });
    expect(res.statusCode).toBe(403);
  });

  it('lets the CPA reveal with a reason, and audits it', async () => {
    const res = await app.inject({ method: 'POST', url: `/identifiers/${ssnId}/reveal`, headers: await auth.asUser('cpa'), payload: { reason: 'Review before filing' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().value).toBe('123456789');
    expect(audit.events.at(-1)).toMatchObject({ action: 'vault.identifier_revealed', metadata: { reason: 'Review before filing' } });
  });

  it('refuses a reason that holds a number, and says why, without revealing or recording it', async () => {
    const before = audit.events.length;
    const res = await app.inject({ method: 'POST', url: `/identifiers/${ssnId}/reveal`, headers: await auth.asUser('cpa'), payload: { reason: 'Compare with 123-45-6789' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('identifier_not_allowed');
    expect(audit.events).toHaveLength(before);
  });

  it('does not reveal anything when the audit log cannot be written', async () => {
    audit.failNext = true;
    const res = await app.inject({ method: 'POST', url: `/identifiers/${ssnId}/reveal`, headers: await auth.asService('forms'), payload: { reason: 'Fill Form 1040' } });
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('123456789');
  });

  it('replaces a value, keeping one active value per subject', async () => {
    const res = await put('client', { kind: 'ssn', subject: 'taxpayer', value: '123-45-6780' });
    expect(res.statusCode).toBe(200);
    const list = await app.inject({ url: `/cases/${CASE}/identifiers`, headers: await auth.asService('interview') });
    expect(list.json()).toHaveLength(1);
    expect(list.json()[0].masked).toBe('***-**-6780');
    const old = await app.inject({ method: 'POST', url: `/identifiers/${ssnId}/reveal`, headers: await auth.asUser('cpa'), payload: { reason: 'check' } });
    expect(old.statusCode).toBe(404);
  });

  it('keeps one taxpayer number per person, an SSN or an ITIN', async () => {
    const kinds = async () => (await app.inject({ url: `/cases/${CASE}/identifiers`, headers: await auth.asUser('cpa') })).json().filter((i: { subject: string }) => i.subject === 'spouse').map((i: { kind: string }) => i.kind);
    await put('client', { kind: 'ssn', subject: 'spouse', value: '123-45-6781' });
    await put('cpa', { kind: 'itin', subject: 'spouse', value: '912-70-1234' });
    expect(await kinds()).toEqual(['itin']);
    expect(audit.events.at(-1)).toMatchObject({ action: 'vault.identifier_stored', metadata: { kind: 'itin', subject: 'spouse', replaced: 'ssn' } });
    await put('client', { kind: 'ssn', subject: 'spouse', value: '123-45-6781' });
    expect(await kinds()).toEqual(['ssn']);
    // A case from before this rule can hold both. The audit log then names both.
    await db.pool.query(`UPDATE identifiers SET status = 'active' WHERE subject = 'spouse' AND kind = 'itin'`);
    await put('cpa', { kind: 'itin', subject: 'spouse', value: '912-70-1234' });
    expect(await kinds()).toEqual(['itin']);
    expect(audit.events.at(-1)).toMatchObject({ metadata: { replaced: 'itin, ssn' } });
  });

  it('replaces only what the caller has seen, when it says what that is', async () => {
    const save = async (value: string, replaces?: string | null) => put('cpa', { kind: 'bank_account', subject: 'refund', value, ...(replaces === undefined ? {} : { replaces }) });
    const first = (await save('000123456789', null)).json();
    expect(first.masked).toBe('****6789');
    const stale = await save('000123456780', null);
    expect([stale.statusCode, stale.json().error]).toEqual([409, 'identifier_changed']);
    const second = (await save('000123456781', first.id)).json();
    expect((await save('000123456782', first.id)).json().error).toBe('identifier_changed');
    // Two at the same moment: one of them goes in.
    const both = await Promise.all([save('000123456783', second.id), save('000123456784', second.id)]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    // Without saying so, as the client's own screen does, the newest wins.
    expect((await save('000123456785')).statusCode).toBe(200);
  });

  it('stores the refund account in three parts, and says why a routing number is refused', async () => {
    for (const value of ['999999999', '123456789']) {
      const refused = await put('client', { kind: 'bank_routing', subject: 'refund', value });
      expect(refused.statusCode).toBe(400);
      expect(refused.json().error).toBe('routing_checksum_failed');
    }
    expect((await put('client', { kind: 'bank_routing', subject: 'refund', value: '021000021' })).json()).toMatchObject({ masked: '*****0021' });
    expect((await put('client', { kind: 'bank_account_type', subject: 'refund', value: 'savings' })).json()).toMatchObject({ placeholder: '[BANK_ACCOUNT_TYPE:refund]', masked: 'Savings' });
    expect((await put('client', { kind: 'bank_account_type', subject: 'refund', value: 'brokerage' })).statusCode).toBe(400);
    await db.pool.query(`UPDATE identifiers SET status = 'replaced' WHERE kind IN ('bank_routing', 'bank_account_type')`);
  });

  it('fails to decrypt a ciphertext moved to another row', async () => {
    await put('client', { kind: 'bank_account', subject: 'refund', value: '000123456789' });
    const rows = (await db.pool.query(`SELECT id, kind FROM identifiers WHERE status = 'active' ORDER BY kind`)).rows;
    const [account, ssn] = rows as [{ id: string }, { id: string }];
    // Copy the account ciphertext and keys onto the SSN row.
    await db.pool.query(
      `UPDATE identifiers t SET ciphertext = s.ciphertext, iv = s.iv, auth_tag = s.auth_tag, wrapped_key = s.wrapped_key
       FROM identifiers s WHERE s.id = $1 AND t.id = $2`,
      [account.id, ssn.id],
    );
    const res = await app.inject({ method: 'POST', url: `/identifiers/${ssn.id}/reveal`, headers: await auth.asUser('cpa'), payload: { reason: 'check' } });
    expect(res.statusCode).toBe(500);
  });
});
