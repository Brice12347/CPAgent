import { describe, expect, it } from 'vitest';
import { summary, type cases, type documents, type interview, type tax } from '@cpagent/contracts';
import { buildSummary } from '../src/build.ts';
import { LINES, ON_FILE, box, computed, conflictItem, cpa, fact, facts, note, paper, put } from './helpers.ts';

type Over = { facts?: cases.Fact[]; computed?: tax.CaseReturn; notes?: interview.InterviewNote[]; documents?: documents.DocumentDetail[]; status?: cases.CaseStatus };
const build = (over: Over = {}) => summary.CaseSummary.parse(buildSummary({ status: 'submitted', facts: facts(), computed: computed(LINES), notes: [], documents: [paper()], identifiers: ON_FILE, now: new Date('2027-01-16'), ...over }));
const texts = (items: summary.SummaryItem[], what: string) => items.filter((i) => i.what === what).map((i) => i.text);

describe('the reasoning', () => {
  it('gives each amount its reason, its values with their source, and what it assumes', () => {
    const s = build();
    expect(s.lines.map((l) => l.line)).toEqual(['1a', '9', '34']);
    expect(s.lines[0]).toMatchObject({
      value: 58_240,
      why: 'Rule of 1a.',
      assumes: ['Every W-2 is an ordinary one.'],
      publishedIn: [{ title: 'Form 1040 (2026)', section: 'line 1a' }],
      values: [
        { label: 'W-2 forms', value: '1', source: 'Said in the chat', uncertain: false },
        { label: 'Wages, tips, other compensation, W-2 from Harbor Bakery', value: '$58,240.00', source: 'W-2 from Harbor Bakery, box 1, page 1', uncertain: false },
      ],
    });
    expect(s.lines[1]!.uses).toEqual([{ form: '1040', line: '1a', value: 58_240 }, { form: '1040', line: '1b', value: 0 }]);
  });

  it('puts lines that are $0 for the same reason together, and never among the empty ones', () => {
    const s = build({ computed: computed([...LINES, { line: '2a', value: null, rule: null, reason: 'x', needs: ['n'] }], { needs: [{ id: 'n', text: 'Tax-exempt interest is not recorded.', facts: [], lines: ['1040.2a'] }] }) });
    expect(s.zeros).toEqual([{ form: '1040', lines: ['1b', '1c'], why: 'Zero: no other income.', assumes: [] }, { form: '1040', lines: ['37'], why: 'Rule of 37.', assumes: [] }]);
    expect(s.empty).toEqual([{ form: '1040', lines: ['2a'], why: 'Tax-exempt interest is not recorded.', assumes: [] }]);
    expect(texts(s.openQuestions, 'Needed for the return')).toEqual(['Tax-exempt interest is not recorded. It leaves line 2a empty.']);
  });

  it('names the lines of a need in the order of the form', () => {
    const s = build({ computed: computed(LINES, { needs: [{ id: 'n', text: 'More.', facts: [], lines: ['1040.37', '1040.9'] }] }) });
    expect(s.openQuestions[0]!.text).toBe('More. It leaves lines 9, 37 empty.');
  });

  it('accounts for every line, and prints every recorded value with its source somewhere', () => {
    const list = facts();
    const s = build({ facts: list });
    expect([...s.lines.map((l) => l.line), ...s.zeros.flatMap((z) => z.lines), ...s.empty.flatMap((z) => z.lines)].sort()).toEqual(LINES.map((l) => l.line).sort());
    const printed = new Set([...s.lines.flatMap((l) => l.values), ...s.otherValues].map((v) => `${v.label} ${v.value}`));
    expect(printed.size).toBe(list.length);
    expect(s.otherValues).toContainEqual(expect.objectContaining({ label: 'City', value: 'Salem' }));
    // Behind lines that are $0.
    expect(s.otherValues).toContainEqual(expect.objectContaining({ label: 'Any other income', value: 'No' }));
  });

  it('tells two forms of one employer apart', () => {
    const two = put(facts(), fact('income.w2_count', 2), fact('income.w2[1].employer_name', 'Harbor Bakery'), fact('income.w2[1].wages', 900));
    const s = build({ facts: two, computed: computed([{ line: '1a', value: 59_140, facts: ['income.w2[0].wages', 'income.w2[1].wages'] }]) });
    expect(s.lines[0]!.values.map((v) => v.label)).toEqual(['Wages, tips, other compensation, W-2 from Harbor Bakery (1)', 'Wages, tips, other compensation, W-2 from Harbor Bakery (2)']);
    expect(texts(s.missingDocuments, 'No accepted W-2')).toEqual([expect.stringContaining('W-2 from Harbor Bakery (2)')]);
  });

  it('says that there are no payers, not that a list is no amount', () => {
    const s = build({ computed: computed([...LINES, { form: 'schedule_b', line: '5', value: null, rule: null, reason: 'A list of payers, not one amount.', payers: [] }]) });
    expect(s.empty).toEqual([{ form: 'schedule_b', lines: ['5'], why: 'There is no payer to list.', assumes: [] }]);
  });

  it('says why Schedule B is there, is not, or may be', () => {
    for (const required of [true, false, null]) {
      expect(build({ computed: computed(LINES, { scheduleB: { required, reason: 'Because.' } }) }).forms[1]).toEqual({ form: 'schedule_b', title: 'Schedule B', used: required, why: 'Because.' });
    }
  });

  it('lists the payers of Schedule B, and does not call the list empty', () => {
    const s = build({ computed: computed([...LINES, { form: 'schedule_b', line: '1', value: null, reason: 'A list of payers.', payers: [{ payer: 'first bank', amount: 1_600, facts: [] }] }]) });
    expect(s.lines.at(-1)).toMatchObject({ form: 'schedule_b', line: '1', value: null, payers: [{ payer: 'First Bank', amount: 1_600 }] });
    expect(s.empty).toEqual([]);
  });
});

describe('flagged items', () => {
  it('has uncertain readings and two different values', () => {
    const s = build();
    expect(texts(s.flagged, 'Hard to read')[0]).toMatch(/71% certain/);
    const conflict = paper();
    conflict.forms[0]!.items = [conflictItem];
    expect(texts(build({ documents: [conflict] }).flagged, 'Two different values')[0]).toContain('$58,420.00');
  });

  it('has an answer the client changed, but not what the CPA changed', () => {
    const old = fact('filing.status', 'head_of_household', undefined, { status: 'superseded' });
    const by = (source?: cases.FactSource) => texts(build({ facts: put([...facts(), old], fact('filing.status', 'single', source, { supersedes: old.id })) }).flagged, 'Answer changed');
    expect(by()).toEqual(['Filing status: Single. Before that: Head of household.']);
    expect(by(cpa)).toEqual([]);
    // Every earlier answer, the last one first, back to one the CPA gave.
    const a = fact('filing.status', 'single', cpa, { status: 'superseded' });
    const b = fact('filing.status', 'married_filing_jointly', undefined, { status: 'superseded', supersedes: a.id });
    const c = fact('filing.status', 'head_of_household', undefined, { status: 'superseded', supersedes: b.id });
    const now = fact('filing.status', 'single', undefined, { supersedes: c.id });
    expect(texts(build({ facts: put([...facts(), a, b, c], now) }).flagged, 'Answer changed')).toEqual(['Filing status: Single. Before that: Head of household, Married filing jointly.']);
  });

  it('has amounts that cannot be right or are unusual', () => {
    const w2 = (held: number) => texts(build({ facts: put(facts(), fact('income.w2[0].federal_withholding', held, box('W-2 box 2'))) }).flagged, 'Unusual amount');
    expect(w2(6_115.32)).toEqual([]);
    expect(w2(58_240)[0]).toMatch(/is not less than the wages/);
    expect(w2(0)[0]).toMatch(/no federal tax was withheld/);
    // Also for a form beyond the number the client gave, or while that number is missing.
    const uncounted = facts().filter((f) => f.key !== 'income.w2_count' && f.key !== 'income.w2[0].federal_withholding');
    expect(texts(build({ facts: [...uncounted, fact('income.w2[0].federal_withholding', 60_000)] }).flagged, 'Unusual amount')).toHaveLength(1);
    const dividends = put(facts(), fact('income.dividends_count', 1), fact('income.dividends[0].payer', 'Fund'), fact('income.dividends[0].ordinary', 50), fact('income.dividends[0].qualified', 60));
    expect(texts(build({ facts: dividends }).flagged, 'Unusual amount')[0]).toMatch(/One of the two is wrong/);
  });
});

describe('missing documents', () => {
  it('has a paper for every payer without an accepted form', () => {
    expect(build().missingDocuments).toEqual([]);
    expect(texts(build({ documents: [] }).missingDocuments, 'No accepted W-2')[0]).toContain('W-2 from Harbor Bakery');
    // Not accepted yet, it covers nothing.
    expect(build({ documents: [paper({ decision: null })] }).missingDocuments).toHaveLength(1);
    const two = put(facts(), fact('income.w2_count', 2), fact('income.w2[1].wages', 100));
    expect(texts(build({ facts: two }).missingDocuments, 'No accepted W-2')).toEqual([expect.stringContaining('W-2 2')]);
  });

  it('has what the interview noted and what the answers point to', () => {
    const s = build({ notes: [note('missing_document', '1099-B from the broker.')], facts: put(facts(), fact('income.other_any', true), fact('payments.estimated_any', true)) });
    expect(s.missingDocuments.map((m) => m.what)).toEqual(['Missing document', 'Other income', 'Estimated tax payments']);
    expect(s.openQuestions).toEqual([]);
  });
});

describe('open questions', () => {
  it('has what the client could not say, and what nobody asked or entered', () => {
    const list = facts().filter((f) => f.key !== 'income.w2[0].employer_ein' && f.key !== 'taxpayer.occupation');
    const s = summary.CaseSummary.parse(buildSummary({ status: 'submitted', facts: list, computed: computed(LINES), notes: [note('open_question', 'The paper is smudged.', { factKey: 'income.w2[0].employer_ein', deferred: true })], documents: [paper()], identifiers: [], now: new Date() }));
    expect(s.openQuestions.map((q) => q.what)).toEqual(['Left for you', 'No answer', 'Private details not entered']);
  });

  it('never loses a conflict that keeps the return from being finished', () => {
    const need = { id: 'conflict:income.w2[0].wages', text: 'Record the right one.', facts: ['income.w2[0].wages'], lines: ['1040.1a'] };
    const conflict = paper();
    conflict.forms[0]!.items = [conflictItem];
    // Listed as two different values: once is enough.
    expect(build({ documents: [conflict], computed: computed(LINES, { needs: [need] }) }).openQuestions).toEqual([]);
    // The answer was changed to what the form says, but the CPA has not settled it.
    expect(texts(build({ computed: computed(LINES, { needs: [need] }) }).openQuestions, 'Needed for the return')).toHaveLength(1);
  });

  it('has the gaps of a closed return too', () => {
    const list = facts().filter((f) => f.key !== 'income.w2[0].federal_withholding' && f.key !== 'taxpayer.occupation');
    const needs = [{ id: 'fact:income.w2[0].federal_withholding', text: 'Not recorded.', facts: ['income.w2[0].federal_withholding'], lines: ['1040.34'] }];
    const s = build({ status: 'closed', facts: list, computed: computed(LINES, { needs }) });
    expect(s.caseStatus).toBe('closed');
    expect(s.openQuestions.map((q) => q.what)).toEqual(['2 items without an answer']);
  });

  it('does not say a gap or a conflict twice', () => {
    const needs = [
      { id: 'fact:taxpayer.occupation', text: 'Not recorded.', facts: ['taxpayer.occupation'], lines: ['1040.1a'] },
      { id: 'qualified_over_ordinary:0', text: 'Too much.', facts: [], lines: ['1040.1a'] },
      { id: 'fact:filing.status', text: 'The recorded value cannot be used.', facts: ['filing.status'], lines: ['1040.1a'] },
    ];
    const s = build({ facts: facts().filter((f) => f.key !== 'taxpayer.occupation'), computed: computed(LINES, { needs }) });
    expect(s.openQuestions.map((q) => q.what)).toEqual(['No answer', 'Needed for the return']);
    expect(s.openQuestions[1]!.text).toContain('cannot be used');
  });
});

describe('suggestions and assumptions', () => {
  it('suggests nothing by itself, and gives the engine\'s suggestions with their facts', () => {
    expect(build().suggestions).toEqual([]);
    const s = build({ computed: computed(LINES, { suggestions: [{ text: 'A credit.', rule: 'The rule.', citations: [{ source: 'f', section: 'x' }], facts: ['filing.status'] }] }) });
    expect(s.suggestions).toEqual([{ text: 'A credit.', rule: 'The rule.', values: [expect.objectContaining({ value: 'Single' })], publishedIn: [{ title: 'Form 1040 (2026)', section: 'x', url: 'https://www.irs.gov/x' }] }]);
  });

  it('counts only real assumptions, and names the drafts', () => {
    const s = build();
    expect(s.result).toEqual({ status: 'to_confirm', refund: 1_266, owed: 0, assumptions: 1 });
    expect(s.toConfirm.map((c) => [c.statement, c.lines])).toEqual([['Every W-2 is an ordinary one.', ['1a']], [null, []]]);
    expect(s.drafts.map((d) => d.title)).toEqual(['Instructions, draft']);
  });
});
