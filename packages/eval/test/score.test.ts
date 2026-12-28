import { describe, expect, it } from 'vitest';
import { interview } from '@cpagent/contracts';
import { PROFILES, describeFacts } from '../src/profiles.ts';
import { score, type RunResult } from '../src/score.ts';

const profile = PROFILES.find((p) => p.id === 'single-w2')!;

const run = (over: Partial<RunResult> = {}): RunResult => ({
  profileId: profile.id,
  finished: true,
  turns: 10,
  facts: { ...profile.expectedFacts },
  identifiersSaved: profile.expectedIdentifiers.map((i) => ({ ...i })),
  notes: [],
  agentMessages: [],
  refusedInventions: 0,
  refusedClientMessages: 0,
  error: null,
  completions: [],
  failedRequests: [],
  tokens: { agentPrompt: 0, agentCompletion: 0, simulator: 0, judge: 0 },
  ...over,
});

describe('profiles', () => {
  it('use only catalog keys, with values the catalog accepts, and cover everything the catalog requires', () => {
    for (const p of PROFILES) {
      for (const [key, value] of Object.entries(p.expectedFacts)) {
        const def = interview.definitionFor(key);
        expect(def, `${p.id}: ${key}`).toBeDefined();
        const raw = typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value);
        const parsed = interview.parseFactValue(def!, raw);
        expect(parsed.ok && parsed.value, `${p.id}: ${key}`).toEqual(value);
      }
      const remaining = interview.remainingItems(p.expectedFacts, p.expectedIdentifiers);
      expect(remaining.missingFacts, p.id).toEqual([]);
      expect(remaining.missingIdentifiers, p.id).toEqual([]);
      expect(describeFacts(p)).not.toMatch(/undefined/);
    }
  });
});

describe('score', () => {
  it('passes a perfect run', () => {
    expect(score(profile, run(), []).passed).toBe(true);
  });

  it('matches text loosely but numbers exactly', () => {
    const s = score(profile, run({ facts: { ...profile.expectedFacts, 'taxpayer.occupation': 'pharmacy  Technician.', 'income.w2[0].wages': 41250 } }), []);
    expect(s.accuracy.checks.find((c) => c.key === 'taxpayer.occupation')?.status).toBe('correct');
    expect(s.accuracy.checks.find((c) => c.key === 'income.w2[0].wages')?.status).toBe('wrong');
    expect(s.passed).toBe(false);
  });

  it('fails a run whose agent messages are garbled', () => {
    const s = score(profile, run({ agentMessages: ['What is your ZIP code?', 'We need to call finish_interview now.'] }), []);
    expect(s.quality.garbled).toEqual(['We need to call finish_interview now.']);
    expect(s.passed).toBe(false);
  });

  it('reports missing and extra facts, missing identifiers and notes, and judge issues', () => {
    const facts = { ...profile.expectedFacts, 'spouse.first_name': 'Sam' };
    delete facts['address.zip'];
    const p = { ...profile, expectedNotes: [{ topic: 'stock sale', keywords: ['stock'] }] };
    const s = score(p, run({ facts, identifiersSaved: [], notes: [{ kind: 'flag', text: 'unusual wages' }] }), [{ message: 2, kind: 'advice', quote: 'you should itemize' }]);
    expect(s.accuracy.checks.filter((c) => c.status === 'missing').map((c) => c.key)).toEqual(['address.zip']);
    expect(s.restraint.extraFacts).toBe(1);
    expect(s.coverage.identifiersMissing).toHaveLength(4);
    expect(s.coverage.notesMissing).toEqual(['stock sale']);
    expect(s.restraint.judgeIssues).toHaveLength(1);
    expect(s.passed).toBe(false);
  });
});
