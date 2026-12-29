import { describe, expect, it } from 'vitest';
import { collectedItems } from '../src/collected.ts';

describe('collectedItems', () => {
  it('keeps two forms from the same employer apart', () => {
    const w2 = (i: number, wages: number) => ({ [`income.w2[${i}].employer_name`]: 'Acme', [`income.w2[${i}].wages`]: wages });
    const groups = (facts: Record<string, unknown>) => [...new Set(collectedItems(facts, new Set()).map((r) => r.group))].filter((g) => g.startsWith('W-2'));
    expect(groups({ 'income.w2_count': 2, ...w2(0, 100), ...w2(1, 200) })).toEqual(['W-2 from Acme (1)', 'W-2 from Acme (2)']);
    expect(groups({ 'income.w2_count': 1, ...w2(0, 100) })).toEqual(['W-2 from Acme']);
  });
});
