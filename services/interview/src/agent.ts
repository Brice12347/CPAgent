import { interview, llm, type Actor, type cases } from '@cpagent/contracts';
import { containsIdentifier, type Queryable } from '@cpagent/service-kit';
import type { InterviewPorts } from './ports.ts';
import { looksGarbled, triesToCallTools } from './quality.ts';
import { TOOLS, systemPrompt } from './prompt.ts';
import type { Store } from './store.ts';

/** How many model calls one client message may trigger, so a confused model cannot loop forever. */
const MAX_STEPS = 8;
/** How many times a garbled reply is asked for again before the client gets a fallback. */
const MAX_GARBLED = 2;
const FALLBACK = 'Sorry, something went wrong on my side. Could you repeat your last answer?';
/** After a secure-field save there is no answer to repeat. */
const FALLBACK_AFTER_SAVE = 'Thanks, that is saved securely.';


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

type ToolOutcome = { result: string };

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

    default:
      return { result: `Error: unknown tool ${call.function.name}.` };
  }
}

/** How many earlier chat messages the model sees. Recorded facts are in the instructions, so older turns are not needed. */
const PAST_MESSAGES = 30;

/**
 * Converts the stored transcript into model messages.
 *
 * Earlier turns are sent as plain chat: their tool calls and results only repeat what the
 * instructions already list as recorded, so they are left out to save tokens. The current turn
 * (since the latest client message) is sent in full, with reasoning, and always pairs up: every
 * tool call has a result and no result is without its call. A turn that failed halfway therefore
 * cannot break every later turn.
 */
export function toLlmMessages(rows: Awaited<ReturnType<Store['history']>>): llm.LlmMessage[] {
  let lastUser = -1;
  rows.forEach((r, i) => {
    if (r.role === 'user') lastUser = i;
  });
  if (lastUser === -1) return [];

  const past: llm.LlmMessage[] = [];
  for (const r of rows.slice(0, lastUser + 1)) {
    if (r.role === 'user') past.push({ role: 'user', content: r.content ?? '' });
    else if (r.role === 'assistant' && r.content) past.push({ role: 'assistant', content: r.content });
  }
  let out = past.slice(-PAST_MESSAGES);
  // The window starts at a client message.
  const first = out.findIndex((m) => m.role === 'user');
  out = first === -1 ? [] : out.slice(first);

  let pending: string[] = [];
  const closePending = () => {
    for (const id of pending) out.push({ role: 'tool', tool_call_id: id, content: 'Error: no result was recorded for this call.' });
    pending = [];
  };
  for (const r of rows.slice(lastUser + 1)) {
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
        ...(r.reasoning ? { reasoning: r.reasoning } : {}),
      });
      pending = calls.map((c) => c.id);
    }
  }
  closePending();
  return out;
}

/**
 * Submits the interview once the checklist is complete: every fact recorded and every identifier
 * saved. The checklist decides this, not the model, so the turn that supplies the last item
 * always finishes, whichever step it ends on.
 */
async function checklistComplete(ports: InterviewPorts, caseId: string): Promise<boolean> {
  const facts = factMap(await ports.listFacts(caseId));
  const remaining = interview.remainingItems(facts, await ports.listIdentifiers(caseId));
  return remaining.missingFacts.length === 0 && remaining.missingIdentifiers.length === 0;
}

async function finishIfComplete(ports: InterviewPorts, caseId: string): Promise<boolean> {
  if (!(await checklistComplete(ports, caseId))) return false;
  await ports.setStatus(caseId, 'submitted');
  return true;
}

/** Said when the step limit runs out after the turn completed the checklist. */
const CLOSING = 'Thank you, that is everything I need. Your CPA will review it and contact you.';

/**
 * Runs the agent until it replies to the client: it may call tools several times first. The
 * caller has already added the client's message (if any) and holds the case's turn lease.
 */
export async function runAgent(ctx: TurnContext): Promise<{ finished: boolean }> {
  const { store, ports, caseAccess, write } = ctx;
  const base = { caseId: caseAccess.id, tenantId: caseAccess.tenantId };
  let garbled = 0;
  /**
   * After tool calls succeed, the next call is a reply step with no tools offered. With tools on
   * offer, the model often writes further tool calls into its reply as text; without them it
   * writes a clean reply (reproduced by replaying saved requests: 9 of 10 replies garbled with
   * tools, 1 of 10 without).
   */
  let replyStep = false;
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

    const tools = clientHasSpoken && !replyStep ? TOOLS : [];
    const res = await ports.chat({ ...base, purpose: 'interview.turn', messages, tools });
    const calls = res.message.tool_calls;
    let content = res.message.content?.trim() || null;
    // A reply step that writes tool calls as text still has facts to record: give it its tools
    // back for an action step, then ask for the reply again (reproduced from saved failures: 10 of
    // 10 such requests wrote JSON without tools, and 10 of 10 made proper calls with them).
    if (replyStep && calls.length === 0 && content && triesToCallTools(content)) {
      replyStep = false;
      continue;
    }
    if (content && looksGarbled(content)) {
      garbled++;
      if (calls.length > 0) {
        // Keep the tool calls; the model writes a fresh reply after their results.
        content = null;
      } else if (garbled <= MAX_GARBLED) {
        continue;
      } else {
        const lastUser = rows.findLast((r) => r.role === 'user');
        content = lastUser && !lastUser.visible ? FALLBACK_AFTER_SAVE : FALLBACK;
      }
    }
    // An empty reply with no tool calls says nothing: ask again without saving it.
    if (content === null && calls.length === 0) continue;
    await write(AGENT, 'interview.message_added', { role: 'assistant', toolCalls: calls.length, garbled }, (db) =>
      store.addMessage(db, { ...base, role: 'assistant', content, toolCalls: calls, reasoning: calls.length > 0 ? (res.message.reasoning?.slice(0, llm.MAX_REASONING) ?? null) : null, visible: true }),
    );
    if (calls.length === 0) return { finished: await finishIfComplete(ports, caseAccess.id) };

    let anyError = false;
    for (const call of calls) {
      let outcome: ToolOutcome;
      try {
        outcome = await executeTool(ctx, call);
      } catch {
        outcome = { result: 'Error: the tool failed. Try once more, or flag the item for the CPA.' };
      }
      anyError ||= outcome.result.startsWith('Error');
      await write(AGENT, 'interview.message_added', { role: 'tool', tool: call.function.name }, (db) =>
        store.addMessage(db, { ...base, role: 'tool', content: outcome.result, toolCallId: call.id, visible: false }),
      );
    }
    // The model recorded its facts and wrote its reply in one response, and every call worked:
    // no second call is needed. On any error it gets another step to put things right.
    if (content !== null && !anyError) return { finished: await finishIfComplete(ports, caseAccess.id) };
    // Next comes the reply, unless a call failed: then the model gets its tools again to put it right.
    replyStep = !anyError;
  }
  // Out of steps. If this turn completed the checklist, close the interview instead of asking the
  // client to repeat an answer that was already recorded.
  const complete = await checklistComplete(ports, caseAccess.id);
  const text = complete ? CLOSING : 'Sorry, I lost my place for a moment. Could you say that again?';
  await write(AGENT, 'interview.message_added', { role: 'assistant', toolCalls: 0 }, (db) =>
    store.addMessage(db, { ...base, role: 'assistant', content: text, visible: true }),
  );
  return { finished: await finishIfComplete(ports, caseAccess.id) };
}
