import type { cases, tax } from '@cpagent/contracts';
import { NOT_COVERED, confirmations, type ConfirmationId } from './confirmations.ts';
import { factReader, type Items, type Need, type Read } from './facts.ts';
import { toDollars } from './money.ts';
import { createSheet, type LineSpec } from './sheet.ts';
import { ordinaryTax, qualifiedDividendsTax, tentativeMinimumTaxAtMost } from './tax.ts';
import type { FilingStatus, LineId, SourceId, YearRules } from './years/2026.ts';

const usd = (n: number) => `$${n.toLocaleString('en-US')}`;
const needOf = (r: Read<unknown> | Items): Need | null => (r.ok ? null : r.need);
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

/**
 * Works out Form 1040 and Schedule B from the facts and accepted forms of a case, for a return with W-2 wages,
 * interest, dividends and the standard deduction. It only computes: it reads nothing else, writes
 * nothing, and gives the same answer for the same record in any order.
 *
 * - A line whose facts are missing, or point outside this scope, has no value and says why.
 * - A line may rest on an assumption only where nothing recorded points the other way (confirmations.ts).
 */
export function computeReturn(year: YearRules, record: cases.CaseRecord): tax.ComputedReturn {
  const f = factReader(record);
  const sheet = createSheet(year, f);
  const { get, has } = sheet;
  const i1040 = (section: string): [SourceId, string] => ['i1040', section];
  const form = (section: string): [SourceId, string] => ['f1040', section];
  const put = (line: string, spec: LineSpec) => sheet.put(`1040.${line}` as LineId, spec);
  const L = (...lines: string[]) => lines.map((l) => `1040.${l}` as LineId);
  const value = (line: string) => get(`1040.${line}` as LineId);
  /** The value of a line that may have none. */
  const known = (line: string) => (has(`1040.${line}` as LineId) ? value(line) : null);
  const total = (line: string, of: string[], rule: string) => put(line, { rule, cite: [form(`line ${line}`)], uses: L(...of), value: () => sum(of.map(value)) });

  // ---- What the client said ----

  const status = f.text('filing.status', 'choice') as Read<FilingStatus>;
  const joint = status.ok && status.value === 'married_filing_jointly';
  const state = f.text('address.state', 'state');
  const answers = {
    otherIncome: f.yesNo('income.other_any'),
    dependents: f.yesNo('dependents.any'),
    itemize: f.yesNo('deductions.wants_to_itemize'),
    estimated: f.yesNo('payments.estimated_any'),
  };
  /** The need when an answer is missing, or is the one that leads out of scope. */
  const unlessNo = (answer: Read<boolean>, id: string, text: string, key: string): Need | null =>
    !answer.ok ? answer.need : answer.value ? { id, text, facts: [key] } : null;

  const otherIncome = unlessNo(answers.otherIncome, 'other_income', 'The client has other income. Its kind, amount and forms are needed, and the engine does not compute it yet.', 'income.other_any');
  const dependents = unlessNo(answers.dependents, 'dependents', 'The client may have dependents. Their details are needed for Schedule 8812, and the engine does not compute it yet.', 'dependents.any');

  /** A filing status the facts do not settle: the deduction, the rates and the thresholds depend on it. */
  const STATUS_NEEDS: Partial<Record<FilingStatus, string>> = {
    married_filing_separately: 'Married filing separately needs more: whether the spouse itemizes (the standard deduction is then zero) and whether the spouses lived apart.',
    head_of_household: 'Head of household needs more: who the qualifying person is, and that the client was unmarried or lived apart from the spouse.',
    qualifying_surviving_spouse: 'Qualifying surviving spouse needs more: the year the spouse died, and the dependent child who lived with the client.',
  };
  const unsettled = status.ok ? STATUS_NEEDS[status.value] : undefined;
  const statusNeed: Need | null = !status.ok ? status.need : unsettled ? { id: `status:${status.value}`, text: unsettled, facts: ['filing.status'] } : null;
  /** Read only on lines that name statusNeed among their needs. */
  const filing = (): FilingStatus => {
    if (!status.ok) throw new Error('the filing status is not known');
    return status.value;
  };

  // Community property law can make half of a spouse's or registered partner's income the client's.
  const inState = (states: readonly string[]) => state.ok && states.includes(state.value);
  const separate = status.ok && status.value === 'married_filing_separately';
  const community: Need | null =
    separate && !state.ok
      ? state.need
      : separate && inState(year.communityPropertyStates)
        ? { id: 'community_property', text: 'Married filing separately in a community property state: how income and withholding are split with the spouse is needed (Form 8958).', facts: ['filing.status', 'address.state'] }
        : null;
  const head = status.ok && status.value === 'head_of_household';
  const mayBeSplit = !joint && (separate || !status.ok || !state.ok || inState(year.domesticPartnerStates) || (head && inState(year.communityPropertyStates)));
  const split: ConfirmationId[] = mayBeSplit ? ['community_property'] : [];

  // ---- Amounts ----

  /** One field of every item in a group, in cents. */
  function amounts(items: Items, prefix: string, field: string, countKey: string) {
    const keys = items.ok ? items.indexes.map((i) => `${prefix}[${i}].${field}`) : [];
    const reads = keys.map(f.cents);
    return {
      needs: [needOf(items), ...reads.map(needOf)],
      facts: [countKey, ...keys],
      cents: reads.map((r) => (r.ok ? r.value : 0)),
      known: items.ok && reads.every((r) => r.ok),
    };
  }
  const w2s = f.items('income.w2_count', 'income.w2', 'W-2 forms');
  const banks = f.items('income.interest_count', 'income.interest', 'interest payers');
  const funds = f.items('income.dividends_count', 'income.dividends', 'dividend payers');
  const count = (items: Items) => (items.ok ? items.indexes.length : null);
  const wages = amounts(w2s, 'income.w2', 'wages', 'income.w2_count');
  const withheld = amounts(w2s, 'income.w2', 'federal_withholding', 'income.w2_count');
  const interest = amounts(banks, 'income.interest', 'amount', 'income.interest_count');
  const ordinary = amounts(funds, 'income.dividends', 'ordinary', 'income.dividends_count');
  const qualified = amounts(funds, 'income.dividends', 'qualified', 'income.dividends_count');
  const TOTAL_ROUNDED = 'The amounts are added with their cents, and only the total is rounded to whole dollars.';
  const ROUNDING = i1040('Rounding Off to Whole Dollars');

  // ---- Schedule B ----

  const limit = year.scheduleBOver * 100;
  // A missing amount counts as zero here: the others can already be over the limit without it.
  const over = (a: typeof interest) => sum(a.cents) > limit;
  const required = community ? null : over(interest) || over(ordinary) ? true : interest.known && ordinary.known ? false : null;
  const scheduleB = {
    required,
    reason:
      required === null
        ? 'Not known until the interest and dividends of this return are known.'
        : required
          ? `Taxable interest or ordinary dividends are over ${usd(year.scheduleBOver)}.`
          : `Neither taxable interest nor ordinary dividends are over ${usd(year.scheduleBOver)}. Other reasons for Schedule B, such as a foreign account, are not checked.`,
  };
  const partB = (section: string): [SourceId, string] => ['schedule_b', section];
  function payers(line: 'schedule_b.1' | 'schedule_b.5', items: Items, prefix: string, a: typeof interest, instructions: string) {
    const indexes = items.ok ? items.indexes : [];
    const names = indexes.map((i) => f.text(`${prefix}[${i}].payer`, 'text'));
    sheet.put(line, {
      rule: 'Each payer and amount. An amount is rounded for display only: the total below is added from the exact amounts.',
      cite: [partB(`line ${line.slice(-1)}`), ['i_schedule_b', instructions]],
      facts: [...a.facts, ...indexes.map((i) => `${prefix}[${i}].payer`)],
      needs: [community, ...a.needs, ...names.map(needOf)],
      notAnAmount: 'A list of payers, not one amount.',
      value: () => 0,
      ...(a.known && !community
        ? { payers: indexes.map((i, n) => ({ payer: names[n]!.ok ? (names[n] as { value: string }).value : null, amount: toDollars(a.cents[n]!), facts: [`${prefix}[${i}].payer`, a.facts[n + 1]!].filter(f.has) })) }
        : {}),
    });
  }
  const interestSpec: LineSpec = {
    rule: `Taxable interest of all payers. ${TOTAL_ROUNDED}`,
    cite: [i1040('Line 2b'), ROUNDING],
    facts: interest.facts,
    needs: [community, ...interest.needs],
    assumes: count(banks) ? ['interest_boxes', ...split] : [],
    value: () => toDollars(sum(interest.cents)),
  };
  const ordinarySpec: LineSpec = {
    rule: `Ordinary dividends of all payers, 1099-DIV box 1a. ${TOTAL_ROUNDED}`,
    cite: [i1040('Line 3b'), ROUNDING],
    facts: ordinary.facts,
    needs: [community, ...ordinary.needs],
    assumes: count(funds) ? ['dividends_owned', ...split] : [],
    value: () => toDollars(sum(ordinary.cents)),
  };
  if (required) {
    payers('schedule_b.1', banks, 'income.interest', interest, 'Line 1');
    sheet.put('schedule_b.2', { ...interestSpec, cite: [partB('line 2'), ROUNDING] });
    sheet.put('schedule_b.3', {
      rule: 'No savings bond interest is recorded, so none is excluded.',
      cite: [['i_schedule_b', 'Line 3']],
      assumes: ['interest_boxes'],
      value: () => 0,
    });
    sheet.put('schedule_b.4', {
      rule: 'Line 2 minus line 3. Also entered on Form 1040, line 2b.',
      cite: [partB('line 4')],
      uses: ['schedule_b.2', 'schedule_b.3'],
      value: () => get('schedule_b.2') - get('schedule_b.3'),
    });
    payers('schedule_b.5', funds, 'income.dividends', ordinary, 'Line 5');
    sheet.put('schedule_b.6', { ...ordinarySpec, cite: [partB('line 6'), ROUNDING] });
    const foreign: Need = { id: 'foreign_accounts', text: 'Schedule B Part III must be answered: any foreign bank or securities account, or foreign trust, in 2026. The interview does not ask.', facts: [] };
    for (const line of ['schedule_b.7a', 'schedule_b.8'] as const) {
      sheet.put(line, {
        rule: `Part III is required because taxable interest or ordinary dividends are over ${usd(year.scheduleBOver)}.`,
        cite: [partB('Part III'), ['i_schedule_b', 'Part III. Foreign Accounts and Trusts']],
        needs: [foreign],
        value: () => 0,
      });
    }
  }

  // ---- Income ----

  put('1a', {
    rule: `Box 1 of every W-2. ${TOTAL_ROUNDED}`,
    cite: [i1040('Line 1a'), ROUNDING],
    facts: wages.facts,
    needs: [community, ...wages.needs],
    assumes: count(w2s) ? ['w2_kind', ...split] : [],
    value: () => toDollars(sum(wages.cents)),
  });
  /** A line that is zero because the client said there is no other income. */
  const noOther = (line: string, section: string, assumes: ConfirmationId[], more: Array<Need | null> = []) =>
    put(line, {
      rule: 'Zero: the answer on file is that there is no other income.',
      cite: [i1040(section)],
      facts: ['income.other_any'],
      needs: [community, otherIncome, ...more],
      assumes: [...assumes, ...split],
      value: () => 0,
    });
  for (const line of ['1b', '1c', '1d', '1e', '1f', '1g', '1h']) noOther(line, `Line ${line}`, ['other_wages']);
  total('1z', ['1a', '1b', '1c', '1d', '1e', '1f', '1g', '1h'], 'Lines 1a through 1h.');

  const noStatements = count(banks) === 0 && count(funds) === 0;
  put('2a', {
    rule: 'Zero: there is no interest or dividend statement and no other income. No other line here uses it.',
    cite: [i1040('Line 2a')],
    facts: ['income.interest_count', 'income.dividends_count', 'income.other_any'],
    needs: [
      community, otherIncome, needOf(banks), needOf(funds),
      !noStatements && { id: 'tax_exempt_interest', text: 'Tax-exempt interest (1099-INT box 8, 1099-DIV box 12) is not recorded. The interview does not ask. If a box is filled on an uploaded form, it is in the list of boxes not used on that document.', facts: [] },
    ],
    value: () => 0,
  });
  put('2b', required ? { rule: 'From Schedule B, line 4.', cite: [i1040('Line 2b'), partB('line 4')], uses: ['schedule_b.4'], value: () => get('schedule_b.4') } : interestSpec);
  const tooQualified = funds.ok && ordinary.known && qualified.known ? funds.indexes.filter((_, n) => qualified.cents[n]! > ordinary.cents[n]!) : [];
  put('3a', {
    rule: `Qualified dividends of all payers, 1099-DIV box 1b. ${TOTAL_ROUNDED}`,
    cite: [i1040('Line 3a'), ROUNDING],
    facts: [...qualified.facts, ...(ordinary.facts.slice(1))],
    needs: [
      community, ...qualified.needs, ...ordinary.needs,
      ...tooQualified.map((i): Need => ({
        id: `qualified_over_ordinary:${i}`,
        text: `Dividends (item ${i + 1}): the qualified dividends are more than the ordinary dividends, which include them. One of the two is wrong.`,
        facts: [`income.dividends[${i}].ordinary`, `income.dividends[${i}].qualified`],
      })),
    ],
    assumes: count(funds) ? ['holding_period', 'dividends_owned', ...split] : [],
    value: () => toDollars(sum(qualified.cents)),
  });
  put('3b', required ? { rule: 'From Schedule B, line 6.', cite: [i1040('Line 3b'), partB('line 6')], uses: ['schedule_b.6'], value: () => get('schedule_b.6') } : ordinarySpec);
  noOther('4b', 'Lines 4a and 4b', ['other_income']);
  noOther('5b', 'Lines 5a and 5b', ['other_income']);
  noOther('6b', 'Lines 6a and 6b', ['other_income']);
  noOther('7a', 'Line 7a', count(funds) === 0 ? [] : ['capital_gain_distributions'], [needOf(funds)]);
  noOther('8', 'Schedule 1, Part I', ['other_income']);
  total('9', ['1z', '2b', '3b', '4b', '5b', '6b', '7a', '8'], 'Lines 1z, 2b, 3b, 4b, 5b, 6b, 7a and 8.');
  put('10', {
    rule: 'Zero: no adjustments are recorded.',
    cite: [i1040('Line 10')],
    needs: [otherIncome],
    assumes: ['adjustments'],
    value: () => 0,
  });
  put('11a', { rule: 'Line 9 minus line 10.', cite: [form('line 11a')], uses: L('9', '10'), value: () => value('9') - value('10') });
  put('11b', { rule: 'The amount of line 11a.', cite: [form('line 11b')], uses: L('11a'), value: () => value('11a') });

  // ---- Deductions and taxable income ----

  // Someone who can be claimed still gets the full amount with enough earned income (worksheet lines 2 to 4a).
  const earned = known('1z');
  const dependentMatters = !status.ok || earned === null || earned + year.dependentEarnedIncomePlus < year.standardDeduction[status.value];
  put('12e', {
    rule: 'The standard deduction for the filing status.',
    cite: [form('page 2, Standard deduction for'), i1040('Line 12e'), ['rp2025_32', 'section 4.14(1)']],
    facts: ['filing.status', 'deductions.wants_to_itemize'],
    uses: dependentMatters ? [] : L('1z'),
    needs: [
      statusNeed,
      unlessNo(answers.itemize, 'itemize', 'The client wants to itemize. The amounts for Schedule A are needed, and the engine does not compute it yet.', 'deductions.wants_to_itemize'),
    ],
    assumes: ['age_or_blind', 'resident_all_year', ...(dependentMatters ? (['claimed_as_dependent'] as const) : [])],
    value: () => year.standardDeduction[filing()],
  });
  put('12f', { rule: 'Zero: no cash gifts to charity are recorded.', cite: [i1040('Line 12f')], assumes: ['charity'], value: () => 0 });
  put('13a', { rule: 'Zero: no Schedule 1-A deduction is recorded.', cite: [i1040('Line 13a')], assumes: ['schedule_1a'], value: () => 0 });
  put('13b', {
    rule: 'Zero: there is no business income.',
    cite: [i1040('Line 13b')],
    facts: ['income.other_any', 'income.dividends_count'],
    needs: [otherIncome, needOf(funds)],
    assumes: count(funds) === 0 ? [] : ['reit_dividends'],
    value: () => 0,
  });
  total('14', ['12e', '12f', '13a', '13b'], 'Lines 12e, 12f, 13a and 13b.');
  put('15', { rule: 'Line 11b minus line 14, but not less than zero.', cite: [form('line 15')], uses: L('11b', '14'), value: () => Math.max(0, value('11b') - value('14')) });

  // ---- Tax ----

  const parts = [known('2b'), known('3b'), known('7a')];
  const investments = parts.every((n) => n !== null) ? sum(parts as number[]) : null;
  const withDividends = (known('3a') ?? 0) > 0;
  const inTable = (known('15') ?? 0) < year.taxTableBelow;
  put('16', {
    rule: withDividends
      ? 'Qualified Dividends and Capital Gain Tax Worksheet. The result is rounded to whole dollars once, at the end.'
      : inTable
        ? `Tax Table, for taxable income under ${usd(year.taxTableBelow)}.`
        : `Tax Computation Worksheet, for taxable income of ${usd(year.taxTableBelow)} or more. The result is rounded to whole dollars.`,
    cite: [i1040('Line 16'), ...(withDividends ? [i1040('Qualified Dividends and Capital Gain Tax Worksheet')] : []), ['tables', withDividends ? 'Tax Table and Tax Computation Worksheet' : inTable ? 'Tax Table' : 'Tax Computation Worksheet'], ['rp2025_32', 'sections 4.01 and 4.03']],
    facts: ['filing.status'],
    uses: L('15', '3a', '7a', '2b', '3b'),
    needs: [statusNeed],
    // Form 8615 is not used on a joint return.
    assumes: !joint && investments !== null && investments > year.childUnearnedIncomeOver ? ['child_tax_on_investments'] : [],
    value: () => toDollars(withDividends ? qualifiedDividendsTax(year, filing(), value('15'), value('3a'), value('7a')) : ordinaryTax(year, filing(), value('15'))),
  });

  const amtPossible = (() => {
    const [agi, deductions, standard, senior, regular] = ['11b', '14', '12e', '13a', '16'].map(known);
    if (agi == null || deductions == null || standard == null || senior == null || regular == null || statusNeed) return false;
    return toDollars(tentativeMinimumTaxAtMost(year, filing(), agi - (deductions - senior) + standard)) > regular;
  })();
  put('17', {
    rule: 'Zero: even without the lower rates on dividends, the tentative minimum tax is not more than line 16, so there is no alternative minimum tax. Nothing else for Schedule 2, Part I, is recorded.',
    cite: [['f6251', 'lines 1a to 11'], i1040('Schedule 2, lines 1a to 2'), ['rp2025_32', 'section 4.10']],
    facts: ['filing.status'],
    uses: L('11b', '14', '12e', '13a', '16'),
    needs: [statusNeed, amtPossible && { id: 'form_6251', text: 'The alternative minimum tax may apply. Form 6251 is needed.', facts: [] }],
    assumes: ['other_tax'],
    value: () => 0,
  });
  total('18', ['16', '17'], 'Lines 16 and 17.');
  put('19', {
    rule: 'Zero: the answer on file is that nobody qualifies as a dependent.',
    cite: [i1040('Line 19')],
    facts: ['dependents.any'],
    needs: [dependents],
    value: () => 0,
  });
  put('20', {
    rule: 'Zero: no Schedule 3 credit is recorded.',
    cite: [i1040('Schedule 3, Part I')],
    needs: [dependents],
    assumes: ['nonrefundable_credits'],
    value: () => 0,
  });
  total('21', ['19', '20'], 'Lines 19 and 20.');
  put('22', { rule: 'Line 18 minus line 21, but not less than zero.', cite: [form('line 22')], uses: L('18', '21'), value: () => Math.max(0, value('18') - value('21')) });

  const medicareLimit = status.ok ? year.additionalMedicareOver[status.value] : Infinity;
  const investmentLimit = status.ok ? year.netInvestmentIncomeOver[status.value] : Infinity;
  const overMedicare: Need = { id: 'form_8959', text: 'Wages are over the limit for Additional Medicare Tax. Medicare wages and tax (W-2 boxes 5 and 6) are needed for Form 8959.', facts: wages.facts };
  const investmentTax = investments !== null && investments > 0 && (known('11b') ?? 0) > investmentLimit;
  put('23', {
    rule: 'Zero: wages and adjusted gross income are not over the limits for Additional Medicare Tax and Net Investment Income Tax, or there is no investment income, and nothing else for Schedule 2, Part II, is recorded.',
    cite: [i1040('Schedule 2, lines 6 and 17b')],
    facts: ['filing.status', 'income.other_any'],
    uses: L('1z', '2b', '3b', '7a', '11b'),
    needs: [
      statusNeed, otherIncome,
      (earned ?? 0) > medicareLimit && overMedicare,
      investmentTax && { id: 'form_8960', text: 'The Net Investment Income Tax applies to the interest and dividends. Form 8960 is needed.', facts: [] },
    ],
    assumes: ['schedule_2_taxes', ...(earned === 0 ? [] : (['medicare_wages'] as const))],
    value: () => 0,
  });
  total('24a', ['22', '23'], 'Lines 22 and 23.');
  put('24b', { rule: 'Zero: the answer on file is that there is no other income, so no farmland was sold.', cite: [i1040('Line 24b')], facts: ['income.other_any'], needs: [otherIncome], value: () => 0 });
  total('24c', ['24a', '24b'], 'Lines 24a and 24b.');

  // ---- Payments ----

  put('25a', {
    rule: `Box 2 of every W-2. ${TOTAL_ROUNDED}`,
    cite: [i1040('Line 25a'), ROUNDING],
    facts: withheld.facts,
    needs: [community, ...withheld.needs],
    assumes: count(w2s) ? split : [],
    value: () => toDollars(sum(withheld.cents)),
  });
  put('25b', {
    rule: 'Zero: no tax withheld on a 1099 is recorded.',
    cite: [i1040('Line 25b')],
    facts: ['income.other_any', 'income.interest_count', 'income.dividends_count'],
    needs: [community, otherIncome, needOf(banks), needOf(funds)],
    assumes: noStatements ? [] : ['withholding_1099'],
    value: () => 0,
  });
  put('25c', {
    rule: 'Zero: no other withholding is recorded.',
    cite: [i1040('Line 25c'), i1040('Schedule 2, line 17b')],
    facts: ['income.other_any', ...wages.facts],
    needs: [community, otherIncome, ...wages.needs, wages.cents.some((c) => c > year.employerMedicareWithholdingOver * 100) && overMedicare],
    assumes: sum(wages.cents) > 0 ? ['medicare_wages'] : [],
    value: () => 0,
  });
  total('25d', ['25a', '25b', '25c'], 'Lines 25a through 25c.');
  put('26', {
    rule: 'Zero: the answer on file is that there were no estimated tax payments.',
    cite: [i1040('Line 26')],
    facts: ['payments.estimated_any'],
    needs: [unlessNo(answers.estimated, 'estimated_payments', 'The client made estimated tax payments. Their dates and amounts are needed.', 'payments.estimated_any')],
    assumes: ['applied_from_2025'],
    value: () => 0,
  });

  const { noChild, threeChildren, investmentIncomeOver } = year.earnedIncomeCredit;
  const kind = joint ? 'joint' : 'other';
  const agi = known('11b');
  const noCredit = ((): { why: string; anyStatus?: true; childless?: true } | null => {
    if (earned === 0) return { why: 'Zero: there is no earned income.', anyStatus: true };
    if (investments !== null && investments > investmentIncomeOver) return { why: `Zero: investment income is over ${usd(investmentIncomeOver)}.`, anyStatus: true };
    if (agi !== null && agi >= threeChildren[kind]) return { why: `Zero: adjusted gross income is not less than ${usd(threeChildren[kind])}, the limit with three or more children.` };
    if (agi !== null && agi >= noChild[kind] && !dependents) return { why: `Zero: adjusted gross income is not less than ${usd(noChild[kind])}, the limit without a qualifying child.`, childless: true };
    return null;
  })();
  put('27a', {
    rule: noCredit?.why ?? '',
    cite: [i1040('Lines 27a, 27b, and 27c, Steps 1, 2 and 5'), ['rp2025_32', 'section 4.06']],
    facts: ['filing.status', 'dependents.any'],
    uses: earned === 0 ? L('1z') : L('1z', '2b', '3b', '7a', '11b'),
    needs: [
      !noCredit?.anyStatus && statusNeed,
      !noCredit && dependents,
      !noCredit && agi !== null && { id: 'earned_income_credit', text: 'The income is low enough for the earned income credit. The client\'s age (and the spouse\'s), whether someone can claim them, where they lived and any child who lived with them are needed.', facts: [] },
    ],
    assumes: noCredit?.childless ? ['eic_child'] : [],
    value: () => 0,
  });
  put('28', { rule: 'Zero: the answer on file is that nobody qualifies as a dependent.', cite: [i1040('Line 28')], facts: ['dependents.any'], needs: [dependents], value: () => 0 });
  for (const line of ['29', '30']) {
    put(line, { rule: 'Zero: nothing for this credit is recorded.', cite: [i1040(`Line ${line}`)], needs: [dependents], assumes: ['refundable_credits'], value: () => 0 });
  }
  const manyEmployers = (count(w2s) ?? 0) > 1 && sum(wages.cents) > year.socialSecurityWageBase * 100;
  put('31', {
    rule: 'Zero: no other payment is recorded.',
    cite: [i1040('Schedule 3, Part II, line 11')],
    facts: ['filing.status', ...wages.facts],
    needs: [
      ...wages.needs, manyEmployers && !status.ok && status.need,
      manyEmployers && status.ok && !joint && {
        id: 'excess_social_security',
        text: `Several employers and wages over ${usd(year.socialSecurityWageBase)}: too much social security tax may have been withheld. W-2 boxes 3 and 4 are needed.`,
        facts: wages.facts,
      },
    ],
    assumes: ['schedule_3_payments', ...((count(w2s) ?? 0) > 1 ? (['excess_social_security'] as const) : [])],
    value: () => 0,
  });
  total('32a', ['27a', '28', '29', '30', '31'], 'Lines 27a, 28, 29, 30 and 31.');
  put('32b', { rule: 'Zero: Schedule 3-A is only for amounts on lines 27a, 28, 29 or 30.', cite: [i1040('Schedule 3-A, General Instructions')], uses: L('27a', '28', '29', '30'), value: () => 0 });
  put('32c', { rule: 'Line 32a minus line 32b.', cite: [form('line 32c')], uses: L('32a', '32b'), value: () => value('32a') - value('32b') });
  total('33', ['25d', '26', '32c'], 'Lines 25d, 26 and 32c.');

  // ---- Refund or amount owed ----

  put('34', { rule: 'Line 33 minus line 24c, if line 33 is more. Otherwise zero.', cite: [form('line 34')], uses: L('33', '24c'), value: () => Math.max(0, value('33') - value('24c')) });

  const { lessThan, percentOfTax } = year.penalty;
  const penaltyLines = ['24a', '25d', '27a', '28', '29', '30'];
  const [totalTax, withholding, ...credits] = penaltyLines.map(known);
  const penaltyPossible = (() => {
    if (totalTax == null || withholding == null || credits.some((c) => c === null)) return false;
    const taxShown = totalTax - sum(credits as number[]);
    return taxShown - withholding >= lessThan && withholding * 100 < taxShown * percentOfTax;
  })();
  put('38', {
    rule: `Zero: the tax not covered by withholding is less than ${usd(lessThan)}, or withholding covers at least ${percentOfTax}% of the tax.`,
    cite: [['f2210', 'lines 4 to 9'], i1040('Line 38')],
    uses: L(...penaltyLines),
    needs: [penaltyPossible && { id: 'form_2210', text: 'An estimated tax penalty may apply. The tax and adjusted gross income of the 2025 return are needed for Form 2210.', facts: [] }],
    value: () => 0,
  });

  const refund = known('34');
  put('36', {
    rule: refund === 0 ? 'Zero: nothing is overpaid.' : 'Zero: no request to apply the overpayment to 2027 is recorded.',
    cite: [i1040('Line 36')],
    uses: L('34'),
    assumes: refund === 0 ? [] : ['apply_to_2027'],
    value: () => 0,
  });
  put('35a', {
    rule: refund === 0 ? 'Zero: nothing is overpaid.' : 'Line 34 minus lines 36 and 38.',
    cite: [i1040('Line 38, Figuring the Penalty'), form('line 35a')],
    uses: refund === 0 ? L('34', '36') : L('34', '36', '38'),
    value: () => (refund === 0 ? 0 : value('34') - value('36') - value('38')),
  });
  put('37', {
    rule: `Line 24c minus line 33, if line 24c is more. Otherwise zero.${penaltyPossible ? ' Before any penalty on line 38, which may stay blank.' : ' Includes line 38.'}`,
    cite: [form('line 37'), i1040('Amount You Owe'), i1040('Line 38')],
    uses: penaltyPossible ? L('24c', '33') : L('24c', '33', '38'),
    assumes: penaltyPossible ? ['penalty_left_blank'] : [],
    value: () => Math.max(0, value('24c') - value('33')) + (penaltyPossible ? 0 : value('38')),
  });

  // ---- The result ----

  const order = Object.keys(year.labels);
  const lines = sheet.lines().sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const asked = confirmations(year);
  const toConfirm = (Object.keys(asked) as ConfirmationId[])
    .map((id) => ({ id, ...asked[id], lines: lines.filter((l) => l.assumptions.includes(id)).map((l) => l.id) }))
    .filter((c) => c.assumed === null || c.lines.length > 0);
  return {
    taxYear: year.taxYear,
    rules: year.version,
    status: known('34') !== null && known('37') !== null ? 'to_confirm' : 'incomplete',
    scheduleB,
    lines,
    needs: sheet.needs(),
    toConfirm,
    // Nothing is certain from these facts alone. Every credit and deduction left out above also
    // depends on something the interview does not ask, so each is a question in toConfirm instead.
    suggestions: [],
    notCovered: NOT_COVERED,
    factsUsed: f.used(lines.flatMap((l) => l.facts)),
    sources: (Object.keys(year.sources) as SourceId[]).map((id) => ({ id, ...year.sources[id] })),
  };
}
