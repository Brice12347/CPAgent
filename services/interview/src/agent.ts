import { randomUUID } from 'node:crypto';
import { interview, llm, type Actor, type cases } from '@cpagent/contracts';
import { containsIdentifier, type Queryable } from '@cpagent/service-kit';
import { loadChecklist, saysCannotAnswer, topicOf } from './checklist.ts';
import type { InterviewPorts } from './ports.ts';
import { looksGarbled, triesToCallTools, writtenCalls } from './quality.ts';
import { TOOLS, systemPrompt } from './prompt.ts';
import type { Store } from './store.ts';

/** How many model calls one client message may trigger, so a confused model cannot loop forever. */
const MAX_STEPS = 8;
/** How many times a garbled reply is asked for again before the client gets a fallback. */
const MAX_GARBLED = 2;
const FALLBACK = 'Sorry, something went wrong on my side. Could you repeat your last answer?';
/** After a private detail is saved there is no answer to repeat. */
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

type ToolOutcome = {
  result: string;
  /** True if the call only repeated a fact that is already recorded. */
  repeat?: boolean;
};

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

/**
 * Whether an open question may stand in for a needed fact, so the interview can finish without it.
 * The model cannot decide this alone, or it could skip questions. The client's message in this turn
 * must say they do not know, and the key must belong to the topic that was next when they wrote it.
 * Otherwise the item stays needed and is asked about again.
 */
type Deferrable = {
  topic: string | null;
  /** False when the turn began with an event, such as a saved private detail, and nothing the client typed is unanswered. */
  spoke: boolean;
};

async function executeTool(ctx: TurnContext, call: llm.ToolCall, deferrable: Deferrable): Promise<ToolOutcome> {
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
      const current = (await ports.listFacts(caseId)).find((f) => f.key === key);
      if (current && JSON.stringify(current.value) === JSON.stringify(parsed.value)) {
        return { result: `Already recorded: ${key}. Do not record it again. Record what is new in the client's latest message, or write your reply.`, repeat: true };
      }
      // Without new words from the client, a count or a yes or no could only be the model's own idea.
      if (!deferrable.spoke && !VERBATIM.has(def.type)) return { result: 'Error: the client typed nothing in this turn. Record nothing, and ask them.' };
      const messageId = await sourceMessage(store, caseId, def.type, parsed.value);
      if (!messageId) {
        return { result: 'Error: the client has not stated this value. Record only what the client typed, exactly; ask them if needed.' };
      }
      try {
        await ports.recordFact(caseId, {
          key,
          value: parsed.value,
          source: { type: 'answer', messageId },
          ...(current ? { supersedes: current.id } : {}),
        });
      } catch (err) {
        const code = err instanceof Error && 'code' in err ? String(err.code) : 'error';
        if (code !== 'fact_confirmed') return { result: `Error: the fact was not recorded (${code}).` };
        // A paper or the CPA stands behind the value on file. The two disagree, so the CPA decides.
        const text = `The client answered ${JSON.stringify(parsed.value)} for ${key}, which differs from the value on file. The value on file was kept.`;
        const known = (await store.notes(caseId)).some((n) => n.kind === 'flag' && n.factKey === key && n.text === text);
        if (!known) {
          await write(AGENT, 'interview.note_added', { kind: 'flag', factKey: key, deferred: false }, (db) =>
            store.addNote(db, { caseId, tenantId: caseAccess.tenantId, kind: 'flag', text, factKey: key, deferred: false }),
          );
        }
        return { result: `Kept the value on file for ${key}, and flagged the difference for the CPA. Do not record it again. Tell the client their CPA will look at it.`, repeat: known };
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
      let needed = false;
      if (kind === 'open_question' && factKey !== null) {
        if (!interview.definitionFor(factKey)) return { result: `Error: "${factKey}" is not a key from the list. Use one, or an empty string.` };
        const { facts, deferred, remaining } = await loadChecklist(ports, store, caseId);
        needed = remaining.missingFacts.some((m) => m.key === factKey);
        if (!needed && !(factKey in facts) && !deferred.has(factKey)) {
          return { result: `Error: "${factKey}" is not needed for this client. Use a key from the list, or an empty string.` };
        }
      }
      const defer = needed && factKey !== null && topicOf(factKey) === deferrable.topic;
      // The model may make the same call twice in a turn; the CPA needs the note once.
      const repeat = !defer && (await loadChecklist(ports, store, caseId)).notes.some((n) => n.kind === kind && n.factKey === factKey && squash(n.text) === squash(text));
      if (!repeat) {
        await write(AGENT, 'interview.note_added', { kind, factKey, deferred: defer }, (db) =>
          store.addNote(db, { caseId, tenantId: caseAccess.tenantId, kind, text, factKey, deferred: defer }),
        );
      }
      if (defer) return { result: `Left ${factKey} for the CPA. Do not ask for it again.` };
      if (needed) return { result: `Noted for the CPA, but ${factKey} is still needed. Record it, or ask the client about it. It can be left for the CPA only after they are asked and say "I don't know".`, repeat };
      return { result: 'Noted for the CPA.', repeat };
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
 * Submits the interview once the checklist is complete: every fact recorded or left to the CPA, and
 * every identifier saved. The checklist decides this, not the model, so the turn that supplies the last item
 * always finishes, whichever step it ends on.
 */
async function finishIfComplete(ports: InterviewPorts, store: Store, caseId: string): Promise<boolean> {
  if (!(await loadChecklist(ports, store, caseId)).complete) return false;
  await ports.setStatus(caseId, 'submitted');
  return true;
}

/** Words of a client who is putting an earlier answer right. */
const CORRECTING = /\b(?:actually|correct(?:ed|ion)?|mistake|wrong|meant|instead|change|should (?:be|have been))\b/i;

/** Said when everything is collected but the model gives no usable closing message. */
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
  /**
   * The first step asks for the facts and the reply in one response, with the facts as lines of JSON,
   * so a simple answer takes one model call. Asked for both, the model leaves the reply out when it
   * calls tools (0 of 4 synthetic answers) but not when it writes the facts (9 of 10, with none
   * dropped or made up). When that does not work out, the steps after it go on with real tools.
   */
  let written = true;
  /**
   * Steps whose calls only repeated recorded facts. After the first, the model gets its tools again,
   * because the fact the client just gave may still be missing. After the second it is told that
   * nothing is left to record, or it goes on repeating until the steps run out (8 calls for one
   * amount, reproduced from a slow turn).
   */
  let repeats = 0;
  let replyOnly = false;
  let deferrable: Deferrable | null = null;
  for (let step = 0; step < MAX_STEPS; step++) {
    const { facts, remaining, notes, waiting, complete: wasComplete } = await loadChecklist(ports, store, caseAccess.id);
    const rows = await store.history(caseAccess.id);
    if (!deferrable) {
      // Fixed at the start of the turn, so one "I don't know" cannot clear topic after topic.
      const latest = rows.findLast((r) => r.role === 'user');
      const next = remaining.missingFacts[0];
      const answered = rows.findLastIndex((r) => r.role === 'assistant' && r.content !== null);
      const spoke = rows.slice(answered + 1).some((r) => r.role === 'user' && r.visible);
      deferrable = { spoke, topic: next && latest?.visible && saysCannotAnswer(latest.content ?? '') ? topicOf(next.key) : null };
    }
    const greeted = rows.some((r) => r.role === 'assistant' && r.content);
    // Before the client has said anything there is nothing to record, so the model gets no tools.
    const clientHasSpoken = rows.some((r) => r.role === 'user');
    const system = systemPrompt({ taxYear: caseAccess.taxYear, facts, remaining, notes, waiting, greeted, replyOnly, written: written && clientHasSpoken });
    const history = toLlmMessages(rows);
    const messages: llm.LlmMessage[] = [{ role: 'system', content: system }, ...history];
    if (history.length === 0) messages.push({ role: 'user', content: '(The client has opened the interview.)' });

    const tools = clientHasSpoken && !replyStep && !written ? TOOLS : [];
    const res = await ports.chat({ ...base, purpose: 'interview.turn', messages, tools });
    const wasWritten = written;
    written = false;
    let calls = res.message.tool_calls;
    let content = res.message.content?.trim() || null;
    let more = false;
    // The model often writes further tool calls into its text as JSON, followed by its reply. Run
    // them as they are, with the same checks as real calls, instead of spending a call to ask again.
    if (clientHasSpoken && calls.length === 0 && content) {
      const written = writtenCalls(content);
      if (written.calls.length > 0) {
        calls = written.calls.map((c) => ({ id: `written_${randomUUID()}`, type: 'function' as const, function: { name: c.name, arguments: JSON.stringify(c.args) } }));
        content = written.reply;
        more = written.more === true;
      }
    }
    // A step without tools that names them but holds no readable call still has facts to record:
    // give it its tools for an action step, then ask for the reply again.
    if ((replyStep || wasWritten) && clientHasSpoken && !replyOnly && calls.length === 0 && content && triesToCallTools(content)) {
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
        content = wasComplete ? CLOSING : lastUser && !lastUser.visible ? FALLBACK_AFTER_SAVE : FALLBACK;
      }
    }
    // An empty reply with no tool calls says nothing: ask again without saving it.
    if (content === null && calls.length === 0) continue;
    // The last private detail was saved while the model was writing: ask for a closing message
    // instead of closing on a question.
    if (calls.length === 0 && !wasComplete && (await loadChecklist(ports, store, caseAccess.id)).complete) {
      replyStep = true;
      continue;
    }
    await write(AGENT, 'interview.message_added', { role: 'assistant', toolCalls: calls.length, garbled }, (db) =>
      // Text that came with calls is held back until the calls have worked.
      store.addMessage(db, { ...base, role: 'assistant', content: calls.length > 0 ? null : content, toolCalls: calls, reasoning: calls.length > 0 ? (res.message.reasoning?.slice(0, llm.MAX_REASONING) ?? null) : null, visible: true, asks: remaining.missingFacts[0]?.key }),
    );
    if (calls.length === 0) return { finished: await finishIfComplete(ports, store, caseAccess.id) };

    let anyError = false;
    let nothingNew = true;
    let anyRepeat = false;
    /** Facts this response recorded or left to the CPA: its reply asks for something after them. */
    const settled = new Set<string>();
    for (const call of calls) {
      let outcome: ToolOutcome;
      try {
        outcome = await executeTool(ctx, call, deferrable);
      } catch {
        outcome = { result: 'Error: the tool failed. Try once more, or flag the item for the CPA.' };
      }
      anyError ||= outcome.result.startsWith('Error');
      nothingNew &&= outcome.repeat === true;
      anyRepeat ||= outcome.repeat === true;
      const args = parseArgs(call.function.arguments);
      if (!outcome.result.startsWith('Error')) settled.add(str(args?.['key'] ?? args?.['fact_key']));
      await write(AGENT, 'interview.message_added', { role: 'tool', tool: call.function.name }, (db) =>
        store.addMessage(db, { ...base, role: 'tool', content: outcome.result, toolCallId: call.id, visible: false }),
      );
    }
    // The model recorded its facts and wrote its reply in one response, and every call worked: no
    // second call is needed. It gets another step on an error; when it repeated an old value and a
    // correction may be missing, unless it was already told to only reply; and when its reply is
    // out of date, because the facts completed the checklist or brought up items it had not been
    // told about.
    const now = await loadChecklist(ports, store, caseAccess.id);
    const newFacts = now.remaining.missingFacts.some((m) => !remaining.missingFacts.some((o) => o.key === m.key));
    const newDetails = now.remaining.missingIdentifiers.some((m) => !remaining.missingIdentifiers.some((o) => o.kind === m.kind && o.subject === m.subject));
    const outdated = (now.complete && !wasComplete) || newFacts || newDetails || (now.waiting > 0 && waiting === 0);
    const latest = rows.findLast((row) => row.role === 'user');
    const correctionMissing = nothingNew || (anyRepeat && CORRECTING.test(latest?.content ?? ''));
    if (content !== null && !anyError && !outdated && (!correctionMissing || replyOnly)) {
      await write(AGENT, 'interview.message_added', { role: 'assistant', toolCalls: 0 }, (db) => store.addMessage(db, { ...base, role: 'assistant', content, visible: true, asks: remaining.missingFacts.find((m) => !settled.has(m.key))?.key }));
      return { finished: await finishIfComplete(ports, store, caseAccess.id) };
    }
    // Next comes the reply, unless a call failed or more facts are waiting: then the model gets its
    // tools. When the answer brought up new facts, the client may have stated them already, so the
    // model writes facts and reply once more with the new list.
    if (correctionMissing) repeats++;
    replyOnly = correctionMissing && repeats > 1;
    replyStep = !anyError && !more && (!correctionMissing || replyOnly);
    written = replyStep && newFacts;
    if (written) replyStep = false;
  }
  // Out of steps. If this turn completed the checklist, close the interview instead of asking the
  // client to repeat an answer that was already recorded.
  const { complete } = await loadChecklist(ports, store, caseAccess.id);
  const text = complete ? CLOSING : 'Sorry, I lost my place for a moment. Could you say that again?';
  await write(AGENT, 'interview.message_added', { role: 'assistant', toolCalls: 0 }, (db) =>
    store.addMessage(db, { ...base, role: 'assistant', content: text, visible: true }),
  );
  return { finished: await finishIfComplete(ports, store, caseAccess.id) };
}
