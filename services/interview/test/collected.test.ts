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

  it('capitalizes names and places typed in lower case, and leaves any other spelling alone', () => {
    const shown = (key: string, value: string) => collectedItems({ [key]: value }, new Set())[0]!.value;
    for (const [key, typed, expected] of [
      ['taxpayer.first_name', 'casey', 'Casey'],
      ['taxpayer.first_name', 'mary-jane', 'Mary-Jane'],
      ['taxpayer.last_name', "o'brien", "O'Brien"],
      ['taxpayer.last_name', 'McDonald', 'McDonald'],
      ['taxpayer.last_name', '\u00e9milien', '\u00c9milien'],
      ['address.city', 'los angeles', 'Los Angeles'],
      ['address.street', '123 5th ave apt 4b', '123 5th Ave Apt 4b'],
      ['taxpayer.occupation', 'civil engineer at google', 'Civil engineer at google'],
      ['taxpayer.occupation', 'iOS developer', 'iOS developer'],
      ['income.w2[0].employer_name', "casey's diner", "Casey's Diner"],
      ['income.w2[0].employer_name', 'eBay', 'eBay'],
    ] as const) expect(shown(key, typed), typed).toBe(expected);
    expect(collectedItems({ 'income.w2[0].employer_name': 'acme tools' }, new Set())[0]!.group).toBe('W-2 from Acme Tools');
  });

  it('keeps two forms from the same employer apart', () => {
    const w2 = (i: number, wages: number) => ({ [`income.w2[${i}].employer_name`]: 'Acme', [`income.w2[${i}].wages`]: wages });
    const groups = (facts: Record<string, unknown>) => [...new Set(collectedItems(facts, new Set()).map((r) => r.group))].filter((g) => g.startsWith('W-2'));
    expect(groups({ 'income.w2_count': 2, ...w2(0, 100), ...w2(1, 200) })).toEqual(['W-2 from Acme (1)', 'W-2 from Acme (2)']);
    expect(groups({ 'income.w2_count': 1, ...w2(0, 100) })).toEqual(['W-2 from Acme']);
    // Also when only the capitals differ: both are shown as Acme Tools.
    const spelled = { 'income.w2_count': 2, 'income.w2[0].employer_name': 'acme tools', 'income.w2[1].employer_name': 'Acme Tools' };
    expect(groups(spelled)).toEqual(['W-2 from Acme Tools (1)', 'W-2 from Acme Tools (2)']);
  });
});
