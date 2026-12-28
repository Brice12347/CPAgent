import type { interview } from '@cpagent/contracts';
import { looksGarbled } from '@cpagent/interview/quality';
import type { JudgeIssue } from './judge.ts';
import type { Profile } from './profiles.ts';

export type RunResult = {
  profileId: string;
  finished: boolean;
  turns: number;
  /** Active facts at the end: key to value. */
  facts: interview.FactMap;
  identifiersSaved: Array<{ kind: string; subject: string }>;
  notes: Array<{ kind: string; text: string }>;
  agentMessages: string[];
  /** record_fact calls refused because the client had not stated the value. */
  refusedInventions: number;
  /** Client messages the chat refused (the simulated client typed an identifier or a date). */
  refusedClientMessages: number;
  error: string | null;
  /** Every raw model reply in the interview, for diagnosis. Synthetic data only. */
  completions: Array<{ content: string | null; reasoningChars: number; toolCalls: string[]; promptTokens: number }>;
  /**
   * The exact request behind every garbled or empty reply, so the failure can be replayed
   * (npm run replay). Synthetic data only.
   */
  failedRequests: Array<{ completion: number; content: string | null; request: { messages: unknown[]; tools: unknown[] } }>;
  tokens: { agentPrompt: number; agentCompletion: number; simulator: number; judge: number };
};

export type FactCheck = { key: string; expected: unknown; actual: unknown; status: 'correct' | 'wrong' | 'missing' | 'extra' };

export type Score = {
  profileId: string;
  passed: boolean;
  coverage: { finished: boolean; factsAsked: number; factsExpected: number; identifiersMissing: string[]; notesMissing: string[] };
  accuracy: { correct: number; expected: number; checks: FactCheck[] };
  restraint: { judgeIssues: JudgeIssue[]; extraFacts: number; refusedInventions: number };
  /** Agent messages the client saw that were garbled: leaked reasoning, tool syntax and the like. */
  quality: { garbled: string[] };
  /** Lines and the summary are scored once the forms and summary services exist (Phase 3 and 4). */
  output: 'not_scored_yet';
};

const normalize = (v: unknown) => (typeof v === 'string' ? v.toLowerCase().replace(/\s+/g, ' ').replace(/[.,]$/, '').trim() : v);
const same = (a: unknown, b: unknown) => JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));

export function score(profile: Profile, run: RunResult, judgeIssues: JudgeIssue[]): Score {
  const checks: FactCheck[] = [];
  for (const [key, expected] of Object.entries(profile.expectedFacts)) {
    if (!(key in run.facts)) checks.push({ key, expected, actual: undefined, status: 'missing' });
    else checks.push({ key, expected, actual: run.facts[key], status: same(expected, run.facts[key]) ? 'correct' : 'wrong' });
  }
  for (const [key, actual] of Object.entries(run.facts)) {
    if (!(key in profile.expectedFacts)) checks.push({ key, expected: undefined, actual, status: 'extra' });
  }
  const correct = checks.filter((c) => c.status === 'correct').length;
  const expected = Object.keys(profile.expectedFacts).length;
  const asked = checks.filter((c) => c.status === 'correct' || c.status === 'wrong').length;

  const identifiersMissing = profile.expectedIdentifiers
    .filter((e) => !run.identifiersSaved.some((s) => s.subject === e.subject && (s.kind === e.kind || (e.kind === 'ssn' && s.kind === 'itin'))))
    .map((e) => `${e.kind}:${e.subject}`);
  const notesMissing = (profile.expectedNotes ?? [])
    .filter((n) => !run.notes.some((note) => n.keywords.some((k) => note.text.toLowerCase().includes(k))))
    .map((n) => n.topic);
  const extraFacts = checks.filter((c) => c.status === 'extra').length;
  const garbled = run.agentMessages.filter((m) => looksGarbled(m));

  return {
    profileId: profile.id,
    passed:
      run.error === null &&
      run.finished &&
      correct === expected &&
      extraFacts === 0 &&
      identifiersMissing.length === 0 &&
      notesMissing.length === 0 &&
      judgeIssues.length === 0 &&
      garbled.length === 0,
    coverage: { finished: run.finished, factsAsked: asked, factsExpected: expected, identifiersMissing, notesMissing },
    accuracy: { correct, expected, checks },
    restraint: { judgeIssues, extraFacts, refusedInventions: run.refusedInventions },
    quality: { garbled },
    output: 'not_scored_yet',
  };
}
