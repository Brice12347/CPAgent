import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { cases, consent, llm, vault } from '@cpagent/contracts';
import { createTestAuth, createTestDatabase, memoryAudit } from '@cpagent/service-kit/testing';
import { toLlmMessages } from '../src/agent.ts';
import { buildApp } from '../src/app.ts';
import type { InterviewPorts } from '../src/ports.ts';
import { createStore } from '../src/store.ts';

const TENANT = '00000000-0000-4000-8000-0000000000aa';
const CPA = '00000000-0000-4000-8000-000000000001';
const CLIENT = '00000000-0000-4000-8000-000000000002';
const OTHER = '00000000-0000-4000-8000-000000000003';
const CASE = '00000000-0000-4000-8000-0000000000c1';

let db: Awaited<ReturnType<typeof createTestDatabase>>;
let auth: Awaited<ReturnType<typeof createTestAuth>>;
let app: ReturnType<typeof buildApp>;
let audit: ReturnType<typeof memoryAudit>;
/** Fails the nth fact listing from now; the second one in a turn is inside record_fact. */
let failFactListIn = 0;

// ---- In-memory stand-ins for the other services ----
const kase: cases.CaseAccess = { id: CASE, tenantId: TENANT, clientUserId: CLIENT, taxYear: 2026, status: 'open' };
let facts: cases.Fact[] = [];
let identifiers: vault.IdentifierSummary[] = [];
let consentStatus: consent.ConsentStatus = { valid: true, consentId: randomUUID(), expiresAt: null, reason: 'valid' };
const chats: llm.ChatRequest[] = [];
/** Each model call takes the next scripted reply. */
let script: Array<{ content?: string; reasoning?: string; calls?: Array<[string, Record<string, unknown>]> }> = [];

const ports: InterviewPorts = {
  getCase: async (id) => (id === CASE ? { ...kase } : null),
  setStatus: async (_id, status) => {
    kase.status = status;
  },
  listFacts: async () => {
    if (failFactListIn > 0 && --failFactListIn === 0) throw new Error('case service timed out');
    return facts.filter((f) => f.status === 'active');
  },
  recordFact: async (caseId, req) => {
    const current = facts.find((f) => f.key === req.key && f.status === 'active');
    if (current) current.status = 'superseded';
    facts.push({
      id: randomUUID(),
      caseId,
      key: req.key,
      value: req.value,
      source: req.source,
      status: 'active',
      supersedes: req.supersedes ?? null,
      recordedBy: { type: 'service', id: 'interview' },
      createdAt: new Date().toISOString(),
    });
  },
  consentStatus: async () => consentStatus,
  listIdentifiers: async () => identifiers,
  chat: async (req) => {
    chats.push(req);
    const next = script.shift() ?? { content: 'OK.' };
    return {
      message: {
        content: next.content ?? null,
        tool_calls: (next.calls ?? []).map(([name, args]) => ({ id: randomUUID(), type: 'function' as const, function: { name, arguments: JSON.stringify(args) } })),
        reasoning: next.reasoning ?? null,
      },
      model: 'test',
      usage: { promptTokens: 1, completionTokens: 1 },
      redactions: 0,
    };
  },
};

beforeAll(async () => {
  db = await createTestDatabase(fileURLToPath(new URL('../migrations', import.meta.url)));
  auth = await createTestAuth('interview');
  auth.addUser('cpa', { userId: CPA, tenantId: TENANT, role: 'cpa' });
  auth.addUser('client', { userId: CLIENT, tenantId: TENANT, role: 'client' });
  auth.addUser('other', { userId: OTHER, tenantId: TENANT, role: 'client' });
  audit = memoryAudit();
  app = buildApp({ store: createStore(db.pool), audit, ports, ...auth.deps });
});

afterAll(async () => {
  await app.close();
  await db.drop();
});

const post = async (path: string, payload?: object, as = 'client') =>
  app.inject({ method: 'POST', url: `/cases/${CASE}/interview${path}`, headers: await auth.asUser(as), ...(payload ? { payload } : {}) });

describe('interview', () => {
  it('requires a valid consent', async () => {
    consentStatus = { valid: false, consentId: null, expiresAt: null, reason: 'none' };
    expect((await post('/start')).statusCode).toBe(409);
    consentStatus = { valid: true, consentId: randomUUID(), expiresAt: null, reason: 'valid' };
  });

  it('starts with a greeting and moves the case to interviewing', async () => {
    script = [{ content: 'Hi! I will ask about your 2026 taxes.' }];
    const res = await post('/start');
    expect(res.statusCode).toBe(200);
    expect(res.json().messages).toEqual([expect.objectContaining({ role: 'agent', text: 'Hi! I will ask about your 2026 taxes.' })]);
    expect(kase.status).toBe('interviewing');
    // Nothing has been said yet, so the opening call offers no tools.
    expect(chats.at(-1)!.tools).toEqual([]);
    // Calling start again resumes without another model call.
    const before = chats.length;
    expect((await post('/start')).json().messages).toHaveLength(1);
    expect(chats.length).toBe(before);
  });

  it('records facts from tool calls, citing the client message', async () => {
    script = [{ calls: [['record_fact', { key: 'filing.status', value: 'single' }]] }, { content: 'Got it. What is your first name?' }];
    const res = await post('/messages', { text: "I'm single" });
    expect(res.statusCode).toBe(200);
    expect(facts.find((f) => f.key === 'filing.status')).toMatchObject({ value: 'single', source: { type: 'answer' } });
    expect(res.json().messages.at(-1).text).toBe('Got it. What is your first name?');
    // The second model call saw the tool result.
    expect(JSON.stringify(chats.at(-1)!.messages)).toContain('Recorded filing.status');
  });

  it('passes reasoning back within the turn only', async () => {
    script = [{ reasoning: 'thinking about step one', calls: [['flag_for_cpa', { note: 'check this', fact_key: '' }]] }, { content: 'Next question?' }];
    await post('/messages', { text: 'something unusual' });
    const sent = chats.at(-1)!.messages;
    expect(sent.some((m) => m.role === 'assistant' && m.reasoning === 'thinking about step one')).toBe(true);
    script = [{ content: 'And then?' }];
    await post('/messages', { text: 'ok' });
    expect(JSON.stringify(chats.at(-1)!.messages)).not.toContain('thinking about step one');
  });

  it('never shows the client a garbled reply', async () => {
    script = [
      { content: 'We need to call finish_interview now.{"kind":"ssn"}' },
      { content: 'Okay … … … ... done' },
      { content: 'What city do you live in?' },
    ];
    const res = await post('/messages', { text: 'my street is 1 Main St' });
    const texts = res.json().messages.map((m: { text: string }) => m.text);
    expect(texts.at(-1)).toBe('What city do you live in?');
    expect(texts.join(' ')).not.toMatch(/finish_interview|…/);
    // Text that comes with tool calls is dropped if garbled, and the calls still run.
    script = [{ content: 'The user said Springfield.We should record.', calls: [['flag_for_cpa', { note: 'garbled test', fact_key: '' }]] }, { content: 'Thanks. What is your ZIP code?' }];
    const res2 = await post('/messages', { text: 'Springfield' });
    expect(res2.json().messages.at(-1).text).toBe('Thanks. What is your ZIP code?');
    expect(res2.json().messages.map((m: { text: string }) => m.text).join(' ')).not.toContain('The user said');
  });

  it('asks again after an empty reply without saving it, and keeps long reasoning within the limit', async () => {
    script = [{ content: '   ' }, { content: 'Could you tell me your occupation?' }];
    await post('/messages', { text: 'hmm' });
    expect(JSON.stringify(chats.at(-1)!.messages)).not.toContain('"content":null}');
    script = [{ reasoning: 'x'.repeat(60_000), calls: [['flag_for_cpa', { note: 'long reasoning', fact_key: '' }]] }, { content: 'Thanks. Next question?' }];
    expect((await post('/messages', { text: 'long' })).statusCode).toBe(200);
    const sent = chats.at(-1)!.messages.find((m) => m.role === 'assistant' && 'reasoning' in m && m.reasoning);
    expect(sent && 'reasoning' in sent ? sent.reasoning!.length : 0).toBe(50_000);
  });

  it('records facts and replies in one model call when every call works', async () => {
    const before = chats.length;
    script = [{ content: 'Thanks. What is your occupation?', calls: [['flag_for_cpa', { note: 'one-call test', fact_key: '' }]] }];
    const res = await post('/messages', { text: 'noted' });
    expect(chats.length - before).toBe(1);
    expect(res.json().messages.at(-1).text).toBe('Thanks. What is your occupation?');
    // A failed call gets a second step, so the model can put it right.
    const before2 = chats.length;
    script = [{ content: 'Got it.', calls: [['record_fact', { key: 'not.a.key', value: 'x' }]] }, { content: 'Sorry, let me ask again: what is your occupation?' }];
    await post('/messages', { text: 'again' });
    expect(chats.length - before2).toBe(2);
  });

  it('rejects bad values and unknown keys without recording them', async () => {
    script = [{ calls: [['record_fact', { key: 'income.w2_count', value: 'two' }], ['record_fact', { key: 'crypto.wallet', value: 'x' }]] }, { content: 'How many W-2s?' }];
    await post('/messages', { text: 'I have two W-2s I think' });
    expect(facts.some((f) => f.key === 'income.w2_count' || f.key === 'crypto.wallet')).toBe(false);
    const toolResults = JSON.stringify(chats.at(-1)!.messages.filter((m) => m.role === 'tool'));
    expect(toolResults).toContain('count must be');
    expect(toolResults).toContain('not a key you can record');
  });

  it('refuses identifiers and dates of birth typed into the chat', async () => {
    for (const text of ['my ssn is 123-45-6789', 'I was born 03/14/1985', 'born March 14, 1985', 'account 1234 5678 9012', 'see [SSN:a123456789]']) {
      const res = await post('/messages', { text });
      expect(res.statusCode, text).toBe(400);
      expect(res.json().error).toBe('identifier_in_message');
    }
  });

  it('traces a fact to the client message that states it, never to a hidden event', async () => {
    script = [{ content: 'And the wages in box 1?' }];
    await post('/messages', { text: 'My employer is Acme Corp' });
    script = [{ content: 'Thanks.' }];
    await post('/messages', { text: 'Box 1 says 52,000.00' });
    // A hidden event turn: the agent records both values now.
    script = [
      { calls: [['record_fact', { key: 'taxpayer.occupation', value: 'Acme Corp' }], ['record_fact', { key: 'taxpayer.last_name', value: 'Nguyen' }]] },
      { content: 'Noted.' },
    ];
    await post('/identifier-saved', { kind: 'ssn', subject: 'taxpayer' });
    const messages = (await app.inject({ url: `/cases/${CASE}/interview`, headers: await auth.asUser('client') })).json().messages;
    const employerMsg = messages.find((m: { text: string }) => m.text === 'My employer is Acme Corp');
    expect(facts.find((f) => f.key === 'taxpayer.occupation' && f.status === 'active')?.source).toEqual({ type: 'answer', messageId: employerMsg.id });
    // A value the client never typed is refused.
    expect(facts.some((f) => f.key === 'taxpayer.last_name')).toBe(false);
    expect(JSON.stringify(chats.at(-1)!.messages)).toContain('the client has not stated this value');
    facts = facts.filter((f) => f.key !== 'taxpayer.occupation');
  });

  it('keeps the transcript consistent when a tool fails', async () => {
    failFactListIn = 2;
    script = [{ calls: [['record_fact', { key: 'filing.status', value: 'single' }]] }, { content: 'Let me try that again later.' }];
    const res = await post('/messages', { text: 'still single' });
    expect(res.statusCode).toBe(200);
    expect(JSON.stringify(chats.at(-1)!.messages)).toContain('the tool failed');
  });

  it('shows a secure field for each identifier still needed, until it is saved', async () => {
    script = [{ content: 'Next, please fill in the secure fields on your screen.' }];
    const res = await post('/messages', { text: 'ok what next' });
    expect(res.json().actions).toEqual([
      expect.objectContaining({ type: 'secure_identifier', kind: 'ssn', subject: 'taxpayer' }),
      expect.objectContaining({ type: 'secure_identifier', kind: 'date_of_birth', subject: 'taxpayer' }),
    ]);

    identifiers = [{ id: randomUUID(), caseId: CASE, kind: 'ssn', subject: 'taxpayer', placeholder: '[SSN:taxpayer]', masked: '***-**-6789', createdAt: new Date().toISOString() }];
    script = [{ content: 'Thanks, saved.' }];
    const saved = await post('/identifier-saved', { kind: 'ssn', subject: 'taxpayer' });
    expect(saved.json().actions).toEqual([expect.objectContaining({ kind: 'date_of_birth' })]);
    expect(JSON.stringify(chats.at(-1)!.messages)).toContain("saved the Taxpayer's SSN or ITIN");
  });

  it('goes back to an action step when a reply step tries to call tools in its text', async () => {
    // Reproduces the pattern in saved failures: after recording one of two facts, the reply step
    // (no tools) writes the remaining record_fact call as JSON text.
    script = [
      { calls: [['flag_for_cpa', { note: 'first of two', fact_key: '' }]] },
      { content: '{"key":"taxpayer.occupation","value":"Baker"}What is your street address?' },
      { calls: [['flag_for_cpa', { note: 'second of two', fact_key: '' }]] },
      { content: 'What is your street address?' },
    ];
    const before = chats.length;
    const res = await post('/messages', { text: 'two things at once' });
    const sent = chats.slice(before);
    expect(sent.map((c) => (c.tools?.length ?? 0) > 0)).toEqual([true, false, true, false]);
    expect(res.json().messages.at(-1).text).toBe('What is your street address?');
  });

  it('offers no tools on the reply step after successful tool calls, and tools again after an error', async () => {
    script = [{ calls: [['flag_for_cpa', { note: 'reply-step test', fact_key: '' }]] }, { content: 'Thanks. What is your ZIP code?' }];
    await post('/messages', { text: 'something to flag' });
    expect(chats.at(-2)!.tools?.length).toBeGreaterThan(0);
    expect(chats.at(-1)!.tools).toEqual([]);
    script = [{ calls: [['record_fact', { key: 'not.a.key', value: 'x' }]] }, { content: 'Let me ask again.' }];
    await post('/messages', { text: 'again' });
    expect(chats.at(-1)!.tools?.length).toBeGreaterThan(0);
  });

  it('records open questions for the CPA, visible only to the CPA', async () => {
    script = [{ calls: [['flag_open_question', { question: 'Client sold some stock; out of scope.', fact_key: 'income.other_any' }]] }, { content: 'Noted.' }];
    await post('/messages', { text: 'I also sold some stock' });
    const asCpa = await app.inject({ url: `/cases/${CASE}/interview/notes`, headers: await auth.asUser('cpa') });
    expect(asCpa.json()).toContainEqual(expect.objectContaining({ kind: 'open_question', factKey: 'income.other_any' }));
    const asClient = await app.inject({ url: `/cases/${CASE}/interview/notes`, headers: await auth.asUser('client') });
    expect(asClient.statusCode).toBe(403);
  });

  it('finishes when the last answer completes the checklist', async () => {
    // Reproduces a review finding: the step after recording the last fact had no way to finish.
    const allFacts: Record<string, string> = {
      'filing.status': 'single', 'taxpayer.first_name': 'Robin', 'taxpayer.last_name': 'Quill', 'taxpayer.occupation': 'Baker',
      'address.street': '9 Oak Row', 'address.city': 'Salem', 'address.state': 'or', 'address.zip': '97301', 'dependents.any': 'no',
      'income.w2_count': '0', 'income.interest_count': '0', 'income.dividends_count': '0', 'income.other_any': 'no',
      'deductions.wants_to_itemize': 'no', 'payments.estimated_any': 'no',
    };
    const savedFacts = facts;
    const savedIds = identifiers;
    const savedStatus = kase.status;
    facts = [];
    for (const [key, value] of Object.entries(allFacts)) {
      await ports.recordFact(CASE, { key, value: key.endsWith('_count') ? Number(value) : value === 'no' ? false : value === 'yes' ? true : key === 'address.state' ? value.toUpperCase() : value, source: { type: 'answer', messageId: randomUUID() } });
    }
    identifiers = [
      { id: randomUUID(), caseId: CASE, kind: 'ssn', subject: 'taxpayer', placeholder: '[SSN:taxpayer]', masked: '****', createdAt: new Date().toISOString() },
      { id: randomUUID(), caseId: CASE, kind: 'date_of_birth', subject: 'taxpayer', placeholder: '[DATE_OF_BIRTH:taxpayer]', masked: '****', createdAt: new Date().toISOString() },
    ];
    kase.status = 'interviewing';
    // The client's answer supplies the last missing fact; the agent records it, then replies.
    script = [{ calls: [['record_fact', { key: 'refund.direct_deposit', value: 'no' }]] }, { content: 'Thank you. Your CPA will review everything and contact you.' }];
    const res = await post('/messages', { text: 'No direct deposit, mail a check.' });
    expect(res.statusCode).toBe(200);
    expect(kase.status).toBe('submitted');
    expect(res.json().actions).toContainEqual({ type: 'finished' });
    expect(res.json().messages.at(-1).text).toBe('Thank you. Your CPA will review everything and contact you.');

    // Reproduces a review finding: if the model then only returns empty replies until the step
    // limit, the turn must still finish, with a closing message rather than "say that again".
    facts = facts.filter((f) => f.key !== 'refund.direct_deposit');
    kase.status = 'interviewing';
    script = [{ calls: [['record_fact', { key: 'refund.direct_deposit', value: 'no' }]] }, ...Array.from({ length: 8 }, () => ({ content: '' }))];
    const res2 = await post('/messages', { text: 'Again: no direct deposit, mail a check.' });
    expect(kase.status).toBe('submitted');
    expect(res2.json().messages.at(-1).text).not.toMatch(/say that again/);
    facts = savedFacts;
    identifiers = savedIds;
    kase.status = savedStatus;
  });

  it('will not finish while items remain', async () => {
    script = [{ content: 'A few more questions. What is your ZIP code?' }];
    await post('/messages', { text: 'are we done?' });
    expect(kase.status).toBe('interviewing');
  });

  it('finishes when everything is recorded, and the interview then closes', async () => {
    const answers: Record<string, string> = {
      'taxpayer.first_name': 'Casey', 'taxpayer.last_name': 'Client', 'taxpayer.occupation': 'Teacher',
      'address.street': '1 Main St', 'address.city': 'Springfield', 'address.state': 'il', 'address.zip': '62701',
      'dependents.any': 'no', 'income.w2_count': '1', 'income.w2[0].employer_name': 'Acme', 'income.w2[0].employer_ein': '12-3456789',
      'income.w2[0].wages': '52,000.00', 'income.w2[0].federal_withholding': '4100', 'income.interest_count': '0',
      'income.dividends_count': '0', 'income.other_any': 'no', 'deductions.wants_to_itemize': 'no',
      'payments.estimated_any': 'no', 'refund.direct_deposit': 'no',
    };
    identifiers.push({ id: randomUUID(), caseId: CASE, kind: 'date_of_birth', subject: 'taxpayer', placeholder: '[DATE_OF_BIRTH:taxpayer]', masked: '****-**-**', createdAt: new Date().toISOString() });
    script = [
      { calls: Object.entries(answers).map(([key, value]) => ['record_fact', { key, value }] as [string, Record<string, unknown>]) },
      { content: 'All done. Your CPA will review everything.' },
    ];
    const res = await post('/messages', { text: 'Casey Client, Teacher, 1 Main St, Springfield IL 62701. Employer Acme, EIN 12-3456789, wages 52,000.00, withheld 4100.' });
    expect(res.statusCode).toBe(200);
    expect(kase.status).toBe('submitted');
    expect(res.json().actions).toContainEqual({ type: 'finished' });
    expect(facts.find((f) => f.key === 'income.w2[0].wages' && f.status === 'active')?.value).toBe(52000);
    expect(facts.find((f) => f.key === 'address.state')?.value).toBe('IL');
    expect((await post('/messages', { text: 'one more thing' })).statusCode).toBe(409);
  });

  it('audits every write and every read', async () => {
    const actions = new Set(audit.events.map((e) => e.action));
    for (const a of ['interview.message_added', 'interview.note_added', 'interview.viewed', 'interview.notes_viewed']) {
      expect(actions, a).toContain(a);
    }
    expect(JSON.stringify(audit.events)).not.toContain('Acme');
  });

  it('rolls back a message when its audit fails', async () => {
    const before = (await app.inject({ url: `/cases/${CASE}/interview`, headers: await auth.asUser('cpa') })).json().messages.length;
    kase.status = 'interviewing';
    audit.failNext = true;
    expect((await post('/messages', { text: 'hello again' })).statusCode).toBe(500);
    const after = (await app.inject({ url: `/cases/${CASE}/interview`, headers: await auth.asUser('cpa') })).json().messages.length;
    expect(after).toBe(before);
    kase.status = 'submitted';
  });

  it('allows one turn per case at a time', async () => {
    const store = createStore(db.pool);
    const release = await store.tryLock(CASE);
    expect(release).not.toBeNull();
    expect(await store.tryLock(CASE)).toBeNull();
    await release!();
    const again = await store.tryLock(CASE);
    expect(again).not.toBeNull();
    await again!();
  });

  it('keeps other clients out', async () => {
    expect((await app.inject({ url: `/cases/${CASE}/interview`, headers: await auth.asUser('other') })).statusCode).toBe(404);
  });
});

describe('toLlmMessages', () => {
  const row = (role: 'user' | 'assistant' | 'tool', extra: object = {}) => ({
    id: randomUUID(), role, content: 'x', tool_calls: null, tool_call_id: null, reasoning: null, visible: true, created_at: new Date(), ...extra,
  });
  const call = (id: string) => ({ id, type: 'function' as const, function: { name: 'record_fact', arguments: '{}' } });

  it('sends earlier turns as plain chat and the current turn in full, always paired', () => {
    const out = toLlmMessages([
      row('tool', { tool_call_id: 'cut-off' }),
      row('assistant', { content: 'Before any client message', tool_calls: [call('c-1')] }),
      row('user', { content: 'u1' }),
      row('assistant', { content: 'q1', tool_calls: [call('c0')], reasoning: 'old thinking' }),
      row('tool', { tool_call_id: 'c0' }),
      row('assistant', { content: null, tool_calls: [call('c00')] }),
      row('user', { content: 'u2' }),
      row('assistant', { content: null, tool_calls: [call('a'), call('b')], reasoning: 'current thinking' }),
      row('tool', { tool_call_id: 'a' }),
      row('tool', { tool_call_id: 'stray' }),
    ]);
    expect(out.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'tool', 'tool']);
    expect(out[1]).toEqual({ role: 'assistant', content: 'q1' });
    expect(out[3]).toMatchObject({ reasoning: 'current thinking', tool_calls: [{ id: 'a' }, { id: 'b' }] });
    expect(out[5]).toMatchObject({ role: 'tool', tool_call_id: 'b', content: expect.stringContaining('no result') });
    expect(JSON.stringify(out)).not.toContain('old thinking');
  });
});
