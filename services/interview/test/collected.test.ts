import { describe, expect, it } from 'vitest';
import { interview } from '@cpagent/contracts';
import { collectedItems } from '../src/collected.ts';

describe('collectedItems', () => {
  it('shows what a document brought before the client has said how many there are', () => {
    const doc = { 'income.w2[0].employer_name': 'Acme', 'income.w2[0].wages': 40000 };
    expect(collectedItems(doc, new Set()).map((r) => [r.group, r.value])).toEqual([['W-2 from Acme', 'Acme'], ['W-2 from Acme', '$40,000.00']]);
    // One form more than the client said: shown, and not asked about further. The CPA has a flag for it.
    const more = { 'income.w2_count': 1, 'income.w2[1].employer_name': 'Beta', 'income.w2[1].wages': 5 };
    expect(collectedItems(more, new Set()).map((r) => r.group)).toEqual(['Wages', 'W-2 from Beta', 'W-2 from Beta']);
    expect(interview.remainingItems(more, []).missingFacts.map((m) => m.key).filter((k) => k.startsWith('income.w2['))).toEqual(['income.w2[0].employer_name', 'income.w2[0].employer_ein', 'income.w2[0].wages', 'income.w2[0].federal_withholding']);
    // The number of forms is asked first, then a box left out of the form.
    const missing = (facts: Record<string, unknown>) => interview.remainingItems(facts, []).missingFacts.map((m) => m.key).filter((k) => k.startsWith('income.w2'));
    expect(missing(doc)).toEqual(['income.w2_count']);
    expect(missing({ ...doc, 'income.w2_count': 1 })).toEqual(['income.w2[0].employer_ein', 'income.w2[0].federal_withholding']);
  });

  it('keeps two forms from the same employer apart', () => {
    const w2 = (i: number, wages: number) => ({ [`income.w2[${i}].employer_name`]: 'Acme', [`income.w2[${i}].wages`]: wages });
    const groups = (facts: Record<string, unknown>) => [...new Set(collectedItems(facts, new Set()).map((r) => r.group))].filter((g) => g.startsWith('W-2'));
    expect(groups({ 'income.w2_count': 2, ...w2(0, 100), ...w2(1, 200) })).toEqual(['W-2 from Acme (1)', 'W-2 from Acme (2)']);
    expect(groups({ 'income.w2_count': 1, ...w2(0, 100) })).toEqual(['W-2 from Acme']);
  });
});
