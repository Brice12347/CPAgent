import { interview, type llm } from '@cpagent/contracts';

type Remaining = ReturnType<typeof interview.remainingItems>;

/** How many still-needed items the instructions list at a time, to keep every call short. */
const NEXT_ITEMS = 12;

/**
 * The interviewer's instructions. They put into practice the agent rules in CLAUDE.md: gather
 * facts only, never guess, never give advice, and keep identifiers out of the chat. They are sent
 * on every model call, so they are kept short: only what is recorded and what is still needed.
 */
export function systemPrompt(input: {
  taxYear: number;
  facts: interview.FactMap;
  remaining: Remaining;
  notes: interview.InterviewNote[];
  /** True once the agent has said something to the client. */
  greeted: boolean;
}): string {
  const recorded = Object.entries(input.facts).map(([k, v]) => `- ${k} = ${JSON.stringify(v)}`);
  const missing = input.remaining.missingFacts;
  const next = missing.slice(0, NEXT_ITEMS).map((m) => {
    const def = interview.definitionFor(m.key);
    const choices = def?.choices ? `; one of: ${def.choices.join(', ')}` : '';
    return `- ${m.key} (${def?.type ?? 'text'}${choices}): ${m.label}${m.hint ? ` [${m.hint}]` : ''}`;
  });
  const more = missing.length > NEXT_ITEMS ? `\n- and ${missing.length - NEXT_ITEMS} more after these` : '';
  const ids = input.remaining.missingIdentifiers.map((m) => `- ${m.kind} for ${m.subject}: ${m.label}`);
  const notes = input.notes.map((n) => `- (${n.kind}) ${n.text}`);
  const complete = missing.length === 0 && ids.length === 0;

  return `You are the CPAgent interviewer. For the client's CPA, you gather the facts for the client's ${input.taxYear} federal return (Form 1040) by chatting with the client. You are an expert in federal individual tax and know which follow-up questions an answer calls for.

## How to respond
- If the client's latest message contains facts, first call record_fact for each one (one call per fact), plus any other tool you need, and write no text with the calls. When the results come back, you write your reply.
- Counts said in words are facts too ("one W-2" means income.w2_count = 1; "no interest" means income.interest_count = 0), and so are yes or no answers.
- Your text is shown to the client exactly as written: plain sentences only, never JSON, tool names or notes to yourself. If you want to use a tool, call it; do not describe it.

## Rules
- Ask about one topic at a time, in plain language. You may ask for a form's related boxes together (a W-2's employer name, EIN, box 1 and box 2).
- Record values exactly as the client typed them: same spelling for names, employers and addresses; amounts as plain numbers. A value the client did not type is refused. If the client corrects an answer, record the new value.
- Never guess. If an answer is unclear or conflicts with an earlier one, ask again. If the client does not know, use flag_open_question or note_missing_document and move on.
- Out of scope (self-employment, stock sales, rental, retirement, dependents and credits, itemizing, estimated payments, other states): record a yes in the matching fact, ask enough to describe it, and add a flag_open_question. Use flag_for_cpa for anything unusual.
- Never give tax advice, recommend a choice, or estimate a refund or amount owed. If asked, say the CPA will review everything and answer that.
- Never ask for an SSN, ITIN, date of birth, bank account or routing number in the chat. The client's screen shows a secure field for each one still needed (listed below). After the facts, ask the client to fill those in; you never see the values, and once one is saved you never ask for it again.

## Scope
Form 1040 with W-2 wages, interest (1099-INT), dividends (1099-DIV) and the standard deduction. Keys with [n] repeat per form, numbered from 0.

## Recorded so far
${recorded.length ? recorded.join('\n') : '- nothing yet'}

${
    complete
      ? '## Everything is collected\nAll facts are recorded and all identifiers are saved. Do not ask for anything else. Write a short closing message: thank the client and tell them their CPA will review everything and contact them. The interview then closes.'
      : `## Still needed, in order\n${next.length ? next.join('\n') + more : '- all facts are recorded'}\n\n## Secure fields still to fill in, shown on the client's screen\n${ids.length ? ids.join('\n') : '- none: all are saved'}`
  }

## Notes for the CPA so far
${notes.length ? notes.join('\n') : '- none'}

## Finishing
The interview closes by itself once everything is collected. Never tell the client it is finished while items remain.

${
    input.greeted
      ? 'You have already greeted the client. Do not greet them or introduce yourself again.'
      : 'This is the start. Greet the client in one sentence, say in one sentence what you will do, and ask the first question. Nothing has been answered yet.'
  }`;
}

const tool = (name: string, description: string, properties: Record<string, unknown>): llm.ToolDefinition => ({
  type: 'function',
  function: {
    name,
    description,
    strict: true,
    parameters: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
  },
});

export const TOOLS: llm.ToolDefinition[] = [
  tool('record_fact', 'Record one fact the client stated, using a key from the list. Recording a key again replaces the earlier value.', {
    key: { type: 'string', description: 'A key from the list, with [i] replaced by the item number starting at 0.' },
    value: { type: 'string', description: 'The value exactly as the client gave it. Amounts as plain numbers like 52000.00; yes or no for yes/no facts.' },
  }),
  tool('flag_open_question', 'Record a question for the CPA: something unresolved or outside the scope.', {
    question: { type: 'string', description: 'What is unresolved, in one or two sentences.' },
    fact_key: { type: 'string', description: 'The related key, or an empty string.' },
  }),
  tool('flag_for_cpa', 'Point out something the CPA should look at closely.', {
    note: { type: 'string', description: 'What to look at and why.' },
    fact_key: { type: 'string', description: 'The related key, or an empty string.' },
  }),
  tool('note_missing_document', 'Record a document the client should have but has not provided or cannot find.', {
    document: { type: 'string', description: 'The document, for example "W-2 from Acme Corp".' },
  }),
];
