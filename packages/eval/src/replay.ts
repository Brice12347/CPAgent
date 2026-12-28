import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import type { llm } from '@cpagent/contracts';
import { looksGarbled } from '@cpagent/interview/quality';
import { TOOLS } from '@cpagent/interview/prompt';
import { cerebrasProvider } from '@cpagent/llm-gateway/provider';
import { EVAL_RETRY, cerebrasKey } from './cerebras.ts';

/**
 * Replays a failed model request saved in an evaluation report, several times, and counts how
 * often the reply is garbled or empty. Use it to reproduce a model bug before changing prompts or
 * settings, and to measure a fix on the same request.
 *
 *   npm run replay -- --report packages/eval/reports/<file>.json [--failure 0] [--times 5] [--model ...] [--temperature 0.3] [--effort high]
 */
const { values } = parseArgs({
  options: {
    report: { type: 'string' },
    failure: { type: 'string', default: '0' },
    times: { type: 'string', default: '5' },
    model: { type: 'string', default: 'gpt-oss-120b' },
    temperature: { type: 'string' },
    effort: { type: 'string' },
    /** Send the request without tools, to test a reply step that may only write text. */
    'no-tools': { type: 'boolean', default: false },
    /** Offer the interview's tools, to test a step that was sent without them. */
    'with-tools': { type: 'boolean', default: false },
  },
});
if (!values.report) {
  console.error('--report is required');
  process.exit(1);
}

type Report = { scores: Array<{ profileId: string; run: { failedRequests: Array<{ completion: number; content: string | null; request: { messages: llm.LlmMessage[]; tools: llm.ToolDefinition[] } }> } }> };
const report = JSON.parse(await readFile(values.report, 'utf8')) as Report;
const failures = report.scores.flatMap((s) => (s.run.failedRequests ?? []).map((f) => ({ profile: s.profileId, ...f })));
console.log(`${failures.length} failed requests in the report.`);
const f = failures[Number(values.failure)];
if (!f) process.exit(failures.length ? 1 : 0);
console.log(`Replaying failure ${values.failure} (${f.profile}, completion ${f.completion}). Original reply: ${JSON.stringify(f.content)?.slice(0, 160)}`);

const provider = cerebrasProvider({
  apiKey: cerebrasKey(),
  model: values.model!,
  ...EVAL_RETRY,
  temperature: values.temperature !== undefined ? Number(values.temperature) : undefined,
  reasoningEffort: values.effort as 'low' | 'medium' | 'high' | undefined,
});
const times = Number(values.times);
let bad = 0;
for (let i = 0; i < times; i++) {
  // Stay under 5 requests a minute.
  if (i > 0) await new Promise((r) => setTimeout(r, 13_000));
  const c = await provider.complete({ messages: f.request.messages, tools: values['no-tools'] ? [] : values['with-tools'] ? TOOLS : f.request.tools });
  const failed = (!c.content?.trim() && c.toolCalls.length === 0) || (c.content !== null && looksGarbled(c.content));
  if (failed) bad++;
  console.log(`  ${i + 1}: ${failed ? 'FAILED' : 'ok    '} tools=[${c.toolCalls.map((t) => t.function.name).join(', ')}] ${JSON.stringify(c.content ?? '').slice(0, 140)}`);
}
console.log(`${bad}/${times} replies failed (model ${values.model}${values.temperature ? `, temperature ${values.temperature}` : ''}${values.effort ? `, effort ${values.effort}` : ''}${values['no-tools'] ? ', no tools' : ''}${values['with-tools'] ? ', with tools' : ''}).`);
