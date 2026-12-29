import type { YearRules } from './years/2026.ts';

const usd = (n: number) => `$${n.toLocaleString('en-US')}`;

type Confirmation = { question: string; assumed: string | null; ifWrong: string };

/**
 * What the law asks about and the interview does not. A line may rest on one of these assumptions
 * only while nothing the client recorded points the other way: as soon as a fact does, the line has
 * no value instead. The ones without an assumption are for the CPA to answer, and change no line.
 */
export const confirmations = (y: YearRules) =>
  ({
    // ---- Income ----
    w2_kind: {
      question: 'Is every W-2 an ordinary one: no statutory employee (box 13), no nonqualified plan or section 457 pension in box 1, no wages earned in prison?',
      assumed: 'All of box 1 on every W-2 belongs on line 1a.',
      ifWrong: 'The amount moves to Schedule C or Schedule 1, and the tax can change either way.',
    },
    other_wages: {
      question: 'Were there unreported or allocated tips (W-2 box 8), dependent care benefits (box 10), employer adoption benefits, Medicaid waiver payments, household wages or wages without a W-2?',
      assumed: 'None. The client said there is no other income, but the question does not name these.',
      ifWrong: 'Income and tax go up.',
    },
    community_property: {
      question: 'Does community property law split any income with a spouse or a registered domestic partner?',
      assumed: 'No: all recorded income and withholding belongs to this return.',
      ifWrong: 'Income and withholding are divided differently, and the tax can change either way.',
    },
    interest_boxes: {
      question: 'Do the interest statements show savings bond or Treasury interest (1099-INT box 3), original issue discount, seller-financed mortgage interest, or interest that belongs to someone else?',
      assumed: 'No: the interest recorded from box 1 is all taxable interest, with nothing to add or subtract.',
      ifWrong: 'Taxable interest changes, usually up.',
    },
    dividends_owned: {
      question: 'Do all recorded dividends belong to the client, with none received as a nominee?',
      assumed: 'Yes.',
      ifWrong: 'Income and tax go down.',
    },
    holding_period: {
      question: 'Were the shares held long enough for the dividends in 1099-DIV box 1b to be qualified (usually at least 61 days around the ex-dividend date)?',
      assumed: 'Yes: all of box 1b is qualified.',
      ifWrong: 'The tax goes up.',
    },
    other_income: {
      question: 'Was there any Social Security, IRA or pension payment (rollovers included), state tax refund, alimony, prize, cancelled debt or other income?',
      assumed: 'None. The client said there is no other income, but the question does not name all of these.',
      ifWrong: 'Income and tax usually go up.',
    },
    capital_gain_distributions: {
      question: 'Does any 1099-DIV show capital gain distributions (box 2a)?',
      assumed: 'No. The interview does not ask, and this service does not see the boxes that were found on a form but not used. Check that list on the document.',
      ifWrong: 'Income and tax go up.',
    },
    adjustments: {
      question: 'Are there adjustments to income: student loan interest, IRA or HSA contributions, educator expenses, an early withdrawal penalty (1099-INT box 2)?',
      assumed: 'None.',
      ifWrong: 'The tax goes down.',
    },
    // ---- Deductions ----
    age_or_blind: {
      question: 'Was the client, or the spouse on a joint return, born before January 2, 1962, or blind at the end of 2026?',
      assumed: 'No: there is no additional standard deduction. The date of birth is in the vault, which this service cannot read.',
      ifWrong: 'The standard deduction is higher and the tax goes down.',
    },
    claimed_as_dependent: {
      question: 'Can someone else claim the client, or the spouse on a joint return, as a dependent?',
      assumed: 'No: the full standard deduction applies.',
      ifWrong: 'With this little earned income the standard deduction is lower, and the tax goes up.',
    },
    resident_all_year: {
      question: 'Was the client, and the spouse on a joint return, a U.S. citizen or resident for all of 2026, without a net qualified disaster loss?',
      assumed: 'Yes to both: the regular standard deduction applies.',
      ifWrong: 'A dual-status alien has no standard deduction, and the tax goes up. A disaster loss lowers it.',
    },
    charity: {
      question: `Did the client give cash to charity in 2026 (up to $1,000 is deductible without itemizing, $2,000 on a joint return)?`,
      assumed: 'No gifts.',
      ifWrong: 'The tax goes down.',
    },
    schedule_1a: {
      question: 'Is there a Schedule 1-A deduction: qualified tips (W-2 box 12 code TP), qualified overtime (code TT), car loan interest, or the deduction for people 65 and older?',
      assumed: 'None.',
      ifWrong: 'The tax goes down.',
    },
    reit_dividends: {
      question: 'Does any 1099-DIV show section 199A dividends (box 5)?',
      assumed: 'No: there is no qualified business income deduction.',
      ifWrong: 'The tax goes down.',
    },
    // ---- Tax and credits ----
    child_tax_on_investments: {
      question: `Is the client under 18, or a student under 24, with a living parent? Form 8615 then applies to investment income over ${usd(y.childUnearnedIncomeOver)}.`,
      assumed: 'No: the tax is figured at the client\'s own rates.',
      ifWrong: 'The tax usually goes up.',
    },
    other_tax: {
      question: 'Did anyone have Marketplace health insurance with advance payments (Form 1095-A), a clean vehicle credit to repay, private activity bond interest, stock options or another item for the alternative minimum tax?',
      assumed: 'None.',
      ifWrong: 'The tax goes up.',
    },
    nonrefundable_credits: {
      question: 'Is there a Schedule 3 credit: foreign tax (1099-DIV box 7), education, retirement savings, child or dependent care, energy or another one?',
      assumed: 'None.',
      ifWrong: 'The tax goes down.',
    },
    medicare_wages: {
      question: `Are the Medicare wages (W-2 box 5) also no more than ${usd(y.additionalMedicareOver.single)} in total, or ${usd(y.additionalMedicareOver.married_filing_jointly)} on a joint return, and no more than ${usd(y.additionalMedicareOver.single)} on every single W-2? They are often higher than box 1, for example with 401(k) deferrals.`,
      assumed: 'Yes: no Additional Medicare Tax is owed or was withheld. Box 5 is not recorded.',
      ifWrong: 'The tax goes up. Any Additional Medicare Tax withheld counts as a payment.',
    },
    schedule_2_taxes: {
      question: 'Is another Schedule 2 tax due: household employees, tax on early retirement or HSA distributions, uncollected tax on tips (W-2 box 12 codes A, B, M or N)?',
      assumed: 'None.',
      ifWrong: 'The total tax goes up.',
    },
    // ---- Payments ----
    withholding_1099: {
      question: 'Do the 1099 forms show federal income tax withheld (box 4)?',
      assumed: 'No.',
      ifWrong: 'The refund goes up, or the amount owed goes down.',
    },
    applied_from_2025: {
      question: 'Was part of the 2025 refund applied to 2026?',
      assumed: 'No. The client said there were no estimated payments, but the question does not name this.',
      ifWrong: 'The refund goes up, or the amount owed goes down.',
    },
    eic_child: {
      question: 'Did a child live with the client for more than half of 2026, even one claimed by someone else?',
      assumed: 'No: the client said nobody qualifies as a dependent.',
      ifWrong: 'The client may qualify for the earned income credit.',
    },
    refundable_credits: {
      question: 'Did the client pay for college, or adopt a child?',
      assumed: 'No: no refundable education or adoption credit.',
      ifWrong: 'The refund may go up, or the amount owed may go down.',
    },
    schedule_3_payments: {
      question: 'Is there a premium tax credit to claim, a payment made with an extension request, or another Schedule 3 payment?',
      assumed: 'None.',
      ifWrong: 'The refund goes up, or the amount owed goes down.',
    },
    excess_social_security: {
      question: `Did one person have several employers and more than ${usd(y.socialSecurityWageBase)} of social security wages (W-2 box 3) in total? Box 3 is often higher than box 1, and the W-2 answers do not say whose each one is.`,
      assumed: 'No: no excess social security tax was withheld.',
      ifWrong: 'The refund goes up, or the amount owed goes down.',
    },
    apply_to_2027: {
      question: 'Does the client want part of the refund applied to 2027 estimated tax?',
      assumed: 'No: all of it is refunded.',
      ifWrong: 'The amount refunded goes down.',
    },
    penalty_left_blank: {
      question: 'Should line 38 stay blank, so that the IRS figures any estimated tax penalty and sends a bill?',
      assumed: 'Yes, as the instructions for line 38 allow. Line 37 is the amount before any penalty.',
      ifWrong: 'Any penalty figured on Form 2210 is added to line 37.',
    },
    // ---- For the CPA to answer. No line rests on these. ----
    schedule_b_other: {
      question: `Does another reason require Schedule B: a foreign account or trust, a seller-financed mortgage, nominee or accrued interest, or the savings bond exclusion? It is checked only against the ${usd(y.scheduleBOver)} limit.`,
      assumed: null,
      ifWrong: 'Schedule B is required at any amount.',
    },
    digital_assets: {
      question: 'Did the client receive, sell or exchange a digital asset in 2026? Form 1040 needs a yes or no.',
      assumed: null,
      ifWrong: 'A yes usually means more income to report.',
    },
    citizenship: {
      question: 'Is the client, and the spouse on a joint return, a U.S. citizen, a U.S. national or an alien authorized to work in the U.S.? Form 1040 now asks.',
      assumed: null,
      ifWrong: 'It can affect refundable credits.',
    },
    page_1_other: {
      question: 'What about the other boxes on page 1: main home in the U.S. for more than half of 2026, Presidential Election Campaign, Identity Protection PIN, a death in 2026?',
      assumed: null,
      ifWrong: 'No effect on the lines computed here.',
    },
    unread_boxes: {
      question: 'Are there boxes on the uploaded forms that were listed as "on the form, not read"? They are not in these numbers, and nothing here was checked against them. The same goes for files still waiting for a decision and forms that were not recognized.',
      assumed: null,
      ifWrong: 'It depends on the box or the form.',
    },
  }) satisfies Record<string, Confirmation>;

export type ConfirmationId = keyof ReturnType<typeof confirmations>;

/** What the engine does not fill in at all. */
export const NOT_COVERED = [
  'Form 1040 page 1 above the Income section: names, address, filing status box, digital assets, work authorization and dependents.',
  'Form 1040 line 1i, the election to count nontaxable combat pay for the earned income credit.',
  'Form 1040 lines 4a, 5a and 6a (gross amounts of retirement and social security payments) and the check boxes on lines 3c to 7b, 12a to 12d, 16 and 27b to 27c.',
  'Form 1040 lines 35b to 35d (refund account), which come from the vault.',
  'Schedules 1, 1-A, 2, 3, 3-A and 8812, and every form behind them.',
];
