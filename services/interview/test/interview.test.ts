import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { cases, consent, llm, vault } from '@cpagent/contracts';
import { HttpError } from '@cpagent/service-kit';
import { createTestAuth, createTestDatabase, memoryAudit } from '@cpagent/service-kit/testing';
import { toLlmMessages } from '../src/agent.ts';
import { buildApp } from '../src/app.ts';
import { asksForPrivateDetails, saysCannotAnswer } from '../src/checklist.ts';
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
/** Tax forms the client still has to check. */
let waiting = 0;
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
    // As in the case service: what a paper or the CPA confirmed stays, and so does the name it stands under.
    const place = /^(.*\[\d+\]\.)employer_name$/.exec(req.key)?.[1];
    const confirmed = (f: cases.Fact) => f.status === 'active' && f.source.type !== 'answer';
    if (current && req.source.type === 'answer' && (confirmed(current) || (place && facts.some((f) => f.key.startsWith(place) && confirmed(f))))) throw new HttpError(502, 'fact_confirmed', undefined, 409);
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
      // The database's clock, as in the case service: the Mac's can be a little ahead of the one in Docker, and the order of facts and notes counts.
      createdAt: (await db.pool.query<{ now: Date }>('SELECT clock_timestamp() AS now')).rows[0]!.now.toISOString(),
    });
  },
  consentStatus: async () => consentStatus,
  listIdentifiers: async () => identifiers,
  formsWaiting: async () => waiting,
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
    for (const text of ['my ssn is 123-45-6789', '123\u201145\u20116789', '123 - 45 - 6789', 'born 03\u201314\u20131985', 'I was born 03/14/1985', 'born March 14, 1985', 'account 1234 5678 9012', 'see [SSN:a123456789]']) {
      const res = await post('/messages', { text });
      expect(res.statusCode, text).toBe(400);
      expect(res.json().error).toBe('identifier_in_message');
    }
  });

  it('traces a fact to the client message that states it, never to a hidden event', async () => {
    script = [{ content: 'And the wages in box 1?' }];
    await post('/messages', { text: 'My employer is Acme Corp' });
    script = [{ content: 'Thanks. Please fill in your SSN under private details.' }];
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

  it('shows a private detail for each identifier still needed, until it is saved', async () => {
    script = [{ content: 'Next, please fill in your private details at the top of the page.' }];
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
    expect(sent.map((c) => (c.tools?.length ?? 0) > 0)).toEqual([false, false, true, false]);
    expect(res.json().messages.at(-1).text).toBe('What is your street address?');
  });

  it('offers no tools on the reply step after successful tool calls, and tools again after an error', async () => {
    script = [{ calls: [['flag_for_cpa', { note: 'reply-step test', fact_key: '' }]] }, { content: 'Thanks. What is your ZIP code?' }];
    await post('/messages', { text: 'something to flag' });
    expect(chats.at(-1)!.tools).toEqual([]);
    script = [{ calls: [['record_fact', { key: 'not.a.key', value: 'x' }]] }, { content: 'Let me ask again.' }];
    await post('/messages', { text: 'again' });
    expect(chats.at(-1)!.tools?.length).toBeGreaterThan(0);
  });

  describe('model calls per client message', () => {
    const recorded = [['taxpayer.occupation', 'Baker'], ['address.street', '1 Main St'], ['filing.status', 'single']] as const;
    const original = ports.chat;
    const call = (key: string, value: string) => ({ id: randomUUID(), type: 'function' as const, function: { name: 'record_fact', arguments: JSON.stringify({ key, value }) } });
    const message = (content: string | null, tool_calls: llm.ToolCall[] = []): llm.ChatResponse => ({ message: { content, tool_calls, reasoning: null }, model: 'test', usage: { promptTokens: 1, completionTokens: 1 }, redactions: 0 });
    /** A model that makes one call at a time: as a tool call when tools are offered, else written into its text. */
    const oneAtATime = (wanted: Array<[string, string]>, tail = '') => {
      ports.chat = async (req) => {
        chats.push(req);
        // The calls of this turn so far. One that was only written as text and ignored is tried again.
        const next = wanted[req.messages.flatMap((m) => (m.role === 'assistant' ? (m.tool_calls ?? []) : [])).length];
        if (!next || JSON.stringify(req.messages[0]).includes('Write only your reply')) return message('What is your ZIP code?');
        return req.tools?.length ? message(null, [call(...next)]) : message(`${JSON.stringify({ key: next[0], value: next[1] })}${JSON.stringify(req.messages[0]).includes('one line of JSON') ? '' : tail}`);
      };
    };

    beforeEach(async () => {
      facts = facts.filter((f) => !['income.w2[0].federal_withholding', ...recorded.map(([k]) => k as string)].includes(f.key));
      for (const [key, value] of recorded) await ports.recordFact(CASE, { key, value, source: { type: 'answer', messageId: randomUUID() } });
    });
    afterEach(() => {
      ports.chat = original;
    });

    it('stops when the model keeps recording facts it already has', async () => {
      // Reproduces a slow turn: one short amount took 8 model calls, past the free tier's 5 a minute.
      oneAtATime([['taxpayer.occupation', 'Baker'], ['income.w2[0].federal_withholding', '512.75'], ['address.street', '1 Main St'], ['filing.status', 'single'], ['taxpayer.occupation', 'Baker']]);
      const before = chats.length;
      const res = await post('/messages', { text: '512.75' });
      expect(chats.length - before).toBe(4);
      expect(facts.find((f) => f.key === 'income.w2[0].federal_withholding' && f.status === 'active')?.value).toBe(512.75);
      expect(res.json().messages.at(-1).text).toBe('What is your ZIP code?');
    });

    it('takes the facts and the reply from one response, asking for them as lines of JSON', async () => {
      ports.chat = original;
      const before = chats.length;
      script = [{ content: '{"key":"taxpayer.occupation","value":"Florist"}\n{"key":"income.w2[0].federal_withholding","value":"77.10"}\nWhat is your ZIP code?' }];
      const res = await post('/messages', { text: 'I am a Florist now, and box 2 is 77.10' });
      expect(chats.length - before).toBe(1);
      expect(chats.at(-1)!.tools).toEqual([]);
      expect(chats.at(-1)!.messages[0]!.content).toContain('one line of JSON for each new fact');
      expect(facts.filter((f) => f.status === 'active' && ['Florist', 77.1].includes(f.value as string | number))).toHaveLength(2);
      expect(res.json().messages.at(-1).text).toBe('What is your ZIP code?');
    });

    it('goes on with real tools when that response cannot be read or a value is refused', async () => {
      ports.chat = original;
      for (const content of ['record_fact taxpayer.occupation Florist', '{"key":"address.street","value":"9 Made Up Road"}\nWhat is your ZIP code?']) {
        const before = chats.length;
        script = [{ content }, { calls: [['record_fact', { key: 'taxpayer.occupation', value: 'Florist' }]] }, { content: 'What is your ZIP code?' }];
        const res = await post('/messages', { text: 'I am a Florist' });
        const sent = chats.slice(before);
        expect(sent[1]!.tools?.length).toBeGreaterThan(0);
        expect(sent[1]!.messages[0]!.content).not.toContain('one line of JSON');
        expect(res.json().messages.at(-1).text).toBe('What is your ZIP code?');
        expect(facts.some((f) => f.value === '9 Made Up Road')).toBe(false);
      }
    });

    it('records calls written into the reply without another action step, and keeps the reply after them', async () => {
      oneAtATime([['income.w2[0].federal_withholding', '640.10'], ['taxpayer.occupation', 'Teacher']], 'What is your ZIP code?');
      const before = chats.length;
      const res = await post('/messages', { text: '640.10, and I am a Teacher now' });
      expect(chats.length - before).toBe(2);
      expect(facts.filter((f) => f.status === 'active' && ['income.w2[0].federal_withholding', 'taxpayer.occupation'].includes(f.key)).map((f) => f.value).sort()).toEqual([640.1, 'Teacher']);
      expect(res.json().messages.at(-1).text).toBe('What is your ZIP code?');
    });

    it('still refuses a written call whose value the client did not type', async () => {
      oneAtATime([['taxpayer.occupation', 'Baker'], ['income.w2[0].federal_withholding', '999.99']], 'What is your ZIP code?');
      await post('/messages', { text: 'hello there' });
      expect(facts.some((f) => f.key === 'income.w2[0].federal_withholding')).toBe(false);
    });
  });

  it('never records an answer the model made up after its own question', async () => {
    script = [{ content: 'Do you want to itemize?{"key":"deductions.wants_to_itemize","value":"yes"}Do you want to itemize?' }, { content: 'Do you want to itemize?' }];
    await post('/messages', { text: 'ok' });
    expect(facts.some((f) => f.key === 'deductions.wants_to_itemize')).toBe(false);
  });

  it('shows one reply, not two, when a call that came with a reply is refused', async () => {
    const shown = (await post('/start')).json().messages.length;
    script = [{ content: '{"key":"address.city","value":"Springfield, OH"}What is your occupation?' }, { content: 'Which city do you live in?' }];
    const res = await post('/messages', { text: 'the usual place' });
    expect(res.json().messages.slice(shown).map((m: { text: string }) => m.text)).toEqual(['the usual place', 'Which city do you live in?']);
  });

  it('saves the same note for the CPA once', async () => {
    const note = { question: 'Client mentioned a boat.', fact_key: '' };
    script = [{ calls: [['flag_open_question', note]] }, { content: `${JSON.stringify(note)}What is your occupation?` }];
    await post('/messages', { text: 'I have a boat' });
    const notes = (await app.inject({ url: `/cases/${CASE}/interview/notes`, headers: await auth.asUser('cpa') })).json();
    expect(notes.filter((n: { text: string }) => n.text === note.question)).toHaveLength(1);
  });

  it('says whether a reply is still being written', async () => {
    const read = async () => (await app.inject({ url: `/cases/${CASE}/interview`, headers: await auth.asUser('client') })).json().replying;
    expect(await read()).toBe(false);
    const release = await createStore(db.pool).tryLock(CASE);
    expect(await read()).toBe(true);
    await release!();
    expect(await read()).toBe(false);
  });

  it('records open questions for the CPA, visible only to the CPA', async () => {
    script = [{ calls: [['flag_open_question', { question: 'Client sold some stock; out of scope.', fact_key: 'income.other_any' }]] }, { content: 'Noted.' }];
    await post('/messages', { text: 'I also sold some stock' });
    const asCpa = await app.inject({ url: `/cases/${CASE}/interview/notes`, headers: await auth.asUser('cpa') });
    expect(asCpa.json()).toContainEqual(expect.objectContaining({ kind: 'open_question', factKey: 'income.other_any' }));
    const asClient = await app.inject({ url: `/cases/${CASE}/interview/notes`, headers: await auth.asUser('client') });
    expect(asClient.statusCode).toBe(403);
    // The summary service gets the same list, and nobody else does.
    const internal = async (headers: Record<string, string>) => app.inject({ url: `/internal/cases/${CASE}/notes`, headers });
    expect((await internal(await auth.asService('summary'))).json()).toEqual(asCpa.json());
    for (const headers of [await auth.asService('documents'), await auth.asUser('cpa'), await auth.asUser('client'), {}]) expect((await internal(headers)).statusCode).toBeGreaterThanOrEqual(401);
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

describe('items the client cannot answer', () => {
  const recorded: Record<string, string | number | boolean> = {
    'filing.status': 'single', 'taxpayer.first_name': 'Robin', 'taxpayer.last_name': 'Quill', 'taxpayer.occupation': 'Baker',
    'address.street': '9 Oak Row', 'address.city': 'Salem', 'address.state': 'OR', 'address.zip': '97301', 'dependents.any': false,
    'income.w2_count': 1, 'income.w2[0].employer_name': 'Acme', 'income.w2[0].wages': 52000, 'income.w2[0].federal_withholding': 4100,
    'income.interest_count': 0, 'income.dividends_count': 0, 'income.other_any': false, 'deductions.wants_to_itemize': false,
    'payments.estimated_any': false, 'refund.direct_deposit': false,
  };
  const EIN = 'income.w2[0].employer_ein';
  const savedId = (kind: vault.IdentifierSummary['kind'], subject = 'taxpayer', masked = '****') => ({ id: randomUUID(), caseId: CASE, kind, subject, placeholder: `[${kind.toUpperCase()}:${subject}]`, masked, createdAt: new Date().toISOString() });
  /** The interview with everything recorded except the given keys, and the agent's question on screen. */
  async function setUp(missing: string[]) {
    await db.pool.query('DELETE FROM interview_messages');
    await db.pool.query('DELETE FROM interview_notes');
    facts = [];
    kase.status = 'interviewing';
    identifiers = [savedId('ssn'), savedId('date_of_birth')];
    for (const [key, value] of Object.entries(recorded)) {
      if (!missing.includes(key)) await ports.recordFact(CASE, { key, value, source: { type: 'answer', messageId: randomUUID() } });
    }
    script = [{ content: 'Next question?' }];
    expect((await post('/start')).statusCode).toBe(200);
  }
  const flag = (fact_key: string): [string, Record<string, unknown>] => ['flag_open_question', { question: `Client does not know ${fact_key}.`, fact_key }];
  const notes = async () => (await app.inject({ url: `/cases/${CASE}/interview/notes`, headers: await auth.asUser('cpa') })).json();
  const toolResults = () => JSON.stringify(chats.at(-1)!.messages.filter((m) => m.role === 'tool'));

  beforeEach(() => setUp([EIN]));

  it('submits once the last unknown item is left to the CPA as an open question', async () => {
    script = [{ calls: [flag(EIN)] }, { content: 'That is fine. Your CPA will follow up.' }];
    const res = await post('/messages', { text: "I don't know the EIN" });
    expect(kase.status).toBe('submitted');
    expect(res.json().progress.remaining).toBe(0);
    expect(res.json().actions).toEqual([{ type: 'finished' }]);
    expect(await notes()).toEqual([expect.objectContaining({ kind: 'open_question', factKey: EIN, deferred: true })]);
    // The model's list of what is needed agreed with that.
    expect(JSON.stringify(chats.at(-1)!.messages[0])).toContain('Everything is collected');
  });

  it('keeps an item needed when the client did not say they do not know it', async () => {
    script = [{ calls: [flag(EIN)] }, { content: 'What is the EIN?' }];
    const res = await post('/messages', { text: 'I sold some stock too' });
    expect(toolResults()).toContain('still needed');
    expect(await notes()).toEqual([expect.objectContaining({ deferred: false })]);
    expect(res.json().progress.remaining).toBe(1);
    expect(kase.status).toBe('interviewing');
  });

  it('lets one "I don\'t know" cover only the topic that was asked about', async () => {
    await setUp(['address.zip', EIN, 'income.other_any']);
    script = [{ calls: [flag('address.zip'), flag(EIN), flag('income.other_any')] }, { content: 'What is the EIN?' }];
    const res = await post('/messages', { text: 'not sure' });
    expect((await notes()).filter((n: { deferred: boolean }) => n.deferred).map((n: { factKey: string }) => n.factKey)).toEqual(['address.zip']);
    expect(res.json().progress.remaining).toBe(2);
  });

  it('matches "I don\'t know" to the W-2 being discussed when there are several', async () => {
    // The first W-2 lacks only its EIN; nothing has been asked about the second one yet.
    await ports.recordFact(CASE, { key: 'income.w2_count', value: 2, source: { type: 'answer', messageId: randomUUID() } });
    script = [{ calls: [flag(EIN), flag('income.w2[1].employer_name')] }, { content: 'Who is the second employer?' }];
    const res = await post('/messages', { text: "I don't know the EIN" });
    expect((await notes()).filter((n: { deferred: boolean }) => n.deferred).map((n: { factKey: string }) => n.factKey)).toEqual([EIN]);
    expect(res.json().progress.remaining).toBe(4);
  });

  it('stops a model that keeps flagging the same needed item', async () => {
    const original = ports.chat;
    const before = chats.length;
    // It writes the same flag every time until it is told to write only a reply.
    ports.chat = async (req) => {
      chats.push(req);
      const content = JSON.stringify(req.messages[0]).includes('Write only your reply') ? 'What is the EIN?' : JSON.stringify(flag(EIN)[1]);
      return { message: { content, tool_calls: [], reasoning: null }, model: 'test', usage: { promptTokens: 1, completionTokens: 1 }, redactions: 0 };
    };
    try {
      const res = await post('/messages', { text: 'it is complicated' });
      expect(res.json().messages.at(-1).text).toBe('What is the EIN?');
      expect(chats.length - before).toBe(4);
    } finally {
      ports.chat = original;
    }
  });

  it('saves a note again when the same one was settled by an answer', async () => {
    script = [{ calls: [flag(EIN)] }, { content: 'That is fine.' }];
    identifiers = [];
    await post('/messages', { text: "I don't know" });
    script = [{ calls: [['record_fact', { key: EIN, value: '12-3456789' }], flag(EIN)] }, { content: 'Thank you.' }];
    await post('/messages', { text: 'Maybe 12-3456789, not sure' });
    expect(await notes()).toEqual([expect.objectContaining({ factKey: EIN, deferred: false })]);
  });

  describe('replies written before the checklist changed', () => {
    const line = (key: string, value: string) => JSON.stringify({ key, value });
    const texts = (res: { json(): { messages: Array<{ role: string; text: string }> } }) => res.json().messages.filter((m) => m.role === 'agent').map((m) => m.text);

    it('asks for the bank details right after a yes to direct deposit', async () => {
      await setUp(['refund.direct_deposit']);
      script = [{ content: `${line('refund.direct_deposit', 'yes')}\nThank you, your CPA will review everything.` }, { content: 'Please fill in your three private details at the top.' }];
      const res = await post('/messages', { text: 'yes' });
      expect(texts(res)).not.toContain('Thank you, your CPA will review everything.');
      expect(texts(res).at(-1)).toBe('Please fill in your three private details at the top.');
      // The second call was told what is needed now.
      expect(JSON.stringify(chats.at(-1)!.messages[0])).toContain('bank_account_type');
      expect(res.json().progress.identifiersRemaining).toBe(3);
    });

    it('closes with a closing message, not with a question nobody can answer', async () => {
      await setUp(['refund.direct_deposit']);
      await ports.recordFact(CASE, { key: EIN, value: '12-3456789', source: { type: 'answer', messageId: randomUUID() } });
      script = [{ content: `${line('refund.direct_deposit', 'no')}\nWhat else should I know?` }, { content: 'Thank you. Your CPA will contact you.' }];
      const res = await post('/messages', { text: 'no' });
      expect(kase.status).toBe('submitted');
      expect(texts(res)).not.toContain('What else should I know?');
      expect(texts(res).at(-1)).toBe('Thank you. Your CPA will contact you.');
    });

    it('records facts whose keys appear only once the count is known', async () => {
      await setUp(['income.w2_count', 'income.w2[0].employer_name', EIN, 'income.w2[0].wages', 'income.w2[0].federal_withholding', 'refund.direct_deposit']);
      script = [{ content: `${line('income.w2_count', '1')}\nWho is the employer?` }, { content: `${line('income.w2[0].employer_name', 'Acme')}${line('income.w2[0].wages', '52000')}\nWhat is the EIN?` }];
      const res = await post('/messages', { text: 'One W-2, Acme, box 1 52000' });
      expect(facts.filter((f) => f.status === 'active').map((f) => f.key)).toEqual(expect.arrayContaining(['income.w2[0].employer_name', 'income.w2[0].wages']));
      expect(texts(res).at(-1)).toBe('What is the EIN?');
      expect(texts(res)).not.toContain('Who is the employer?');
    });

    it('does not lose a correction when the model only repeats the old value', async () => {
      const old = facts.find((f) => f.key === 'income.w2[0].wages')!.value as number;
      script = [
        { content: `${line('income.w2[0].wages', String(old))}\nThanks, I updated that.` },
        { calls: [['record_fact', { key: 'income.w2[0].wages', value: '54000' }]] },
        { content: 'Your wages are now 54000. What is the EIN?' },
      ];
      const res = await post('/messages', { text: 'Actually my wages were 54000' });
      expect(facts.find((f) => f.key === 'income.w2[0].wages' && f.status === 'active')?.value).toBe(54000);
      expect(texts(res)).not.toContain('Thanks, I updated that.');
    });

    it('does not lose a correction that comes with another new fact', async () => {
      const old = facts.find((f) => f.key === 'income.w2[0].wages')!.value as number;
      script = [
        { content: `${line('income.w2[0].wages', String(old))}${line(EIN, '12-3456789')}\nThanks, both are updated.` },
        { calls: [['record_fact', { key: 'income.w2[0].wages', value: '54000' }]] },
        { content: 'Your wages are now 54000.' },
      ];
      identifiers = [];
      const res = await post('/messages', { text: 'Actually wages were 54000, and the EIN is 12-3456789' });
      expect(facts.find((f) => f.key === 'income.w2[0].wages' && f.status === 'active')?.value).toBe(54000);
      expect(texts(res)).not.toContain('Thanks, both are updated.');
    });

    it('takes the reply from a model that repeats a fact beside it every time', async () => {
      const content = `${line('taxpayer.occupation', String(recorded['taxpayer.occupation']))}\nWhat is the EIN?`;
      script = Array.from({ length: 8 }, () => ({ content }));
      const before = chats.length;
      const res = await post('/messages', { text: 'yes, that is right' });
      expect(texts(res).at(-1)).toBe('What is the EIN?');
      expect(chats.length - before).toBe(3);
    });

    describe('when the last item arrives', () => {
      const original = ports.chat;
      beforeEach(async () => {
        await ports.recordFact(CASE, { key: EIN, value: '12-3456789', source: { type: 'answer', messageId: randomUUID() } });
        identifiers = [savedId('ssn')];
      });
      afterEach(() => {
        ports.chat = original;
      });

      it('closes properly when it is saved while the model is answering', async () => {
        script = [{ content: 'Please add your date of birth at the top.' }, { content: 'Thank you. Your CPA will contact you.' }];
        ports.chat = async (req) => {
          const res = await original(req);
          identifiers = [savedId('ssn'), savedId('date_of_birth')];
          return res;
        };
        const res = await post('/messages', { text: 'where do I put it?' });
        expect(kase.status).toBe('submitted');
        expect(texts(res)).not.toContain('Please add your date of birth at the top.');
        expect(texts(res).at(-1)).toBe('Thank you. Your CPA will contact you.');
      });

      it('waits for tax forms the client has not checked, and says so', async () => {
        identifiers = [savedId('ssn'), savedId('date_of_birth')];
        waiting = 1;
        try {
          script = [{ content: 'Please check the tax form you added.' }];
          const res = await post('/messages', { text: 'done' });
          expect(JSON.stringify(chats.at(-1)!.messages[0])).toContain('1 tax form');
          expect([kase.status, res.json().actions]).toEqual(['interviewing', []]);
          // Turning it down is enough to finish.
          waiting = 0;
          script = [{ content: 'Thank you. Your CPA will contact you.' }];
          expect((await post('/document-confirmed', { accepted: false })).json().messages.at(-1).text).toBe('Thank you. Your CPA will contact you.');
          expect(kase.status).toBe('submitted');
        } finally {
          waiting = 0;
        }
      });

      it('never closes by asking for the last answer again', async () => {
        identifiers = [savedId('ssn'), savedId('date_of_birth')];
        script = Array.from({ length: 8 }, () => ({ content: 'We need to call the function now.' }));
        const res = await post('/messages', { text: 'done' });
        expect(kase.status).toBe('submitted');
        expect(texts(res).at(-1)).toMatch(/^Thank you, that is everything/);
      });

      it('keeps a closing message that comes with a new note', async () => {
        identifiers = [savedId('ssn'), savedId('date_of_birth')];
        script = [{ content: `${JSON.stringify({ note: 'Client seemed unsure.', fact_key: '' })}\nThank you. Your CPA will contact you.` }];
        const before = chats.length;
        const res = await post('/messages', { text: 'I think that is all' });
        expect(chats.length - before).toBe(1);
        expect(texts(res).at(-1)).toBe('Thank you. Your CPA will contact you.');
        expect(kase.status).toBe('submitted');
      });
    });
  });

  it('does not reuse an old "I don\'t know" on a turn where the client typed nothing', async () => {
    identifiers = [];
    script = [{ content: 'Please fill in your private details.' }];
    await post('/messages', { text: 'no idea' });
    script = [{ calls: [flag(EIN)] }, { content: 'What is the EIN?' }];
    await post('/identifier-saved', { kind: 'ssn', subject: 'taxpayer' });
    expect(toolResults()).toContain('still needed');
    expect(kase.status).toBe('interviewing');
  });

  it('does not let an answer replace a value from a document, and flags it for the CPA once', async () => {
    const wages = 'income.w2[0].wages';
    await ports.recordFact(CASE, { key: wages, value: 40000, source: { type: 'document', documentId: randomUUID(), field: 'box 1', confidence: 0.99 } });
    script = [{ calls: [['record_fact', { key: wages, value: '9000' }]] }, { content: 'Your CPA will look at that. What is the EIN?' }];
    await post('/messages', { text: 'my wages were 9000' });
    expect(facts.filter((f) => f.key === wages && f.status === 'active').map((f) => f.value)).toEqual([40000]);
    script = [{ calls: [['record_fact', { key: wages, value: '9000' }]] }, { content: 'What is the EIN?' }];
    await post('/messages', { text: 'yes, 9000' });
    const flags = (await notes()).filter((n: { kind: string }) => n.kind === 'flag');
    expect(flags).toEqual([expect.objectContaining({ factKey: wages, text: expect.stringContaining('9000') })]);
  });

  it('does not rename an employer whose amounts came from a document', async () => {
    const [name, wages] = ['income.w2[0].employer_name', 'income.w2[0].wages'];
    await ports.recordFact(CASE, { key: wages, value: 40000, source: { type: 'document', documentId: randomUUID(), field: 'box 1', confidence: 0.99 } });
    script = [{ calls: [['record_fact', { key: name, value: 'Beta LLC' }]] }, { content: 'Your CPA will look at that.' }];
    await post('/messages', { text: 'the employer is Beta LLC' });
    expect(facts.find((f) => f.key === name && f.status === 'active')?.value).toBe('Acme');
    expect(await notes()).toEqual([expect.objectContaining({ kind: 'flag', factKey: name })]);
    // Another W-2 is not affected, and neither is a name that was still missing.
    await ports.recordFact(CASE, { key: 'income.w2_count', value: 2, source: { type: 'answer', messageId: randomUUID() } });
    script = [{ calls: [['record_fact', { key: 'income.w2[1].employer_name', value: 'Beta LLC' }]] }, { content: 'What is its EIN?' }];
    await post('/messages', { text: 'the second one is Beta LLC' });
    expect(facts.find((f) => f.key === 'income.w2[1].employer_name' && f.status === 'active')?.value).toBe('Beta LLC');
  });

  it('drops a note that the client does not know something once they have said it', async () => {
    // Reproduces a practice run: the note stayed for the CPA although the client answered next.
    script = [{ calls: [flag(EIN)] }, { content: 'What is the EIN?' }];
    await post('/messages', { text: 'one W-2' });
    expect(await notes()).toHaveLength(1);
    script = [{ calls: [['record_fact', { key: EIN, value: '12-3456789' }]] }, { content: 'Thank you.' }];
    await post('/messages', { text: '12-3456789' });
    expect(await notes()).toEqual([]);
  });

  it('keeps a note about something unknown that goes with an answer already given', async () => {
    script = [
      { calls: [['record_fact', { key: 'income.other_any', value: 'yes' }], ['flag_open_question', { question: 'Client sold stock but does not know the cost.', fact_key: 'income.other_any' }]] },
      { content: 'Your CPA will follow up.' },
    ];
    await post('/messages', { text: 'yes, I sold stock' });
    expect(await notes()).toHaveLength(1);
  });

  it('refuses keys that do not exist or are not needed, and saves nothing for them', async () => {
    script = [{ calls: [flag('income.w2.ein'), flag('income.w2[7].wages'), flag('spouse.first_name')] }, { content: 'What is the EIN?' }];
    await post('/messages', { text: "I don't know" });
    expect(toolResults()).toContain('\\"income.w2.ein\\" is not a key');
    expect(toolResults()).toContain('\\"income.w2[7].wages\\" is not needed');
    expect(await notes()).toEqual([]);
    expect(kase.status).toBe('interviewing');
  });

  it('lets a later answer win over the open question, and expands a count that was unknown', async () => {
    await setUp(['income.w2_count', 'income.w2[0].employer_name', EIN, 'income.w2[0].wages', 'income.w2[0].federal_withholding', 'refund.direct_deposit']);
    script = [{ calls: [flag('income.w2_count')] }, { content: 'Do you want direct deposit?' }];
    expect((await post('/messages', { text: "I'm not sure how many" })).json().progress.remaining).toBe(1);
    script = [{ calls: [['record_fact', { key: 'income.w2_count', value: '1' }]] }, { content: 'Who is the employer?' }];
    const res = await post('/messages', { text: 'Found it: one W-2' });
    // The four W-2 items are needed now, and the CPA no longer sees the count as open.
    expect(res.json().progress.remaining).toBe(5);
    expect(await notes()).toEqual([]);
  });

  it('accepts an EIN typed or pasted with a non-breaking hyphen', async () => {
    // Reproduces a refused answer: the agent wrote the example format with U+2011, and the client copied it.
    script = [{ calls: [['record_fact', { key: EIN, value: '12\u20113456789' }]] }, { content: 'Thank you.' }];
    await post('/messages', { text: '12\u20113456789' });
    expect(facts.find((f) => f.key === EIN)?.value).toBe('12-3456789');
  });

  it('asks for the three parts of the refund account, in the order of Form 1040', async () => {
    await setUp(['refund.direct_deposit']);
    await ports.recordFact(CASE, { key: EIN, value: '12-3456789', source: { type: 'answer', messageId: randomUUID() } });
    script = [{ calls: [['record_fact', { key: 'refund.direct_deposit', value: 'yes' }]] }, { content: 'Please fill in your private details at the top of the page.' }];
    const kinds = (res: { json: () => { actions: Array<{ kind?: string }> } }) => res.json().actions.map((a) => a.kind);
    const res = await post('/messages', { text: 'yes, direct deposit' });
    expect(kinds(res)).toEqual(['bank_routing', 'bank_account_type', 'bank_account']);
    expect(res.json().progress.identifiersRemaining).toBe(3);
    expect(kase.status).toBe('interviewing');
    identifiers.push(savedId('bank_routing', 'refund', '*****0021'));
    script = [{ content: 'Thanks. Next, the account type under private details.' }];
    expect(kinds(await post('/identifier-saved', { kind: 'bank_routing', subject: 'refund' }))).toEqual(['bank_account_type', 'bank_account']);
    identifiers.push(savedId('bank_account_type', 'refund', 'Checking'), savedId('bank_account', 'refund', '****6789'));
    script = [{ content: 'Thank you.' }];
    const done = await post('/identifier-saved', { kind: 'bank_account', subject: 'refund' });
    expect(kase.status).toBe('submitted');
    expect(done.json().savedDetails.slice(-3)).toEqual([
      { kind: 'bank_routing', subject: 'refund', label: 'Routing number for the refund account', masked: '*****0021' },
      { kind: 'bank_account_type', subject: 'refund', label: 'Account type for the refund account', masked: 'Checking' },
      { kind: 'bank_account', subject: 'refund', label: 'Account number for the refund account', masked: '****6789' },
    ]);
  });

  it('asks nothing more of an interview submitted before the account type was needed', async () => {
    await setUp(['refund.direct_deposit']);
    await ports.recordFact(CASE, { key: 'refund.direct_deposit', value: true, source: { type: 'answer', messageId: randomUUID() } });
    identifiers.push(savedId('bank_routing', 'refund'), savedId('bank_account', 'refund'));
    kase.status = 'submitted';
    const res = await app.inject({ url: `/cases/${CASE}/interview`, headers: await auth.asUser('client') });
    expect(res.json().actions).toEqual([{ type: 'finished' }]);
    expect(res.json().progress).toEqual({ remaining: 0, identifiersRemaining: 0 });
    expect(kase.status).toBe('submitted');
  });

  it('shows what is recorded in plain words, as soon as it is recorded', async () => {
    const read = async () => (await app.inject({ url: `/cases/${CASE}/interview`, headers: await auth.asUser('client') })).json();
    const find = (s: { collected: Array<{ key: string }> }, key: string) => s.collected.find((c) => c.key === key);
    const original = ports.chat;
    let midTurn: Awaited<ReturnType<typeof read>> | undefined;
    script = [{ calls: [flag(EIN)] }, { content: 'That is fine.' }];
    identifiers = [savedId('itin', 'taxpayer', '***-**-6789')];
    ports.chat = async (req) => {
      if (req.tools?.length === 0) midTurn = await read();
      return original(req);
    };
    try {
      const res = await post('/messages', { text: "I don't know the EIN" });
      const group = (await ports.listFacts(CASE)).find((f) => f.key === 'income.w2[0].employer_name')!.value;
      expect(find(res.json(), 'income.w2[0].wages')).toMatchObject({ group: `W-2 from ${group}`, label: 'Wages' });
      expect(find(res.json(), 'income.w2[0].wages')).toHaveProperty('value', expect.stringMatching(/^\$[\d,]+\.\d\d$/));
      expect(find(res.json(), EIN)).toMatchObject({ value: 'Left for your CPA' });
      expect(find(res.json(), 'filing.status')).toMatchObject({ group: 'About you', value: 'Single' });
      expect(find(res.json(), 'refund.direct_deposit')).toMatchObject({ group: 'Refund', value: 'No' });
      expect(res.json().savedDetails).toEqual([{ kind: 'itin', subject: 'taxpayer', label: "Taxpayer's SSN or ITIN", masked: '***-**-6789' }]);
      // Read while the turn was still running.
      expect(midTurn).toMatchObject({ replying: true });
      expect(find(midTurn, EIN)).toMatchObject({ value: 'Left for your CPA' });
      // Each group appears once, in one piece.
      const groups = res.json().collected.map((c: { group: string }) => c.group);
      expect(groups.filter((g: string, i: number) => g !== groups[i - 1])).toEqual([...new Set(groups)]);
      expect((await app.inject({ url: `/cases/${CASE}/interview`, headers: await auth.asUser('other') })).statusCode).toBe(404);
    } finally {
      ports.chat = original;
    }
  });

  it('still waits for identifiers when every fact is recorded or left to the CPA', async () => {
    identifiers = [savedId('ssn')];
    script = [{ calls: [flag(EIN)] }, { content: 'Please fill in your private details.' }];
    const res = await post('/messages', { text: "I don't know" });
    expect(res.json().progress).toEqual({ remaining: 0, identifiersRemaining: 1 });
    expect(kase.status).toBe('interviewing');
  });
});

describe('saving a private detail while a question is waiting', () => {
  beforeEach(async () => {
    await db.pool.query('DELETE FROM interview_messages');
    await db.pool.query('DELETE FROM interview_notes');
    facts = [];
    identifiers = [];
    kase.status = 'open';
  });
  const save = async (kind: 'ssn' | 'date_of_birth') => {
    identifiers = [...identifiers, { id: randomUUID(), caseId: CASE, kind, subject: 'taxpayer', placeholder: `[${kind.toUpperCase()}:taxpayer]`, masked: '****', createdAt: new Date().toISOString() }];
    return post('/identifier-saved', { kind, subject: 'taxpayer' });
  };

  it('does not ask the waiting question again', async () => {
    // Reproduces a user report: the client filled in both private details before answering the first
    // question, and each save made the agent ask for the filing status once more.
    script = [{ content: 'Hello! What is your filing status?' }, { content: 'What is your filing status?' }, { content: 'What is your filing status?' }];
    await post('/start');
    await save('ssn');
    const res = await save('date_of_birth');
    expect(res.statusCode).toBe(200);
    expect(res.json().messages.map((m: { text: string }) => m.text)).toEqual(['Hello! What is your filing status?']);
    expect(res.json().actions).toEqual([]);
  });

  it('carries on when the agent was waiting for a private detail, not for an answer', async () => {
    script = [{ content: 'Please fill in your SSN under private details.' }];
    await post('/start');
    script = [{ content: 'Thanks. What is your filing status?' }];
    expect((await save('ssn')).json().messages.at(-1).text).toBe('Thanks. What is your filing status?');
  });
});

describe('confirming a document', () => {
  beforeEach(async () => {
    await db.pool.query('DELETE FROM interview_messages');
    await db.pool.query('DELETE FROM interview_notes');
    facts = [];
    identifiers = [];
    kase.status = 'interviewing';
    script = [{ content: 'What is your filing status?' }];
    await post('/start');
  });

  const fromDocument = (key: string, value: string | number) => ports.recordFact(CASE, { key, value, source: { type: 'document', documentId: randomUUID(), field: 'box', confidence: 0.99 } });
  /** Asked for the employer of the one W-2, the last thing needed before it. */
  const askedForEmployer = async () => {
    const all = { 'filing.status': 'single', 'taxpayer.first_name': 'Robin', 'taxpayer.last_name': 'Quill', 'taxpayer.occupation': 'Baker', 'address.street': '9 Oak Row', 'address.city': 'Salem', 'address.state': 'OR', 'address.zip': '97301', 'dependents.any': false, 'income.w2_count': 1 };
    for (const [key, value] of Object.entries(all)) await ports.recordFact(CASE, { key, value, source: { type: 'answer', messageId: randomUUID() } });
    script = [{ content: 'Who is your employer?' }];
    await post('/messages', { text: 'one W-2' });
    await new Promise((resolve) => setTimeout(resolve, 5));
  };

  it('leaves a question standing that the document does not answer', async () => {
    // Reproduces a run on the real site: the filing status was asked again after every form.
    const before = chats.length;
    await fromDocument('income.w2[0].wages', 40000);
    const res = await post('/document-confirmed', { accepted: true });
    expect([res.statusCode, chats.length - before]).toEqual([200, 0]);
    expect(res.json().messages).toHaveLength(1);
    expect(res.json().collected).toEqual([expect.objectContaining({ value: '$40,000.00' })]);
  });

  it('goes on when the document answered the question, without showing the event or counting it as an answer', async () => {
    await askedForEmployer();
    for (const [f, v] of [['employer_name', 'Acme'], ['employer_ein', '11-1111111'], ['wages', 40000], ['federal_withholding', 4000]] as const) await fromDocument(`income.w2[0].${f}`, v);
    // Nothing the model writes on such a turn can pass for the client's words.
    script = [{ content: '{"key":"taxpayer.occupation","value":"Cook"}Thanks.' }, { content: 'Thank you, I have your W-2. Did you earn any interest?' }];
    const res = await post('/document-confirmed', { accepted: true });
    expect(res.json().messages.at(-1)).toMatchObject({ role: 'agent', text: 'Thank you, I have your W-2. Did you earn any interest?' });
    expect(res.json().messages.filter((m: { role: string }) => m.role === 'client')).toHaveLength(1);
    expect(JSON.stringify(chats.at(-1)!.messages)).toContain('has confirmed the values of a tax form');
    expect(facts.find((f) => f.key === 'taxpayer.occupation' && f.status === 'active')?.value).toBe('Baker');
  });

  it('goes on when the form was accepted while the agent was still writing its question', async () => {
    const chat = ports.chat;
    await askedForEmployer();
    // The client accepts the form during this turn: the question was thought of before that.
    ports.chat = async (req) => {
      const res = await chat(req);
      ports.chat = chat;
      for (const [f, v] of [['employer_name', 'Acme'], ['employer_ein', '11-1111111'], ['wages', 40000], ['federal_withholding', 4000]] as const) await fromDocument(`income.w2[0].${f}`, v);
      return res;
    };
    script = [{ content: 'Who is your employer, please?' }];
    await post('/messages', { text: 'what do you need?' });
    script = [{ content: 'Thank you, I have your W-2. Did you earn any interest?' }];
    const res = await post('/document-confirmed', { accepted: true });
    expect(res.json().messages.at(-1).text).toBe('Thank you, I have your W-2. Did you earn any interest?');
  });

  it('leaves the question standing when the document fills something left for the CPA', async () => {
    await askedForEmployer();
    script = [{ content: '{"question":"Client does not know the employer.","fact_key":"income.w2[0].employer_name"}\nWhat is the EIN?' }];
    await post('/messages', { text: "I don't know" });
    const before = chats.length;
    await fromDocument('income.w2[0].employer_name', 'Acme');
    await post('/document-confirmed', { accepted: true });
    expect(chats.length - before).toBe(0);
  });

  it('records no count or yes or no that the model works out from the document', async () => {
    await askedForEmployer();
    await fromDocument('income.w2[0].employer_name', 'Acme');
    script = [{ content: '{"key":"income.interest_count","value":"0"}Thank you.' }, { content: 'What is the EIN?' }];
    const res = await post('/document-confirmed', { accepted: true });
    expect(facts.some((f) => f.key === 'income.interest_count')).toBe(false);
    expect(res.json().messages.at(-1).text).toBe('What is the EIN?');
  });

  it('still takes an answer the agent never got to, when a form is confirmed next', async () => {
    const chat = ports.chat;
    ports.chat = async () => {
      throw new Error('the model is down');
    };
    expect((await post('/messages', { text: "I'm single and my first name is Dana" })).statusCode).toBe(500);
    ports.chat = chat;
    script = [{ content: '{"key":"filing.status","value":"single"}{"key":"taxpayer.first_name","value":"Dana"}\nWhat is your last name?' }];
    await post('/document-confirmed', { accepted: true });
    expect(facts.map((f) => f.key)).toEqual(['filing.status', 'taxpayer.first_name']);
  });

  it('asks nothing again when a form was only turned down', async () => {
    const before = chats.length;
    const res = await post('/document-confirmed', { accepted: false });
    expect([res.statusCode, chats.length - before]).toEqual([200, 0]);
  });

  it('is for the client of the case only, while the interview runs', async () => {
    expect((await post('/document-confirmed', { accepted: true }, 'other')).statusCode).toBe(404);
    expect((await post('/document-confirmed', { accepted: true }, 'cpa')).statusCode).toBe(403);
    kase.status = 'submitted';
    expect((await post('/document-confirmed', { accepted: true })).json().error).toBe('interview_closed');
  });
});

describe('asksForPrivateDetails', () => {
  it.each(['Please fill in your SSN under private details.', 'Please add the account type for your refund at the top.', 'All set. Could you fill in your date of birth at the top?', 'Please enter your SSN at the top. Thank you!'])('accepts: %s', (t) => {
    expect(asksForPrivateDetails(t)).toBe(true);
  });
  // Reproduces a repeated question: saving the next detail started a turn while this question waited.
  it.each(['Thanks, your SSN is saved. How many W-2 forms did you get?', 'Your private details go at the top. First, what is your filing status?', 'What is your filing status?', 'What is the EIN for Acme? Your SSN is safe.', 'Did you earn interest, for example from a checking or savings account?'])('refuses: %s', (t) => {
    expect(asksForPrivateDetails(t)).toBe(false);
  });
});

describe('saysCannotAnswer', () => {
  it.each(["I don't know", 'I don\u2019t know', 'dont know it', 'not sure', 'No idea', "I can't find my W-2", 'I do not have it with me', 'I lost it', 'idk'])('accepts: %s', (t) => {
    expect(saysCannotAnswer(t)).toBe(true);
  });
  it.each(['no', 'single', '9 Oak Row', 'Acme Corp', '12-3456789', 'I also sold some stock', 'not married'])('refuses: %s', (t) => {
    expect(saysCannotAnswer(t)).toBe(false);
  });
});

describe('toLlmMessages', () => {
  const row = (role: 'user' | 'assistant' | 'tool', extra: object = {}) => ({
    id: randomUUID(), role, content: 'x', tool_calls: null, tool_call_id: null, reasoning: null, visible: true, asks: null, created_at: new Date(), ...extra,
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
