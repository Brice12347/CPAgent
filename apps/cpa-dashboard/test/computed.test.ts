import { tax } from '@cpagent/contracts';
import { describe, expect, it } from 'vitest';
import { answerGroups, loaded } from '../lib/answers.ts';
import { answerOf, effectOf, hasAmount, othersText, outcome, partsOf, publishedIn } from '../lib/computed.ts';
import { demoCase, demoOverview } from '../lib/demo-data.ts';
import type { Computed } from '../lib/types.ts';

function dana() {
  const { cases } = demoOverview();
  const file = cases.ok ? demoCase(cases.data.find((c) => c.status === 'submitted')!.id) : null;
  if (!file?.ok || !file.data.computed.ok || !file.data.computed.data) throw new Error('no demo return');
  return { file: structuredClone(file.data), r: structuredClone(file.data.computed.data) };
}
/** The demo return with amounts put on some lines. */
const having = (amounts: Record<string, number>, status: Computed['status'] = 'to_confirm'): Computed => {
  const { r } = dana();
  return { ...r, status, lines: r.lines.map((l) => (l.line in amounts ? { ...l, value: amounts[l.line]! } : l)) };
};

describe('the computed return', () => {
  it('is what the tax engine sends', () => {
    expect(tax.CaseReturn.safeParse(dana().r).success).toBe(true);
  });

  it('never states a result without what it rests on, or while it is incomplete', () => {
    const n = dana().r.toConfirm.filter((c) => c.assumed !== null).length;
    expect(outcome(having({ 34: 1266, 37: 0 }))).toBe(`Refund of $1,266, if ${n} assumptions hold.`);
    expect(outcome(having({ 34: 0, 37: 511 }))).toBe(`Amount owed of $511, if ${n} assumptions hold.`);
    expect(outcome(having({ 34: 0, 37: 0 }))).toMatch(/^No refund and nothing owed, if/);
    const cannot = 'The refund or the amount owed cannot be worked out yet.';
    expect(outcome(dana().r)).toBe(cannot);
    expect(outcome(having({ 34: 1266, 37: 0 }, 'incomplete'))).toBe(cannot);
    // One of the two missing is never taken for zero.
    expect(outcome(having({ 34: 0 }))).toBe(cannot);
  });

  it('puts every line once under the headings of the form, in its order', () => {
    const { r } = dana();
    const parts = partsOf(r.lines);
    expect(parts.map((p) => p.name)).toEqual(['Income', 'Tax and credits', 'Payments and refundable credits', 'Refund', 'Amount you owe']);
    expect(parts.flatMap((p) => p.lines)).toEqual(r.lines);
    const b = { ...r.lines[0]!, id: 'schedule_b.4', form: 'schedule_b' as const, line: '4' };
    expect(partsOf([...r.lines, b]).at(-1)).toEqual({ name: 'Schedule B', lines: [b] });
  });

  it('keeps the right heading when the first line of a part is hidden', () => {
    const { r } = dana();
    const of = (line: string) => partsOf(r.lines, (l) => l.line === line).map((p) => p.name);
    expect(of('12e')).toEqual(['Tax and credits']);
    expect(of('25d')).toEqual(['Payments and refundable credits']);
  });

  it('says how many lines are not shown, and tells empty from zero', () => {
    const { r } = dana();
    const empty = r.lines.filter((l) => l.value === null).length;
    const zero = r.lines.filter((l) => l.value === 0).length;
    expect(othersText(r.lines)).toBe(`${empty} lines are empty and ${zero} lines are $0.`);
    expect(r.lines.filter(hasAmount)).toHaveLength(r.lines.length - empty - zero);
  });

  it('names the line that stays empty, and does not call a list of payers empty', () => {
    const { r } = dana();
    const list = { ...r.lines[0]!, id: 'schedule_b.1', form: 'schedule_b' as const, line: '1', value: null, payers: [{ payer: null, amount: 2000, facts: [] }] };
    const with1 = { ...r, lines: [...r.lines, list] };
    const need = { id: 'x', text: 'x', facts: [] };
    expect(effectOf({ ...need, lines: ['1040.2a'] }, with1)).toBe('Line 2a stays empty because of this.');
    expect(effectOf({ ...need, lines: ['schedule_b.1'] }, with1)).toBe('The list on Schedule B line 1 is incomplete because of this.');
    expect(effectOf({ ...need, lines: ['1040.2a', '1040.9'] }, with1)).toBe('2 lines stay empty because of this.');
    expect(effectOf({ ...need, lines: ['schedule_b.1'] }, { ...with1, lines: [{ ...list, payers: [] }] })).toBe('Schedule B line 1 stays empty because of this.');
  });

  it('shows in demo mode what an accepted form in conflict does to the numbers', () => {
    const { r } = dana();
    expect(r.needs.map((n) => n.id)).toContain('conflict:income.w2[0].wages');
    expect(r.lines.find((l) => l.id === '1040.1a')!.value).toBeNull();
  });

  it('names the answers and the documents behind a line', () => {
    const { file, r } = dana();
    if (!file.facts.ok || !file.interview.ok || !file.documents.ok) throw new Error('demo');
    const groups = answerGroups(file.interview.data.collected!, file.facts.data, file.interview.data.messages, loaded(file.documents.data));
    expect(answerOf('income.w2[0].wages', groups)).toMatchObject({ value: '$58,240.00' });
    expect(answerOf('income.w2[0].wages', groups).label).toContain('Harbor & Pine Outfitters');
    expect(answerOf('income.w2[3].wages', groups).value).toBeNull();
    expect(answerOf('income.w2[0].wages', null)).toMatchObject({ label: expect.stringContaining('(item 1)'), value: null });
    for (const l of r.lines) expect(publishedIn(l, r)).toHaveLength(l.citations.length);
  });
});
