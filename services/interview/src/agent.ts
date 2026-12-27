import { interview, type Actor, type IdentifierKind, type cases, type llm } from '@cpagent/contracts';
import { containsIdentifier, type Queryable } from '@cpagent/service-kit';
import type { InterviewPorts } from './ports.ts';
import { looksGarbled } from './quality.ts';
import { TOOLS, systemPrompt } from './prompt.ts';
import type { Store } from './store.ts';

/** How many model calls one client message may trigger, so a confused model cannot loop forever. */
const MAX_STEPS = 8;
/** How many times a garbled reply is asked for again before the client gets a fallback. */
const MAX_GARBLED = 2;
const FALLBACK = 'Sorry, something went wrong on my side. Could you repeat your last answer?';

export const AGENT: Actor = { type: 'service', id: 'interview' };

type AuditMetadata = Record<string, string | number | boolean | null>;

/** Runs a write and its audit event in one transaction: a failed audit rolls the write back. */
export type AuditedWrite = <T>(actor: Actor, action: string, metadata: AuditMetadata, fn: (db: Queryable) => Promise<T>) => Promise<T>;

export type TurnContext = {
  store: Store;
  ports: InterviewPorts;
  caseAccess: cases.CaseAccess;
  write: AuditedWrite;
};

type ToolOutcome = { result: string; finished?: boolean };

const factMap = (facts: cases.Fact[]): interview.FactMap => Object.fromEntries(facts.map((f) => [f.key, f.value]));

function parseArgs(raw: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(raw) as unknown;
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const squash = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** True if the client's message states this value. */
function statedIn(message: string, type: interview.FactType, value: string | number | boolean): boolean {
  switch (type) {
    case 'money':
      return (message.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).some((n) => Number(n.replace(/,/g, '')) === value);
    case 'text':
      return squash(message).includes(squash(String(value)));
    case 'ein':
    case 'zip':
      return message.replace(/\s/g, '').includes(String(value)) || message.replace(/\D/g, '').includes(String(value).replace(/\D/g, ''));
    default:
      return true;
  }
}

/** Types whose value the model must take word for word from what the client typed. */
const VERBATIM: ReadonlySet<interview.FactType> = new Set(['money', 'text', 'ein', 'zip']);

/**
 * The client message a fact comes from. Values the client must state exactly (amounts, names,
 * EINs, ZIP codes) are traced to the newest message that contains them; others (yes or no,
 * choices, counts, states) to the client's newest message.
 */
async function sourceMessage(store: Store, caseId: string, type: interview.FactType, value: string | number | boolean) {
  const messages = await store.clientMessages(caseId);
  if (!VERBATIM.has(type)) return messages[0]?.id ?? null;
  return messages.find((m) => statedIn(m.content, type, value))?.id ?? null;
}

async function executeTool(ctx: TurnContext, call: llm.ToolCall): Promise<ToolOutcome> {
  const { store, ports, caseAccess, write } = ctx;
  const caseId = caseAccess.id;
  const args = parseArgs(call.function.arguments);
  if (!args) return { result: 'Error: arguments were not valid JSON.' };

  switch (call.function.name) {
    case 'record_fact': {
      const key = str(args['key']);
      const def = interview.definitionFor(key);
      if (!def) return { result: `Error: "${key}" is not a key you can record. For anything outside the list, use flag_open_question.` };
      const parsed = interview.parseFactValue(def, str(args['value']));
      if (!parsed.ok) return { result: `Error: ${parsed.reason}. Ask the client again if needed.` };
      const messageId = await sourceMessage(store, caseId, def.type, parsed.value);
      if (!messageId) {
        return { result: 'Error: the client has not stated this value. Record only what the client typed, exactly; ask them if needed.' };
      }
      const current = (await ports.listFacts(caseId)).find((f) => f.key === key);
      if (current && JSON.stringify(current.value) === JSON.stringify(parsed.value)) return { result: `Already recorded: ${key}.` };
      try {
        await ports.recordFact(caseId, {
          key,
          value: parsed.value,
          source: { type: 'answer', messageId },
          ...(current ? { supersedes: current.id } : {}),
        });
      } catch (err) {
        const code = err instanceof Error && 'code' in err ? String(err.code) : 'error';
        return { result: `Error: the fact was not recorded (${code}).` };
      }
      return { result: `Recorded ${key} = ${JSON.stringify(parsed.value)}.` };
    }

    case 'flag_open_question':
    case 'flag_for_cpa':
    case 'note_missing_document': {
      const text = str(args['question'] ?? args['note'] ?? args['document']);
      if (!text || text.length > 1000) return { result: 'Error: the note must be 1 to 1000 characters.' };
      if (containsIdentifier(text, { freeText: true })) return { result: 'Error: notes must not contain identifiers or dates of birth.' };
      const kind = call.function.name === 'flag_open_question' ? 'open_question' : call.function.name === 'flag_for_cpa' ? 'flag' : 'missing_document';
      const factKey = str(args['fact_key']) || null;
      await write(AGENT, 'interview.note_added', { kind, factKey }, (db) =>
        store.addNote(db, { caseId, tenantId: caseAccess.tenantId, kind, text, factKey }),
      );
      return { result: 'Noted for the CPA.' };
    }

    case 'request_secure_identifier': {
      const kind = str(args['kind']) as IdentifierKind;
      const subject = str(args['subject']);
      const req = interview.IDENTIFIER_REQUIREMENTS.find((r) => r.subject === subject && (r.kind === kind || (kind === 'itin' && r.kind === 'ssn')));
      if (!req) return { result: `Error: ${kind} for ${subject} is not needed.` };
      await write(AGENT, 'interview.identifier_requested', { kind, subject }, (db) => store.requestIdentifier(db, caseId, kind, subject, req.label));
      return { result: "The secure field is now on the client's screen. Tell them to enter it there, then wait for them." };
    }

    case 'finish_interview': {
      const facts = factMap(await ports.listFacts(caseId));
      const remaining = interview.remainingItems(facts, await ports.listIdentifiers(caseId));
      const left = [...remaining.missingFacts.map((m) => m.key), ...remaining.missingIdentifiers.map((m) => `${m.kind}:${m.subject}`)];
      if (left.length > 0) return { result: `Error: ${left.length} items are still needed: ${left.join(', ')}.` };
      await ports.setStatus(caseId, 'submitted');
      return { result: 'The interview is finished and has been sent to the CPA.', finished: true };
    }

    default:
      return { result: `Error: unknown tool ${call.function.name}.` };
  }
}

/**
 * Converts the stored transcript into model messages that always pair up: the window starts at a
 * client message, every tool call has a result, and no result is without its call. A turn that
 * failed halfway (a crash, a timeout) therefore cannot break every later turn.
 */
export function toLlmMessages(rows: Awaited<ReturnType<Store['history']>>): llm.LlmMessage[] {
  const start = rows.findIndex((r) => r.role === 'user');
  // Reasoning is passed back only for steps since the latest client message, as gpt-oss expects.
  let lastUser = -1;
  rows.forEach((r, i) => {
    if (r.role === 'user') lastUser = i;
  });
  const out: llm.LlmMessage[] = [];
  let pending: string[] = [];
  const closePending = () => {
    for (const id of pending) out.push({ role: 'tool', tool_call_id: id, content: 'Error: no result was recorded for this call.' });
    pending = [];
  };
  for (const [i, r] of rows.entries()) {
    if (start === -1 || i < start) continue;
    if (r.role === 'tool') {
      const i = r.tool_call_id ? pending.indexOf(r.tool_call_id) : -1;
      if (i === -1) continue;
      pending.splice(i, 1);
      out.push({ role: 'tool', tool_call_id: r.tool_call_id!, content: r.content ?? '' });
      continue;
    }
    closePending();
    if (r.role === 'assistant') {
      const calls = r.tool_calls ?? [];
      out.push({
        role: 'assistant',
        content: r.content,
        ...(calls.length ? { tool_calls: calls } : {}),
        ...(i > lastUser && r.reasoning ? { reasoning: r.reasoning } : {}),
      });
      pending = calls.map((c) => c.id);
    } else {
      out.push({ role: 'user', content: r.content ?? '' });
    }
  }
  closePending();
  return out;
}

/**
 * Runs the agent until it replies to the client: it may call tools several times first. The
 * caller has already added the client's message (if any) and holds the case's turn lease.
 */
export async function runAgent(ctx: TurnContext): Promise<{ finished: boolean }> {
  const { store, ports, caseAccess, write } = ctx;
  const base = { caseId: caseAccess.id, tenantId: caseAccess.tenantId };
  let garbled = 0;
  for (let step = 0; step < MAX_STEPS; step++) {
    const facts = factMap(await ports.listFacts(caseAccess.id));
    const remaining = interview.remainingItems(facts, await ports.listIdentifiers(caseAccess.id));
    const rows = await store.history(caseAccess.id);
    const greeted = rows.some((r) => r.role === 'assistant' && r.content);
    const system = systemPrompt({ taxYear: caseAccess.taxYear, facts, remaining, notes: await store.notes(caseAccess.id), greeted });
    const history = toLlmMessages(rows);
    // Before the client has said anything there is nothing to record, so the model gets no tools.
    const clientHasSpoken = rows.some((r) => r.role === 'user');
    const messages: llm.LlmMessage[] = [{ role: 'system', content: system }, ...history];
    if (history.length === 0) messages.push({ role: 'user', content: '(The client has opened the interview.)' });

    const res = await ports.chat({ ...base, purpose: 'interview.turn', messages, tools: clientHasSpoken ? TOOLS : [] });
    const calls = res.message.tool_calls;
    let content = res.message.content?.trim() || null;
    if (content && looksGarbled(content)) {
      garbled++;
      if (calls.length > 0) {
        // Keep the tool calls; the model writes a fresh reply after their results.
        content = null;
      } else if (garbled <= MAX_GARBLED) {
        continue;
      } else {
        content = FALLBACK;
      }
    }
    await write(AGENT, 'interview.message_added', { role: 'assistant', toolCalls: calls.length, garbled }, (db) =>
      store.addMessage(db, { ...base, role: 'assistant', content, toolCalls: calls, reasoning: calls.length > 0 ? res.message.reasoning : null, visible: true }),
    );
    if (calls.length === 0) {
      if (content === null) continue;
      return { finished: false };
    }

    let finished = false;
    for (const call of calls) {
      let outcome: ToolOutcome;
      try {
        outcome = await executeTool(ctx, call);
      } catch {
        outcome = { result: 'Error: the tool failed. Try once more, or flag the item for the CPA.' };
      }
      finished ||= outcome.finished === true;
      await write(AGENT, 'interview.message_added', { role: 'tool', tool: call.function.name }, (db) =>
        store.addMessage(db, { ...base, role: 'tool', content: outcome.result, toolCallId: call.id, visible: false }),
      );
    }
    if (finished) return { finished: true };
  }
  await write(AGENT, 'interview.message_added', { role: 'assistant', toolCalls: 0 }, (db) =>
    store.addMessage(db, { ...base, role: 'assistant', content: 'Sorry, I lost my place for a moment. Could you say that again?', visible: true }),
  );
  return { finished: false };
}
