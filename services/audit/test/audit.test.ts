import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestAuth, createTestDatabase } from '@cpagent/service-kit/testing';
import { buildApp } from '../src/app.ts';
import { createStore } from '../src/store.ts';

const TENANT = '00000000-0000-4000-8000-0000000000aa';
const OTHER_TENANT = '00000000-0000-4000-8000-0000000000bb';
const CASE = '00000000-0000-4000-8000-0000000000c1';

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let auth: Awaited<ReturnType<typeof createTestAuth>>;
let app: ReturnType<typeof buildApp>;

const event = (over: Record<string, unknown> = {}) => ({
  tenantId: TENANT,
  actor: { type: 'service', id: 'case' },
  action: 'case.fact_recorded',
  subject: { type: 'fact', id: 'f1' },
  caseId: CASE,
  metadata: { key: 'income.w2[0].wages' },
  ...over,
});

beforeAll(async () => {
  db = await createTestDatabase(fileURLToPath(new URL('../migrations', import.meta.url)));
  auth = await createTestAuth('audit');
  auth.addUser('cpa-sub', { userId: '00000000-0000-4000-8000-000000000001', tenantId: TENANT, role: 'cpa' });
  auth.addUser('client-sub', { userId: '00000000-0000-4000-8000-000000000002', tenantId: TENANT, role: 'client' });
  app = buildApp({ store: createStore(db.pool), ...auth.deps });
});

afterAll(async () => {
  await app.close();
  await db.drop();
});

describe('audit service', () => {
  it('accepts events from services and rejects users', async () => {
    const ok = await app.inject({ method: 'POST', url: '/internal/events', headers: await auth.asService('case'), payload: event() });
    expect(ok.statusCode).toBe(201);
    const asUser = await app.inject({ method: 'POST', url: '/internal/events', headers: await auth.asUser('cpa-sub'), payload: event() });
    expect(asUser.statusCode).toBe(401);
  });

  it('rejects metadata that looks like an identifier', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/internal/events',
      headers: await auth.asService('case'),
      payload: event({ metadata: { note: '123-45-6789' } }),
    });
    expect(res.statusCode).toBe(400);
  });

  it('shows the CPA only their own tenant, and logs the viewing', async () => {
    await app.inject({ method: 'POST', url: '/internal/events', headers: await auth.asService('case'), payload: event({ tenantId: OTHER_TENANT }) });
    const res = await app.inject({ url: `/events?caseId=${CASE}`, headers: await auth.asUser('cpa-sub') });
    expect(res.statusCode).toBe(200);
    const events = res.json();
    expect(events.every((e: { tenantId: string }) => e.tenantId === TENANT)).toBe(true);

    const again = await app.inject({ url: '/events', headers: await auth.asUser('cpa-sub') });
    expect(again.json()[0].action).toBe('audit.log_viewed');

    const client = await app.inject({ url: '/events', headers: await auth.asUser('client-sub') });
    expect(client.statusCode).toBe(403);
  });

  it('refuses updates and deletes at the database level', async () => {
    await expect(db.pool.query(`UPDATE audit_events SET action = 'x.y'`)).rejects.toThrow(/append-only/);
    await expect(db.pool.query('DELETE FROM audit_events')).rejects.toThrow(/append-only/);
    await expect(db.pool.query('TRUNCATE audit_events')).rejects.toThrow(/append-only/);
  });

  it('verifies the hash chain, and detects tampering', async () => {
    const res = await app.inject({ url: '/events/verify', headers: await auth.asUser('cpa-sub') });
    expect(res.json()).toMatchObject({ valid: true, firstInvalidSeq: null });
    expect(res.json().checked).toBeGreaterThan(2);

    // Simulate an attacker with superuser access who disables the trigger and edits a row.
    await db.pool.query('ALTER TABLE audit_events DISABLE TRIGGER audit_events_no_update_delete');
    await db.pool.query(`UPDATE audit_events SET action = 'case.tampered' WHERE seq = 2`);
    await db.pool.query('ALTER TABLE audit_events ENABLE TRIGGER audit_events_no_update_delete');

    const after = await app.inject({ url: '/events/verify', headers: await auth.asUser('cpa-sub') });
    expect(after.json()).toMatchObject({ valid: false, firstInvalidSeq: 2 });
  });
});
