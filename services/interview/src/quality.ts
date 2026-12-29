/**
 * Signs that a model reply is not fit to show the client: hidden characters, runs of ellipses,
 * tool-call syntax, or the model's own reasoning leaking into the reply.
 */
const TOOL_NAMES = /\b(record_fact|flag_open_question|flag_for_cpa|note_missing_document|request_secure_identifier|finish_interview)\b/;
const SIGNS: RegExp[] = [
  /[\u200b-\u200f\u2060\ufeff]/,
  /(?:…|\.\.\.)\s*(?:…|\.\.\.)\s*(?:…|\.\.\.)/,
  /\{\s*"[^"]*"\s*:/,
  /\b(?:the user|user (?:asked|said|says|indicated|wants))\b/i,
  /\bwe (?:need|should|must) (?:to )?(?:now )?(?:call|invoke|record|request|maintain)\b/i,
  /\b(?:call|invoke) (?:the )?(?:function|tool)\b/i,
  // Sentences glued together with no space, a sign of several replies run together.
  /[a-z0-9)][.?!][A-Z][a-z]/,
];

/**
 * True if the text contains a tool call written out as text: a JSON object, such as
 * {"key":"address.city",...} or {"address.city":"Dayton"}, or a tool name. The model does this when it still has something to record but no
 * tools are on offer.
 */
export function triesToCallTools(text: string): boolean {
  return TOOL_NAMES.test(text) || /\{\s*"[^"]*"\s*:/.test(text);
}

type WrittenCall = { name: string; args: Record<string, string> };

const asObject = (v: unknown): Record<string, unknown> | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Reads one JSON object as a tool call, by its tool name or by the arguments only that tool has. */
function asCall(o: Record<string, unknown>): WrittenCall | null {
  const args = asObject(o['arguments']) ?? asObject(o['parameters']) ?? o;
  const named = o['tool'] ?? o['name'];
  const name =
    typeof named === 'string' ? named : 'key' in args && 'value' in args ? 'record_fact' : 'question' in args && 'fact_key' in args ? 'flag_open_question' : 'note' in args ? 'flag_for_cpa' : 'document' in args ? 'note_missing_document' : null;
  if (!name || !TOOL_NAMES.test(name)) return null;
  return { name, args: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, String(v ?? '')])) };
}

/** What the model puts around calls it writes as text: brackets, code fences, tags and tool names. */
const WRAPPING = /^(?:[\s,;()[\]}]|\\n?(?![a-z])|```(?:json)?|<\/?tool_call>|(?:record_fact|flag_open_question|flag_for_cpa|note_missing_document)(?=\s*\())+/;

/** The most calls one message may hold (the limit in the model gateway's contract). */
const MAX_CALLS = 20;

/**
 * Tool calls the model wrote as JSON at the start of its text, for example
 * {"key":"address.city","value":"Dayton"}What is your ZIP code?
 * and the text after them, which is usually its reply. They get the same checks as real calls.
 *
 * Only calls before any other text count. After a question the model sometimes makes up the client's
 * answer and writes that as a call, and the checks cannot tell for yes or no facts and choices.
 *
 * `more` is set when something at the start could not be read or did not fit: the model still has
 * facts to record, so the text after it is not taken as the reply.
 */
export function writtenCalls(text: string): { calls: WrittenCall[]; reply: string | null; more?: true } {
  const calls: WrittenCall[] = [];
  let rest = text.replace(WRAPPING, '');
  while (rest.startsWith('{')) {
    let parsed: Record<string, unknown> | null = null;
    let to = rest.indexOf('}');
    // An object may hold another one, so try each closing brace in turn.
    for (let tries = 0; to !== -1 && !parsed && tries < 3; tries++) {
      try {
        parsed = asObject(JSON.parse(rest.slice(0, to + 1)));
      } catch {
        to = rest.indexOf('}', to + 1);
      }
    }
    const call = parsed && asCall(parsed);
    if (!call) break;
    if (!calls.some((c) => JSON.stringify(c) === JSON.stringify(call))) {
      if (calls.length === MAX_CALLS) break;
      calls.push(call);
    }
    rest = rest.slice(to + 1).replace(WRAPPING, '');
  }
  rest = rest.trim();
  // "Already recorded: address.city." is the model imitating a tool result, not a reply.
  const usable = calls.length > 0 && /[a-z]{2}/i.test(rest) && !/\brecorded\b/i.test(rest) && !looksGarbled(rest);
  return { calls, reply: usable ? rest : null, ...(calls.length > 0 && rest.startsWith('{') ? { more: true as const } : {}) };
}

export function looksGarbled(text: string, opts: { allowToolNames?: boolean } = {}): boolean {
  if (!opts.allowToolNames && TOOL_NAMES.test(text)) return true;
  return SIGNS.some((p) => p.test(text));
}

/**
 * True if a model response is of no use as it stands: empty, or garbled. Facts written as JSON
 * before a clean reply are how the first step is asked to answer, so they are fine.
 */
export function failedResponse(content: string | null, toolCalls: number): boolean {
  const text = content?.trim();
  if (!text) return toolCalls === 0;
  const { calls, reply } = writtenCalls(text);
  return calls.length > 0 ? reply === null : looksGarbled(text);
}
