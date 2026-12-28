/**
 * Signs that a model reply is not fit to show the client: hidden characters, runs of ellipses,
 * tool-call syntax, or the model's own reasoning leaking into the reply.
 */
const TOOL_NAMES = /\b(record_fact|flag_open_question|flag_for_cpa|note_missing_document|request_secure_identifier|finish_interview)\b/;
const SIGNS: RegExp[] = [
  /[\u200b-\u200f\u2060\ufeff]/,
  /(?:…|\.\.\.)\s*(?:…|\.\.\.)\s*(?:…|\.\.\.)/,
  /\{\s*"[a-z_]+"\s*:/,
  /\b(?:the user|user (?:asked|said|says|indicated|wants))\b/i,
  /\bwe (?:need|should|must) (?:to )?(?:now )?(?:call|invoke|record|request|maintain)\b/i,
  /\b(?:call|invoke) (?:the )?(?:function|tool)\b/i,
  // Sentences glued together with no space, a sign of several replies run together.
  /[a-z0-9)][.?!][A-Z][a-z]/,
];

/**
 * True if the text contains a tool call written out as text: a JSON object with a key, tool or
 * kind field, or a tool name. The model does this when it still has something to record but no
 * tools are on offer.
 */
export function triesToCallTools(text: string): boolean {
  return TOOL_NAMES.test(text) || /\{\s*"(?:key|tool|kind|name|arguments)"\s*:/.test(text);
}

export function looksGarbled(text: string, opts: { allowToolNames?: boolean } = {}): boolean {
  if (!opts.allowToolNames && TOOL_NAMES.test(text)) return true;
  return SIGNS.some((p) => p.test(text));
}
