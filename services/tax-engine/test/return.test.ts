import { describe, expect, it } from 'vitest';
import { interview, tax, type cases } from '@cpagent/contracts';
import { computeReturn } from '../src/return.ts';
import { confirmations } from '../src/confirmations.ts';
import { YEAR_2026 } from '../src/years/2026.ts';
import { CASE, client, compute, factsOf, line, values, without, type Answers } from './helpers.ts';

/*
 * Examples worked out by hand from the 2026 Form 1040, its draft instructions (24 Nov 2026) and the
 * Tax Table and Tax Computation Worksheet in Publication 1040 (2026).
 */

const needIds = (r: tax.ComputedReturn) => r.needs.map((n) => n.id);

describe('worked examples', () => {
  it('single, two W-2s: adds the cents first and rounds only the total', () => {
    const r = compute(client('single', { w2: [[30_000.5, 2_000.25], [20_000.5, 1_500.25]] }));
    // 30,000.50 + 20,000.50 = 50,001.00, not 30,001 + 20,001. Withheld: 3,500.50, so 3,501.
    // Taxable 50,001 - 16,100 = 33,901. Table row 33,900: 1,240 + 12% x (33,925 - 12,400) = 3,823.
    expect(values(r, '1a', '1z', '9', '11a', '11b', '12e', '14', '15', '16', '24a', '25a', '25d', '33', '34', '37', '38')).toEqual({
      '1a': 50_001, '1z': 50_001, '9': 50_001, '11a': 50_001, '11b': 50_001, '12e': 16_100, '14': 16_100, '15': 33_901, '16': 3_823,
      '24a': 3_823, '25a': 3_501, '25d': 3_501, '33': 3_501, '34': 0, '37': 322, '38': 0,
    });
    expect(r.status).toBe('to_confirm');
    expect(r.scheduleB.required).toBe(false);
    expect(r.lines.some((l) => l.form === 'schedule_b')).toBe(false);
  });

  it('joint, with Schedule B, qualified dividends and an amount owed', () => {
    const r = compute(client('married_filing_jointly', { w2: [[120_000, 14_000], [95_000, 10_000]], interest: [800.25, 900.5], dividends: [[3_000, 2_400]] }));
    // Interest 1,700.75, so 1,701. Total 215,000 + 1,701 + 3,000 = 219,701. Taxable - 32,200 = 187,501.
    // Worksheet: line 5 is 185,101, taxed 185,101 x 22% - 10,576 = 30,146.22. Line 18: 2,400 x 15% = 360.
    expect(values(r, '2b', '3a', '3b', '11a', '15', '16', '17', '23', '24c', '33', '34', '35a', '37', '38')).toEqual({
      '2b': 1_701, '3a': 2_400, '3b': 3_000, '11a': 219_701, '15': 187_501, '16': 30_506, '17': 0, '23': 0, '24c': 30_506,
      '33': 24_000, '34': 0, '35a': 0, '37': 6_506, '38': null,
    });
    expect(values(r, 'schedule_b.2', 'schedule_b.3', 'schedule_b.4', 'schedule_b.6')).toEqual({ 'schedule_b.2': 1_701, 'schedule_b.3': 0, 'schedule_b.4': 1_701, 'schedule_b.6': 3_000 });
    expect(line(r, 'schedule_b.1').payers).toEqual([
      { payer: 'Bank 1', amount: 800, facts: ['income.interest[0].payer', 'income.interest[0].amount'] },
      { payer: 'Bank 2', amount: 901, facts: ['income.interest[1].payer', 'income.interest[1].amount'] },
    ]);
    // Withholding covers less than 90% of the tax, so a penalty is possible. The amount owed says it leaves it out.
    expect(line(r, '37').assumptions).toEqual(['penalty_left_blank']);
    expect(line(r, '31').assumptions).toContain('excess_social_security');
  });

  it('single, a refund', () => {
    const r = compute(client('single', { w2: [[50_001, 5_000]] }));
    expect(values(r, '16', '33', '34', '35a', '36', '37')).toEqual({ '16': 3_823, '33': 5_000, '34': 1_177, '35a': 1_177, '36': 0, '37': 0 });
    expect(line(r, '36').assumptions).toEqual(['apply_to_2027']);
  });

  it('no income at all', () => {
    const r = compute(client('single'));
    expect(r.lines.every((l) => l.value === (l.id === '1040.12e' || l.id === '1040.14' ? 16_100 : 0))).toBe(true);
    expect(r.needs).toEqual([]);
    expect(r.status).toBe('to_confirm');
  });

  it.each([
    // Taxable 49,450. Line 5: 29,450, table 1,240 + 12% x (29,475 - 12,400) = 3,289. All dividends at 0%.
    [45_550, 20_000, 3_289],
    // Taxable 49,550. Line 5: 29,550, table 3,301. 100 of dividends at 15%.
    [45_650, 20_000, 3_316],
    // Taxable 545,500. Line 5: 445,500 x 35% - 31,230.75 = 124,694.25. 100,000 x 15%. Total 139,694.25.
    [461_600, 100_000, 139_694],
    // Taxable 546,500. Line 5: 125,044.25. 99,000 x 15% = 14,850 and 1,000 x 20% = 200. Total 140,094.25.
    [462_600, 100_000, 140_094],
  ])('single, wages %i and qualified dividends %i: line 16 is %i', (wages, dividends, expected) => {
    expect(line(compute(client('single', { w2: [[wages, 0]], dividends: [[dividends, dividends]] })), '16').value).toBe(expected);
  });

  it('goes from the Tax Table to the worksheet at $100,000 of taxable income', () => {
    const at = (wages: number) => line(compute(client('single', { w2: [[wages, 0]] })), '16');
    expect(at(116_099)).toMatchObject({ value: 16_707, rule: expect.stringContaining('Tax Table') });
    expect(at(116_100)).toMatchObject({ value: 16_712, rule: expect.stringContaining('Tax Computation Worksheet') });
  });
});

describe('Schedule B', () => {
  it.each<[number[], Array<[number, number]>, boolean]>([
    [[1_500], [], false],
    [[1_500.01], [], true],
    [[900, 600.01], [], true],
    [[], [[1_500, 0]], false],
    [[], [[1_500.01, 0]], true],
    // The limit applies to interest and to dividends, not to both together.
    [[1_500], [[1_500, 0]], false],
  ])('interest %j and dividends %j: required is %s', (interest, dividends, required) => {
    const r = compute(client('single', { w2: [[60_000, 5_000]], interest, dividends }));
    expect(r.scheduleB.required).toBe(required);
    expect(r.lines.some((l) => l.form === 'schedule_b')).toBe(required);
  });

  it('leaves Part III to the CPA and says so', () => {
    const r = compute(client('single', { w2: [[60_000, 5_000]], interest: [2_000] }));
    expect(line(r, 'schedule_b.7a')).toMatchObject({ value: null, needs: ['foreign_accounts'] });
    expect(r.needs.find((n) => n.id === 'foreign_accounts')?.lines).toEqual(['schedule_b.7a', 'schedule_b.8']);
  });

  it('is unknown, not "no", while an amount is missing, unless the rest is already over', () => {
    const base = client('single', { interest: [100, 200], dividends: [[2_000, 0]] });
    expect(compute(without(base, 'income.interest[0].amount')).scheduleB.required).toBe(true);
    expect(compute(without({ ...base, 'income.dividends[0].ordinary': 10 }, 'income.interest[0].amount')).scheduleB.required).toBeNull();
  });

  it('is required when the known amounts are already over the limit, even with one missing', () => {
    const r = compute(without(client('single', { interest: [5_000, 100] }), 'income.interest[1].amount'));
    expect(r.scheduleB.required).toBe(true);
    expect(line(r, 'schedule_b.2')).toMatchObject({ value: null, needs: ['fact:income.interest[1].amount'] });
    expect(line(r, 'schedule_b.7a').needs).toEqual(['foreign_accounts']);
  });

  it('keeps the total when a payer has no recorded name', () => {
    const r = compute(without(client('single', { interest: [2_000] }), 'income.interest[0].payer'));
    expect(line(r, 'schedule_b.1')).toMatchObject({ needs: ['fact:income.interest[0].payer'], payers: [{ payer: null, amount: 2_000 }] });
    expect(line(r, '2b').value).toBe(2_000);
  });
});

/** The lines the refund and the amount owed depend on, from the total tax down. */
const BOTTOM = ['34', '35a', '37'];

describe('what is missing or out of scope leaves lines empty', () => {
  const full = client('single', { w2: [[60_000, 5_000]], interest: [300], dividends: [[400, 100]] });
  const joint = client('married_filing_jointly', { w2: [[60_000, 5_000]] });

  it.each<[string, Answers, string, string[], string[]]>([
    // [what, answers, need, lines without a value, lines that still have one]
    ['no filing status', without(full, 'filing.status'), 'fact:filing.status', ['12e', '15', '16', '17', '23', '24a', ...BOTTOM], ['1a', '11a', '25a']],
    ['no number of W-2s', without(full, 'income.w2_count'), 'fact:income.w2_count', ['1a', '1z', '9', '11a', '15', '16', '25a', ...BOTTOM], ['2b', '12e']],
    ['no wages on a W-2', without(full, 'income.w2[0].wages'), 'fact:income.w2[0].wages', ['1a', '9', '16', ...BOTTOM], ['25a', '2b']],
    ['no withholding on a W-2', without(full, 'income.w2[0].federal_withholding'), 'fact:income.w2[0].federal_withholding', ['25a', '25d', '33', ...BOTTOM], ['1a', '16', '24c']],
    ['no interest amount', without(full, 'income.interest[0].amount'), 'fact:income.interest[0].amount', ['2b', '9', '16', ...BOTTOM], ['1a', '3b']],
    ['no number of banks', without(full, 'income.interest_count'), 'fact:income.interest_count', ['2a', '2b', '9', '25b', ...BOTTOM], ['1a']],
    ['no ordinary dividends', without(full, 'income.dividends[0].ordinary'), 'fact:income.dividends[0].ordinary', ['3a', '3b', '9', ...BOTTOM], ['1a']],
    ['no qualified dividends', without(full, 'income.dividends[0].qualified'), 'fact:income.dividends[0].qualified', ['3a', '16', ...BOTTOM], ['3b', '9', '15']],
    ['no number of dividend payers', without(full, 'income.dividends_count'), 'fact:income.dividends_count', ['3a', '3b', '7a', '13b', ...BOTTOM], ['1a', '2b']],
    ['no answer about other income', without(full, 'income.other_any'), 'fact:income.other_any', ['1b', '1z', '4b', '7a', '8', '9', '10', '16', '23', '24b', '25b', ...BOTTOM], ['1a', '2b', '12e']],
    ['other income', { ...full, 'income.other_any': true }, 'other_income', ['1c', '1z', '6b', '8', '9', '10', '16', '23', '25c', ...BOTTOM], ['1a', '2b', '3b', '12e', '25a']],
    ['no answer about dependents', without(full, 'dependents.any'), 'fact:dependents.any', ['19', '20', '21', '22', '24a', '28', ...BOTTOM], ['11a', '15', '16', '18']],
    ['dependents', { ...full, 'dependents.any': true }, 'dependents', ['19', '20', '27a', '28', '29', '32a', '33', ...BOTTOM], ['11a', '15', '16', '18', '25d']],
    ['no answer about itemizing', without(full, 'deductions.wants_to_itemize'), 'fact:deductions.wants_to_itemize', ['12e', '14', '15', '16', ...BOTTOM], ['11a']],
    ['itemizing', { ...full, 'deductions.wants_to_itemize': true }, 'itemize', ['12e', '14', '15', '16', ...BOTTOM], ['11a', '25d']],
    ['no answer about estimated payments', without(full, 'payments.estimated_any'), 'fact:payments.estimated_any', ['26', '33', ...BOTTOM], ['24c', '25d']],
    ['estimated payments', { ...full, 'payments.estimated_any': true }, 'estimated_payments', ['26', '33', ...BOTTOM], ['24c', '25d']],
    ['married filing separately', { ...full, 'filing.status': 'married_filing_separately' }, 'status:married_filing_separately', ['12e', '15', '16', '23', '27a', ...BOTTOM], ['1a', '11a', '25d']],
    ['head of household', { ...full, 'filing.status': 'head_of_household' }, 'status:head_of_household', ['12e', '15', '16', '23', '27a', ...BOTTOM], ['1a', '11a', '25d']],
    ['surviving spouse', { ...full, 'filing.status': 'qualifying_surviving_spouse' }, 'status:qualifying_surviving_spouse', ['12e', '15', '16', '23', '27a', ...BOTTOM], ['1a', '11a', '25d']],
    ['separate returns in Texas', { ...full, 'filing.status': 'married_filing_separately', 'address.state': 'TX' }, 'community_property', ['1a', '1b', '2b', '3a', '3b', '8', '11a', '25a', ...BOTTOM], []],
    ['separate returns, state not recorded', without({ ...full, 'filing.status': 'married_filing_separately' }, 'address.state'), 'fact:address.state', ['1a', '2b', '3b', '25a', ...BOTTOM], []],
    ['more W-2s than counted', { ...full, 'income.w2[1].employer_name': 'Made Up Bakery' }, 'count:income.w2', ['1a', '25a', '9', ...BOTTOM], ['2b']],
    ['more qualified than ordinary dividends', { ...full, 'income.dividends[0].qualified': 400.01 }, 'qualified_over_ordinary:0', ['3a', '16', ...BOTTOM], ['3b', '15']],
    ['wages as text', { ...full, 'income.w2[0].wages': '60,000' }, 'fact:income.w2[0].wages', ['1a', ...BOTTOM], ['25a']],
    ['negative wages', { ...full, 'income.w2[0].wages': -5 }, 'fact:income.w2[0].wages', ['1a', ...BOTTOM], ['25a']],
    ['a yes as text', { ...full, 'dependents.any': 'no' }, 'fact:dependents.any', ['19', ...BOTTOM], ['16']],
    ['a made-up filing status', { ...full, 'filing.status': 'married' }, 'fact:filing.status', ['12e', ...BOTTOM], ['11a']],
    ['tax-exempt interest is never asked', full, 'tax_exempt_interest', ['2a'], ['2b', '34', '37']],
    ['low income, single', client('single', { w2: [[19_539, 500]] }), 'earned_income_credit', ['27a', '32a', '33', ...BOTTOM], ['24c', '25d']],
    ['low income, joint', { ...joint, 'income.w2[0].wages': 26_819 }, 'earned_income_credit', ['27a', '33', ...BOTTOM], ['24c']],
    ['low income with investments at the limit', client('single', { w2: [[5_000, 0]], interest: [12_200] }), 'earned_income_credit', ['27a', ...BOTTOM], ['24c']],
    ['middle income with a possible child', { ...client('single', { w2: [[62_973, 5_000]] }), 'dependents.any': true }, 'dependents', ['27a', ...BOTTOM], ['16']],
    ['wages over the Medicare limit', client('single', { w2: [[200_001, 40_000]] }), 'form_8959', ['23', '24a', '25c', ...BOTTOM], ['16', '22']],
    ['one spouse over $200,000', client('married_filing_jointly', { w2: [[200_001, 40_000], [10_000, 0]] }), 'form_8959', ['25c', '33', ...BOTTOM], ['23', '24c']],
    ['investment income tax', client('single', { w2: [[199_000, 40_000]], interest: [1_001] }), 'form_8960', ['23', '24a', ...BOTTOM], ['16', '22']],
    ['too much social security tax', client('single', { w2: [[100_000, 20_000], [84_501, 15_000]] }), 'excess_social_security', ['31', '33', ...BOTTOM], ['24c']],
    // Taxable 283,900, tax 234,450 x 15% = 35,167.50. Up to 209,900 x 26% = 54,574 of tentative minimum tax.
    ['a possible minimum tax', client('single', { dividends: [[300_000, 300_000]] }), 'form_6251', ['17', '18', '24a', ...BOTTOM], ['16']],
  ])('%s', (_name, answers, need, empty, filled) => {
    const r = compute(answers);
    expect(needIds(r)).toContain(need);
    const lines = r.needs.find((n) => n.id === need)!.lines;
    for (const id of empty) {
      expect(line(r, id).value, `line ${id}`).toBeNull();
      expect(line(r, id).reason, `line ${id}`).toBeTruthy();
      expect(lines, `line ${id}`).toContain(`1040.${id}`);
    }
    for (const id of filled) expect(line(r, id).value, `line ${id}`).not.toBeNull();
    expect(r.status).toBe(empty.includes('37') ? 'incomplete' : 'to_confirm');
  });

  it('computes nothing from no facts, and does not call it zero', () => {
    const r = compute({});
    expect(r.status).toBe('incomplete');
    expect(r.scheduleB.required).toBeNull();
    // Only lines that no fact in the catalog speaks to are zero, and each says what it assumes.
    for (const l of r.lines) if (l.value !== null) expect(l.assumptions.length, l.id).toBeGreaterThan(0);
    expect(values(r, '1a', '9', '15', '16', '24a', '33', '34', '37')).toEqual({ '1a': null, '9': null, '15': null, '16': null, '24a': null, '33': null, '34': null, '37': null });
  });
});

describe('just inside the limits, the lines are computed', () => {
  it.each<[string, Answers]>([
    ['earned income credit, single at $19,540', client('single', { w2: [[19_540, 500]] })],
    ['earned income credit, joint at $26,820', client('married_filing_jointly', { w2: [[26_820, 500]] })],
    ['earned income credit, investment income of $12,201', client('single', { w2: [[5_000, 0]], interest: [12_201] })],
    ['Medicare wages at $200,000', client('single', { w2: [[200_000, 45_000]] })],
    ['adjusted gross income at $200,000', client('single', { w2: [[199_000, 45_000]], interest: [1_000] })],
    ['joint wages at $250,000', client('married_filing_jointly', { w2: [[150_000, 25_000], [100_000, 15_000]] })],
    ['social security wages at $184,500', client('single', { w2: [[100_000, 20_000], [84_500, 18_000]] })],
  ])('%s', (_name, answers) => {
    expect(compute(answers).status).toBe('to_confirm');
  });

  it('gives no earned income credit at $62,974 even with dependents', () => {
    expect(line(compute({ ...client('single', { w2: [[62_974, 0]] }), 'dependents.any': true }), '27a').value).toBe(0);
  });

  it.each([
    // Tax 3,823 on 50,001 of wages: 999 not withheld is no penalty, 1,000 may be.
    [50_001, 2_824, 0],
    [50_001, 2_823, null],
    // Tax 16,712 on 116,100. 90% is 15,040.80.
    [116_100, 15_041, 0],
    [116_100, 15_040, null],
  ])('estimated tax penalty, wages %i and %i withheld: line 38 is %s', (wages, withheld, expected) => {
    const r = compute(client('single', { w2: [[wages, withheld]] }));
    expect(line(r, '38').value).toBe(expected);
    expect(line(r, '37').restsOn.includes('penalty_left_blank')).toBe(expected === null);
  });
});

describe('assumptions', () => {
  it('assumes nobody can claim the client only where it changes the deduction', () => {
    const assumed = (wages: number) => line(compute(client('single', { w2: [[wages, 0]] })), '12e').assumptions.includes('claimed_as_dependent');
    // Worksheet for dependents: 15,650 + 450 = 16,100, the full amount.
    expect(assumed(15_649)).toBe(true);
    expect(assumed(15_650)).toBe(false);
  });

  it('carries every assumption down to the refund and the amount owed', () => {
    const r = compute(client('single', { w2: [[60_000, 5_000]], dividends: [[4_000, 1_000]] }));
    for (const id of ['34', '37']) {
      expect(line(r, id).restsOn).toEqual(expect.arrayContaining(['age_or_blind', 'capital_gain_distributions', 'child_tax_on_investments', 'schedule_1a', 'withholding_1099']));
    }
    // Every one of them is explained.
    const explained = r.toConfirm.map((c) => c.id);
    expect(r.lines.flatMap((l) => l.restsOn).filter((id) => !explained.includes(id))).toEqual([]);
  });

  it('asks about the investment income of a child only over $2,700, and not on a joint return', () => {
    const asked = (status: string, interest: number) => line(compute(client(status, { w2: [[60_000, 0]], interest: [interest] })), '16').assumptions;
    expect(asked('single', 2_700)).toEqual([]);
    expect(asked('single', 2_701)).toEqual(['child_tax_on_investments']);
    expect(asked('married_filing_jointly', 2_701)).toEqual([]);
  });

  it('always leaves the questions of page 1 to the CPA, and suggests nothing uncertain', () => {
    const r = compute(client('single', { w2: [[60_000, 5_000]] }));
    expect(r.toConfirm.filter((c) => c.assumed === null).map((c) => c.id)).toEqual(['schedule_b_other', 'digital_assets', 'citizenship', 'page_1_other', 'unread_boxes']);
    expect(r.suggestions).toEqual([]);
  });

  it('asks about social security wages with several W-2s, because box 3 can be over the limit when box 1 is not', () => {
    const asked = (w2: Array<[number, number]>) => line(compute(client('single', { w2 })), '31').assumptions.includes('excess_social_security');
    expect(asked([[90_000, 20_000], [90_000, 20_000]])).toBe(true);
    expect(asked([[180_000, 40_000]])).toBe(false);
  });

  it('warns about domestic partners in California, but does not split wages it cannot split', () => {
    const r = compute({ ...client('single', { w2: [[60_000, 5_000]] }), 'address.state': 'CA' });
    expect(line(r, '1a')).toMatchObject({ value: 60_000, assumptions: ['w2_kind', 'community_property'] });
  });

  it('states every assumption in a sentence, and only those', () => {
    const all = Object.values(confirmations(YEAR_2026)) as Array<{ statement: string | null; assumed: string | null }>;
    expect(all.every((c) => (c.statement === null) === (c.assumed === null))).toBe(true);
    expect(compute(client('single', { w2: [[60_000, 5_000]] })).toConfirm.find((c) => c.id === 'w2_kind')!.statement).toBe('Every W-2 is an ordinary one.');
  });

  it('says so too while the state is not known', () => {
    const r = compute(without(client('single', { w2: [[60_000, 5_000]] }), 'address.state'));
    expect(line(r, '1a').assumptions).toContain('community_property');
    const joint = compute(without(client('married_filing_jointly', { w2: [[60_000, 5_000]] }), 'address.state'));
    expect(line(joint, '1a').assumptions).not.toContain('community_property');
  });

  it('asks about Medicare wages per W-2 as well, because an employer withholds the extra tax above $200,000 whatever the total', () => {
    const r = compute(client('married_filing_jointly', { w2: [[195_000, 30_000], [20_000, 1_000]] }));
    expect(line(r, '25c').assumptions).toContain('medicare_wages');
    expect(r.toConfirm.find((c) => c.id === 'medicare_wages')!.question).toContain('on every single W-2');
  });
});

describe('a value that an accepted form contradicts', () => {
  const answers = client('single', { w2: [[50_000, 5_000]] });
  const form = (box: 'conflict' | 'matched', createdAt = '2027-01-20T00:00:00.000Z'): cases.RecordedForm => ({
    formId: CASE, documentId: CASE, place: 'income.w2[0]', boxes: { wages: box, federal_withholding: 'matched' }, answer: 'same', recordedBy: CASE, createdAt,
  });

  it('is not used, and the CPA is asked which one is right', () => {
    const r = compute(answers, [form('conflict')]);
    expect(needIds(r)).toContain('conflict:income.w2[0].wages');
    expect(values(r, '1a', '16', '37', '25a')).toEqual({ '1a': null, '16': null, '37': null, '25a': 5_000 });
    expect(r.status).toBe('incomplete');
    expect(compute(answers, [form('matched')]).status).toBe('to_confirm');
  });

  it('is used once the CPA records it after the form, not before', () => {
    const settled = (createdAt: string) => {
      const facts = factsOf(answers).map((f) => (f.key === 'income.w2[0].wages' ? { ...f, value: 58_000, source: { type: 'cpa' as const, note: 'Checked' }, createdAt } : f));
      return line(computeReturn(YEAR_2026, { facts, forms: [form('conflict')] }), '1a').value;
    };
    expect(settled('2027-01-21T00:00:00.000Z')).toBe(58_000);
    expect(settled('2027-01-19T00:00:00.000Z')).toBeNull();
  });
});

describe('where the values come from', () => {
  it('lists the facts used with their source, and marks uncertain readings', () => {
    const facts = factsOf(client('single', { w2: [[60_000, 5_000]] }));
    const wages = facts.find((f) => f.key === 'income.w2[0].wages')!;
    wages.source = { type: 'document', documentId: wages.id, field: '1', confidence: 0.89 };
    const r = computeReturn(YEAR_2026, { facts, forms: [] });
    expect(r.factsUsed.find((f) => f.key === wages.key)).toEqual({ key: wages.key, factId: wages.id, source: wages.source, uncertain: true });
    expect(r.factsUsed.filter((f) => f.uncertain)).toHaveLength(1);
    expect(line(r, '1a').facts).toEqual(['income.w2_count', 'income.w2[0].wages']);
  });

  it('ignores superseded facts', () => {
    const facts = factsOf(client('single', { w2: [[60_000, 5_000]] }));
    const old = { ...facts.find((f) => f.key === 'income.w2[0].wages')!, value: 1, status: 'superseded' as const };
    expect(line(computeReturn(YEAR_2026, { facts: [...facts, old], forms: [] }), '1a').value).toBe(60_000);
  });

  it('has a source for every citation and a matching contract', () => {
    const r = compute(client('single', { w2: [[60_000, 5_000]], interest: [2_000], dividends: [[4_000, 1_000]] }));
    expect(() => tax.ComputedReturn.parse(r)).not.toThrow();
    const known = r.sources.map((s) => s.id);
    expect(r.lines.flatMap((l) => l.citations.map((c) => c.source)).filter((s) => !known.includes(s))).toEqual([]);
    expect(new URL(r.sources[0]!.url).hostname).toBe('www.irs.gov');
  });

  it('knows every filing status of the interview', () => {
    expect(Object.keys(YEAR_2026.brackets).sort()).toEqual([...interview.FILING_STATUSES].sort());
  });
});
