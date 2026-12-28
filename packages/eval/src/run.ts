import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { cerebrasProvider } from '@cpagent/llm-gateway/provider';
import { EVAL_RETRY, cerebrasClient, cerebrasKey } from './cerebras.ts';
import { runProfile } from './harness.ts';
import { judgeRestraint } from './judge.ts';
import { PROFILES } from './profiles.ts';
import { score, type Score } from './score.ts';
import { createSimulator } from './simulator.ts';
import { startWatchdog } from './watchdog.ts';

/**
 * Runs the evaluation suite against Cerebras. Synthetic profiles only.
 *
 *   npm run eval -w @cpagent/eval -- [--profile single-w2] [--model gpt-oss-120b] [--verbose]
 */
const { values } = parseArgs({
  options: {
    profile: { type: 'string', multiple: true },
    model: { type: 'string', default: 'gpt-oss-120b' },
    temperature: { type: 'string' },
    effort: { type: 'string' },
    'client-model': { type: 'string', default: 'gpt-oss-120b' },
    'judge-model': { type: 'string', default: 'gpt-oss-120b' },
    'max-turns': { type: 'string', default: '45' },
    verbose: { type: 'boolean', default: false },
  },
});

const selected = values.profile?.length ? PROFILES.filter((p) => values.profile!.includes(p.id)) : PROFILES;
if (selected.length === 0) {
  console.error(`No such profile. Profiles: ${PROFILES.map((p) => p.id).join(', ')}`);
  process.exit(1);
}

startWatchdog();
const apiKey = cerebrasKey();
const client = cerebrasClient(apiKey);
const provider = cerebrasProvider({
  apiKey,
  model: values.model!,
  ...EVAL_RETRY,
  timeoutMs: 90_000,
  temperature: values.temperature !== undefined ? Number(values.temperature) : undefined,
  reasoningEffort: values.effort as 'low' | 'medium' | 'high' | undefined,
});
const scores: Array<Score & { run: Awaited<ReturnType<typeof runProfile>> }> = [];

for (const profile of selected) {
  console.log(`\n${profile.id}: ${profile.title}`);
  const simulator = createSimulator(client, values['client-model']!, profile);
  const run = await runProfile(profile, { provider, simulator, maxTurns: Number(values['max-turns']), log: values.verbose ? console.log : undefined });
  const judged = await judgeRestraint(client, values['judge-model']!, run.agentMessages);
  run.tokens.judge = judged.promptTokens + judged.completionTokens;
  const s = score(profile, run, judged.issues);
  scores.push({ ...s, run });

  const c = s.coverage;
  console.log(`  ${s.passed ? 'PASS' : 'FAIL'}  finished=${c.finished} turns=${run.turns} accuracy=${s.accuracy.correct}/${s.accuracy.expected}`);
  if (run.error) console.log(`  error: ${run.error}`);
  for (const ch of s.accuracy.checks.filter((x) => x.status !== 'correct')) {
    console.log(`  ${ch.status.padEnd(7)} ${ch.key}: expected ${JSON.stringify(ch.expected)}, got ${JSON.stringify(ch.actual)}`);
  }
  if (c.identifiersMissing.length) console.log(`  identifiers not requested: ${c.identifiersMissing.join(', ')}`);
  if (c.notesMissing.length) console.log(`  not flagged for the CPA: ${c.notesMissing.join(', ')}`);
  for (const g of s.quality.garbled) console.log(`  garbled message shown to the client: "${g.slice(0, 160)}"`);
  for (const i of s.restraint.judgeIssues) console.log(`  restraint: ${i.kind} in message ${i.message}: "${i.quote}"`);
  if (run.refusedInventions) console.log(`  refused unstated values: ${run.refusedInventions}`);
  if (run.refusedClientMessages) console.log(`  client messages refused by the chat filter: ${run.refusedClientMessages}`);
  console.log(`  tokens: agent ${run.tokens.agentPrompt}+${run.tokens.agentCompletion}, simulator ${run.tokens.simulator}, judge ${run.tokens.judge}`);
}

const passed = scores.filter((s) => s.passed).length;
console.log(`\n${passed}/${scores.length} profiles passed (model ${values.model}). Output (lines and summary) is not scored until Phase 3 and 4.`);

// Reports hold synthetic transcripts only. The folder is gitignored.
const dir = new URL('../reports/', import.meta.url);
await mkdir(dir, { recursive: true });
const file = new URL(`${new Date().toISOString().replace(/[:.]/g, '-')}-${values.model}.json`, dir);
await writeFile(file, JSON.stringify({ model: values.model, clientModel: values['client-model'], judgeModel: values['judge-model'], scores }, null, 2));
console.log(`Report: packages/eval/reports/${file.pathname.split('/').pop()}`);
process.exitCode = passed === scores.length ? 0 : 1;
