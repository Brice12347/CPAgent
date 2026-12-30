/**
 * End-to-end check of the Phase 1 services running together over HTTP (npm run dev). Walks the
 * MVP flow: the CPA sets up the practice and invites a client, the client signs consent, the
 * interview starts, an SSN goes to the vault, facts are recorded, and the audit chain verifies.
 * Uses made-up data only. Run against a fresh local database.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { devToken } from './dev-token.ts';
import { DEV_DIR, SERVICES } from './services.ts';

const url = (service: keyof typeof SERVICES, path: string) => `http://localhost:${SERVICES[service]}${path}`;

async function call(service: keyof typeof SERVICES, method: string, path: string, subject: string, body?: unknown) {
  const res = await fetch(url(service, path), {
    method,
    headers: { authorization: `Bearer ${await devToken(subject)}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

function step(name: string, res: { status: number; json: unknown }, expected: number) {
  assert.equal(res.status, expected, `${name}: expected ${expected}, got ${res.status} ${JSON.stringify(res.json)}`);
  console.log(`ok  ${name}`);
}

const run = randomUUID().slice(0, 8);
const cpa = `smoke-cpa-${run}`;
const client = `smoke-client-${run}`;
const code = (await readFile(new URL('bootstrap-code.txt', DEV_DIR), 'utf8')).trim();

step(
  'CPA creates the practice',
  await call('identity', 'POST', '/bootstrap', cpa, { code, practiceName: 'Smoke Test Practice', email: 'cpa@example.com', displayName: 'Smoke CPA' }),
  201,
);
const invite = await call('identity', 'POST', '/invitations', cpa, { email: 'client@example.com', displayName: 'Casey Client' });
step('CPA invites a client', invite, 201);
const accepted = await call('identity', 'POST', '/invitations/accept', client, { code: invite.json.code });
step('client accepts the invitation', accepted, 201);

const kase = await call('case', 'POST', '/cases', cpa, { clientUserId: accepted.json.id, taxYear: 2026 });
step('CPA opens a 2026 case (case calls identity)', kase, 201);
const caseId = kase.json.id as string;

step('interview cannot start without consent (case calls consent)', await call('case', 'POST', `/cases/${caseId}/status`, client, { status: 'interviewing' }), 409);

const text = await call('consent', 'POST', '/consent-texts', cpa, {
  version: `dev-${run}`,
  title: 'DEVELOPMENT PLACEHOLDER - NOT APPROVED BY COUNSEL',
  body: 'Placeholder consent wording for local development only.',
  approvedByCounsel: false,
});
step('CPA publishes consent wording', text, 201);
const signed = await call('consent', 'POST', `/cases/${caseId}/consents`, client, {
  consentTextId: text.json.id,
  taxpayerName: 'Casey Client',
  signatureName: 'Casey Client',
  agree: true,
});
step('client signs consent (consent calls case)', signed, 201);

step('interview starts', await call('case', 'POST', `/cases/${caseId}/status`, client, { status: 'interviewing' }), 200);

const ssn = await call('vault', 'PUT', `/cases/${caseId}/identifiers`, client, { kind: 'ssn', subject: 'taxpayer', value: '123-45-6789' });
step('client stores an SSN in the vault (vault calls case)', ssn, 200);
assert.equal(ssn.json.placeholder, '[SSN:taxpayer]');

step(
  'CPA records a fact using the placeholder',
  await call('case', 'POST', `/cases/${caseId}/facts`, cpa, { key: 'taxpayer.ssn', value: ssn.json.placeholder, source: { type: 'cpa', note: 'Smoke test' } }),
  201,
);
step(
  'a raw SSN is refused as a fact',
  await call('case', 'POST', `/cases/${caseId}/facts`, cpa, { key: 'notes.misc', value: 'ssn 123-45-6789', source: { type: 'cpa', note: 'Smoke test' } }),
  400,
);
const revealed = await call('vault', 'POST', `/identifiers/${ssn.json.id}/reveal`, cpa, { reason: 'Smoke test review' });
step('CPA reveals the SSN with a reason', revealed, 200);
assert.equal(revealed.json.value, '123456789');
step('client cannot reveal', await call('vault', 'POST', `/identifiers/${ssn.json.id}/reveal`, client, { reason: 'x'.repeat(5) }), 403);

const started = await call('interview', 'POST', `/cases/${caseId}/interview/start`, client);
step('client opens the interview (interview calls consent, case, vault, llm-gateway)', started, 200);
assert.ok(started.json.messages.length >= 1, 'the agent did not greet the client');
step('an SSN typed into the chat is refused', await call('interview', 'POST', `/cases/${caseId}/interview/messages`, client, { text: 'my ssn is 123-45-6789' }), 400);
const replied = await call('interview', 'POST', `/cases/${caseId}/interview/messages`, client, { text: 'Hi, I am single and have one W-2.' });
step('client answers and the agent replies', replied, 200);
assert.ok(replied.json.messages.at(-1).role === 'agent', 'no agent reply');
step('CPA reads the interview notes', await call('interview', 'GET', `/cases/${caseId}/interview/notes`, cpa), 200);

const messageId = randomUUID();
step('CPA writes to the client (messaging calls case)', await call('messaging', 'POST', `/cases/${caseId}/messages`, cpa, { id: messageId, text: 'Do you have one more W-2?' }), 201);
step('an SSN in a message is refused', await call('messaging', 'POST', `/cases/${caseId}/messages`, client, { id: randomUUID(), text: 'my ssn is 123-45-6789' }), 400);
const waiting = await call('messaging', 'GET', '/messages/unread', client);
step('the client has a message waiting', waiting, 200);
assert.deepEqual(waiting.json, [{ caseId, count: 1 }]);
const thread = await call('messaging', 'GET', `/cases/${caseId}/messages`, client);
step('client reads it', thread, 200);
assert.equal(thread.json[0].text, 'Do you have one more W-2?');
step('client marks it as read', await call('messaging', 'POST', `/cases/${caseId}/messages/read`, client, { upTo: messageId }), 200);
assert.deepEqual((await call('messaging', 'GET', '/messages/unread', client)).json, []);

const events = await call('audit', 'GET', `/events?caseId=${caseId}`, cpa);
step('CPA reads the audit log for the case', events, 200);
const actions = (events.json as Array<{ action: string }>).map((e) => e.action);
for (const a of ['case.created', 'consent.signed', 'case.status_changed', 'vault.identifier_stored', 'case.fact_recorded', 'vault.identifier_revealed', 'llm.completion', 'interview.message_added', 'messaging.message_sent', 'messaging.thread_viewed', 'messaging.marked_read']) {
  assert.ok(actions.includes(a), `audit log is missing ${a}`);
}
assert.ok(!JSON.stringify(events.json).includes('6789'), 'audit log contains identifier digits');
const chain = await call('audit', 'GET', '/events/verify', cpa);
step('audit hash chain verifies', chain, 200);
assert.equal(chain.json.valid, true);

console.log('\nSmoke test passed.');
