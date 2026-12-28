import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { interview, llm, type cases, type vault } from '@cpagent/contracts';
import { buildApp as buildInterview } from '@cpagent/interview/app';
import type { InterviewPorts } from '@cpagent/interview/ports';
import { createStore } from '@cpagent/interview/store';
import { buildApp as buildGateway } from '@cpagent/llm-gateway/app';
import type { LlmProvider } from '@cpagent/llm-gateway/provider';
import { createTestAuth, createTestDatabase, memoryAudit } from '@cpagent/service-kit/testing';
import { looksGarbled } from '@cpagent/interview/quality';
import type { Profile } from './profiles.ts';
import type { RunResult } from './score.ts';
import type { Simulator } from './simulator.ts';
import { track } from './watchdog.ts';

const TENANT = randomUUID();
const CLIENT = randomUUID();
const migrationsDir = join(dirname(fileURLToPath(import.meta.resolve('@cpagent/interview/package.json'))), 'migrations');

/**
 * Runs one synthetic interview end to end: the real interview service and llm-gateway, in
 * process, with in-memory stand-ins for the case, consent and vault services. The vault stand-in
 * stores no values: the simulated client never has real identifiers to give.
 */
export async function runProfile(profile: Profile, opts: { provider: LlmProvider; simulator: Simulator; maxTurns: number; log?: (line: string) => void }): Promise<RunResult> {
  const log = opts.log ?? (() => {});
  const db = await createTestDatabase(migrationsDir);
  const caseId = randomUUID();
  const kase: cases.CaseAccess = { id: caseId, tenantId: TENANT, clientUserId: CLIENT, taxYear: 2026, status: 'open' };
  const facts: cases.Fact[] = [];
  const identifiers: vault.IdentifierSummary[] = [];

  const gatewayAuth = await createTestAuth('llm-gateway');
  const gatewayAudit = memoryAudit();
  const completions: RunResult['completions'] = [];
  const failedRequests: RunResult['failedRequests'] = [];
  const recording: LlmProvider = {
    async complete(req) {
      const c = await track(`agent model call ${completions.length + 1}`, () => opts.provider.complete(req));
      completions.push({ content: c.content, reasoningChars: c.reasoning?.length ?? 0, toolCalls: c.toolCalls.map((t) => t.function.name), promptTokens: c.usage.promptTokens });
      const empty = !c.content?.trim() && c.toolCalls.length === 0;
      if (empty || (c.content && looksGarbled(c.content))) {
        failedRequests.push({ completion: completions.length - 1, content: c.content, request: { messages: req.messages, tools: req.tools } });
      }
      return c;
    },
  };
  const gateway = buildGateway({ provider: recording, audit: gatewayAudit, ...gatewayAuth.deps });

  const ports: InterviewPorts = {
    getCase: async (id) => (id === caseId ? { ...kase } : null),
    setStatus: async (_id, status) => {
      kase.status = status;
    },
    listFacts: async () => facts.filter((f) => f.status === 'active'),
    recordFact: async (id, req) => {
      if (kase.status !== 'interviewing') throw Object.assign(new Error('case not interviewing'), { code: 'case_closed' });
      const current = facts.find((f) => f.key === req.key && f.status === 'active');
      if (current) current.status = 'superseded';
      facts.push({
        id: randomUUID(),
        caseId: id,
        key: req.key,
        value: req.value,
        source: req.source,
        status: 'active',
        supersedes: req.supersedes ?? null,
        recordedBy: { type: 'service', id: 'interview' },
        createdAt: new Date().toISOString(),
      });
    },
    consentStatus: async () => ({ valid: true, consentId: randomUUID(), expiresAt: null, reason: 'valid' }),
    listIdentifiers: async () => identifiers,
    chat: async (req) => {
      const res = await gateway.inject({ method: 'POST', url: '/internal/chat', headers: await gatewayAuth.asService('interview'), payload: req });
      if (res.statusCode !== 200) throw new Error(`gateway returned ${res.statusCode}`);
      return llm.ChatResponse.parse(res.json());
    },
  };

  const auth = await createTestAuth('interview');
  auth.addUser('client', { userId: CLIENT, tenantId: TENANT, role: 'client' });
  const app = buildInterview({ store: createStore(db.pool), audit: memoryAudit(), ports, ...auth.deps });
  const call = async (path: string, payload?: object) =>
    app.inject({ method: payload ? 'POST' : 'GET', url: `/cases/${caseId}/interview${path}`, headers: await auth.asUser('client'), ...(payload ? { payload } : {}) });

  let refusedClientMessages = 0;
  let error: string | null = null;
  let turns = 0;
  let state: interview.InterviewState | null = null;
  try {
    let res = await track('interview start', () => call('/start', {}));
    if (res.statusCode !== 200) throw new Error(`start returned ${res.statusCode}`);
    state = interview.InterviewState.parse(res.json());
    let refused: string | undefined;
    while (turns < opts.maxTurns) {
      if (state.actions.some((a) => a.type === 'finished')) break;
      turns++;
      // Like a real client, fill in a secure field only when the agent asks for it.
      const asked = /secure field/i.test(state.messages.at(-1)?.role === 'agent' ? state.messages.at(-1)!.text : '');
      const secure = asked ? state.actions.find((a) => a.type === 'secure_identifier') : undefined;
      if (secure && secure.type === 'secure_identifier') {
        // The client fills in the secure field. Only the kind and subject are kept.
        identifiers.push({ id: randomUUID(), caseId, kind: secure.kind, subject: secure.subject, placeholder: `[${secure.kind.toUpperCase()}:${secure.subject}]`, masked: '****', createdAt: new Date().toISOString() });
        log(`  [secure field] ${secure.kind} for ${secure.subject}`);
        res = await track('interview turn after a secure-field save', () => call('/identifier-saved', { kind: secure.kind, subject: secure.subject }));
      } else {
        const shown = state.messages;
        const text = await track('simulated client reply', () => opts.simulator.reply(shown, refused ? { refused } : undefined));
        refused = undefined;
        log(`  client: ${text}`);
        res = await track('interview turn', () => call('/messages', { text }));
        if (res.statusCode === 400 && res.json().error === 'identifier_in_message') {
          refusedClientMessages++;
          refused = 'it looked like it contained an identifier or a full date.';
          continue;
        }
      }
      if (res.statusCode !== 200) throw new Error(`interview returned ${res.statusCode}: ${res.json().error ?? ''}`);
      state = interview.InterviewState.parse(res.json());
      const last = state.messages.at(-1);
      if (last?.role === 'agent') log(`  agent:  ${last.text.replace(/\s+/g, ' ')}`);
    }
  } catch (err) {
    error = (err as Error).message;
  }

  const store = createStore(db.pool);
  const notes = await store.notes(caseId);
  const history = await store.history(caseId);
  const refusedInventions = history.filter((r) => r.role === 'tool' && r.content?.includes('the client has not stated this value')).length;
  const auditedCalls = gatewayAudit.events.filter((e) => e.action === 'llm.completion');
  await db.drop();

  return {
    profileId: profile.id,
    finished: kase.status === 'submitted',
    turns,
    facts: Object.fromEntries(facts.filter((f) => f.status === 'active').map((f) => [f.key, f.value])),
    identifiersSaved: identifiers.map(({ kind, subject }) => ({ kind, subject })),
    notes: notes.map((n) => ({ kind: n.kind, text: n.text })),
    agentMessages: (state?.messages ?? []).filter((m) => m.role === 'agent').map((m) => m.text),
    refusedInventions,
    refusedClientMessages,
    error,
    completions,
    failedRequests,
    tokens: {
      agentPrompt: auditedCalls.reduce((n, e) => n + Number(e.metadata?.['promptTokens'] ?? 0), 0),
      agentCompletion: auditedCalls.reduce((n, e) => n + Number(e.metadata?.['completionTokens'] ?? 0), 0),
      simulator: opts.simulator.tokens.prompt + opts.simulator.tokens.completion,
      judge: 0,
    },
  };
}
