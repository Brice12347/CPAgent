import { beforeAll, describe, expect, it } from 'vitest';
import type { tax, vault } from '@cpagent/contracts';
import { planForms } from '../src/plan.ts';
import { loadTemplates, type Templates } from '../src/template.ts';
import { FORMS_2026 } from '../src/years/2026.ts';
import { ANSWERS, IDS, computedOf, factsOf, payer, withScheduleB } from './helpers.ts';

const f = FORMS_2026['1040'];
const b = FORMS_2026.schedule_b;
let templates: Templates;
beforeAll(async () => {
  templates = await loadTemplates(FORMS_2026);
});
const ALL = Object.values(IDS);
const plan = (answers: Record<string, unknown> = {}, computed: tax.ComputedReturn = computedOf({ '35a': 100 }), identifiers: vault.IdentifierSummary[] = ALL) =>
  planForms({ year: FORMS_2026, templates, facts: factsOf({ ...ANSWERS, ...answers }), computed, identifiers });
const textsOf = (p: ReturnType<typeof plan>[number]) => Object.fromEntries(p.marks.texts.map((t) => [t.field, t.text]));
const why = (p: ReturnType<typeof plan>[number], where: string) => p.info.blanks.find((x) => x.where === where)?.why;

describe('Form 1040', () => {
  it('puts names, address, status and amounts in their places', () => {
    const [p] = plan({}, computedOf({ '1a': 58_240, '15': 42_536, '34': 1_266, '35a': 1_266 }));
    expect(textsOf(p!)).toMatchObject({ [f.firstName]: 'Robin', [f.lastName]: "O'Sample", [f.street]: '9 Oak Row', [f.city]: 'Salem', [f.state]: 'OR', [f.zip]: '97301', [f.occupation]: 'Baker', [f.lines['1a']]: '58,240', [f.lines['15']]: '42,536', [f.lines['35a']]: '1,266' });
    expect(p!.marks.checks).toEqual([f.status.single]);
    expect(p!.info.shows).toEqual({ taxpayerId: true, bankAccount: true });
  });

  it('leaves a line without a value blank and says why, and never writes it as 0', () => {
    const r = computedOf({ '2a': null, '9': null, '35a': null });
    const [p] = plan({}, { ...r, status: 'incomplete', needs: [{ id: 'x', text: 'Something is needed.', facts: [], lines: ['1040.2a', '1040.9'] }] });
    expect(textsOf(p!)).not.toHaveProperty([f.lines['2a']]);
    expect(textsOf(p!)).not.toHaveProperty([f.lines['9']]);
    expect(why(p!, 'Lines 2a, 9')).toBe('Something is needed.');
    expect(why(p!, 'Lines 35b to 35d, the refund account')).toMatch(/once there is a refund/);
  });

  it('writes $0 only on the main totals, and counts the others', () => {
    const [p] = plan({}, computedOf());
    const t = textsOf(p!);
    for (const l of f.zeroOn) expect(t[f.lines[l]]).toBe('0');
    expect(t).not.toHaveProperty([f.lines['1b']]);
    expect(why(p!, `${Object.keys(f.lines).length - f.zeroOn.length} lines that are $0`)).toBeDefined();
  });

  it('fills in the spouse only on a joint return', () => {
    const spouse = { 'spouse.first_name': 'Alex', 'spouse.last_name': 'Sample' };
    const [joint] = plan({ ...spouse, 'filing.status': 'married_filing_jointly' });
    expect(textsOf(joint!)[f.spouseFirstName]).toBe('Alex');
    expect(joint!.secrets.map((s) => s.id)).toContain(IDS.spouse.id);
    // Left on file from before the status was changed.
    const [single] = plan(spouse);
    expect(textsOf(single!)).not.toHaveProperty([f.spouseFirstName]);
    expect(single!.secrets.map((s) => s.id)).not.toContain(IDS.spouse.id);
    const [apart] = plan({ 'filing.status': 'married_filing_separately' });
    expect(why(apart!, "Spouse's name and social security number")).toBeDefined();
  });

  it('asks for the refund account only when it goes on the form, and never fills in a part of it', () => {
    const bank = [IDS.routing.id, IDS.account.id, IDS.type.id];
    const asked = (...args: Parameters<typeof plan>) => plan(...args)[0]!.secrets.map((s) => s.id).filter((i) => bank.includes(i));
    expect(asked()).toEqual(bank);
    expect(asked({ 'refund.direct_deposit': false })).toEqual([]);
    expect(asked({}, computedOf({ '37': 500 }))).toEqual([]);
    expect(asked({}, undefined, [IDS.taxpayer, IDS.routing, IDS.account])).toEqual([]);
    expect(why(plan({}, undefined, [IDS.taxpayer, IDS.routing])[0]!, 'Lines 35b to 35d, the refund account')).toMatch(/not complete/);
  });

  it('says that line 12e assumes something only when it has an amount', () => {
    expect(why(plan()[0]!, 'Lines 12a to 12d')).toMatch(/12e assumes/);
    expect(why(plan({ 'filing.status': 'head_of_household' }, computedOf({ '12e': null }))[0]!, 'Lines 12a to 12d')).not.toMatch(/12e/);
  });

  it('names the box about living apart for the two statuses it is for', () => {
    const box = 'Check box under Dependents, about living apart from the spouse';
    for (const status of ['married_filing_separately', 'head_of_household']) expect(why(plan({ 'filing.status': status })[0]!, box)).toBeDefined();
    expect(why(plan()[0]!, box)).toBeUndefined();
  });

  it('never asks for the date of birth, which is not on the form', () => {
    expect(plan()[0]!.secrets.map((s) => s.id)).not.toContain(IDS.born.id);
  });

  it('says what is not on file, not asked, or cannot be shown', () => {
    const [p] = plan({ 'taxpayer.first_name': '王', 'taxpayer.last_name': 'x'.repeat(150), 'address.city': undefined, 'dependents.any': true, 'address.street': '9 Oak Row, Apt 4' }, undefined, []);
    expect(why(p!, 'First name')).toMatch(/cannot show/);
    expect(why(p!, 'Last name')).toMatch(/too long/);
    expect(why(p!, 'City')).toMatch(/Nothing is on file/);
    expect(why(p!, 'Social security number')).toMatch(/Nothing is on file/);
    expect(why(p!, 'Dependents')).toMatch(/may qualify/);
    expect(why(p!, 'Apt. no.')).toBeDefined();
    expect(p!.info.blanks.some((x) => x.where.startsWith('Digital assets'))).toBe(true);
    expect(p!.info.shows).toEqual({ taxpayerId: false, bankAccount: false });
  });
});

describe('Schedule B', () => {
  it('is named as open while nobody knows whether it is needed', () => {
    const open = plan({}, computedOf({}, { scheduleB: { required: null, reason: 'Not known yet.' } }));
    expect(open.map((p) => p.form)).toEqual(['1040']);
    expect(why(open[0]!, 'Schedule B')).toBe('Not known yet.');
    expect(why(plan()[0]!, 'Schedule B')).toBeUndefined();
  });

  it('says that a name is in conflict or half known, not that nothing is on file', () => {
    const r = withScheduleB(computedOf(), [{ payer: null, amount: 2_000, facts: ['income.interest[0].payer'] }], []);
    r.needs.push({ id: 'conflict:income.interest[0].payer', text: 'A form shows another name.', facts: ['income.interest[0].payer'], lines: ['schedule_b.1'] });
    const p = plan({ 'filing.status': 'married_filing_jointly', 'spouse.first_name': 'Alex' }, r)[1]!;
    expect(why(p, 'Line 1, the name of payer 1')).toBe('A form shows another name.');
    expect(why(p, 'Names shown on the return')).toMatch(/first or a last name is missing/);
    expect(why(p, 'Line 7b, the countries')).toBeDefined();
  });

  it('is there only when the return needs it', () => {
    expect(plan().map((p) => p.form)).toEqual(['1040']);
    const r = withScheduleB(computedOf(), [payer('first harbor bank', 1_600), payer(null, 45)], [payer('Fund', 84)], { '2': 1_645, '4': 1_645, '6': 84 });
    const p = plan({}, r)[1]!;
    expect(p.form).toBe('schedule_b');
    expect(textsOf(p)).toEqual({ [b.names]: "Robin O'Sample", [b.interest[0][0]]: 'First Harbor Bank', [b.interest[0][1]]: '1,600', [b.interest[1][1]]: '45', [b.dividends[0][0]]: 'Fund', [b.dividends[0][1]]: '84', [b.lines['2']]: '1,645', [b.lines['4']]: '1,645', [b.lines['6']]: '84' });
    expect(why(p, 'Line 1, the name of payer 2')).toBeDefined();
    expect(why(p, 'Lines 7a, 8')).toBeDefined();
    expect(p.secrets.map((s) => s.into('123456789'))).toEqual([{ texts: [{ field: b.taxpayerId, text: '123-45-6789' }] }]);
  });

  it('names both people on a joint return', () => {
    const r = withScheduleB(computedOf(), [payer('Bank', 2_000)], []);
    const joint = { 'filing.status': 'married_filing_jointly', 'spouse.first_name': 'Alex', 'spouse.last_name': 'Sample' };
    expect(textsOf(plan(joint, r)[1]!)[b.names]).toBe("Robin O'Sample and Alex Sample");
  });

  it('does not list a part of the payers when there are more than the form has room for', () => {
    const many = Array.from({ length: 15 }, (_, i) => payer(`Bank ${i}`, 200));
    const p = plan({}, withScheduleB(computedOf(), many, many, { '2': 3_000 }))[1]!;
    expect(textsOf(p)).not.toHaveProperty([b.interest[0][0]]);
    expect(why(p, 'Line 1, the payers of interest')).toMatch(/Attach a list/);
    expect(textsOf(p)[b.dividends[14][0]]).toBe('Bank 14');
    expect(textsOf(p)[b.lines['2']]).toBe('3,000');
  });
});
