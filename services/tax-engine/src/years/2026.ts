import type { interview, tax } from '@cpagent/contracts';

/**
 * Tax year 2026: every amount, threshold, line number and label the engine uses, with its source.
 * Amounts are whole dollars. A new year gets its own module; this one changes only when the IRS
 * publishes a newer version of a source below.
 *
 * Read on 2026-12-29. The 2026 Form 1040, Schedule B and tax tables were final. The 2026
 * instructions for Form 1040 were still a draft: compare them again when they are final.
 */

export type FilingStatus = (typeof interview.FILING_STATUSES)[number];
type ByStatus = Record<FilingStatus, number>;

const byStatus = (single: number, joint: number, separate: number, head: number, survivor = joint): ByStatus => ({
  single,
  married_filing_jointly: joint,
  married_filing_separately: separate,
  head_of_household: head,
  qualifying_surviving_spouse: survivor,
});

const SOURCES = {
  f1040: { title: 'Form 1040 (2026)', url: 'https://www.irs.gov/pub/irs-pdf/f1040.pdf', status: 'final', dated: '2026-11-17' },
  i1040: { title: 'Instructions for Form 1040 (2026), draft', url: 'https://www.irs.gov/pub/irs-dft/i1040gi--dft.pdf', status: 'draft', dated: '2026-11-24' },
  tables: { title: 'Publication 1040, Tax and Earned Income Credit Tables (2026)', url: 'https://www.irs.gov/pub/irs-pdf/i1040tt.pdf', status: 'final', dated: '2026-12-01' },
  schedule_b: { title: 'Schedule B (Form 1040) (2026)', url: 'https://www.irs.gov/pub/irs-pdf/f1040sb.pdf', status: 'final', dated: '2026-06-09' },
  i_schedule_b: { title: 'Instructions for Schedule B (Form 1040) (2026)', url: 'https://www.irs.gov/pub/irs-pdf/i1040sb.pdf', status: 'final', dated: '2026-11-06' },
  rp2025_32: { title: 'Rev. Proc. 2025-32', url: 'https://www.irs.gov/pub/irs-drop/rp-25-32.pdf', status: 'final', dated: '2025-10-17' },
  f6251: { title: 'Form 6251 (2026)', url: 'https://www.irs.gov/pub/irs-pdf/f6251.pdf', status: 'final', dated: '2026-05-26' },
  f2210: { title: 'Form 2210 (2026), draft', url: 'https://www.irs.gov/pub/irs-dft/f2210--dft.pdf', status: 'draft', dated: '2026-04-16' },
} as const satisfies Record<string, Omit<tax.TaxSource, 'id'>>;

export type SourceId = keyof typeof SOURCES;

export const YEAR_2026 = {
  taxYear: 2026,
  /** Change this whenever anything in this module or in the rules changes a result. */
  version: '2026.1',
  sources: SOURCES,

  /** Upper end of each bracket in dollars, and its rate in percent. Rev. Proc. 2025-32 section 4.01, tables 1 to 4. */
  rates: [10, 12, 22, 24, 32, 35, 37],
  brackets: {
    single: [12_400, 50_400, 105_700, 201_775, 256_225, 640_600],
    married_filing_jointly: [24_800, 100_800, 211_400, 403_550, 512_450, 768_700],
    qualifying_surviving_spouse: [24_800, 100_800, 211_400, 403_550, 512_450, 768_700],
    married_filing_separately: [12_400, 50_400, 105_700, 201_775, 256_225, 384_350],
    head_of_household: [17_700, 67_450, 105_700, 201_750, 256_200, 640_600],
  } satisfies Record<FilingStatus, number[]>,

  /** Below this taxable income the Tax Table must be used. Form 1040 instructions, line 16. */
  taxTableBelow: 100_000,
  /**
   * The rows of the Tax Table in Publication 1040: [from, width]. The tax of a row is the tax on its
   * middle, rounded to whole dollars. The test compares this with all 2,062 published rows.
   */
  taxTableRows: [[0, 5], [5, 10], [25, 25], [3_000, 50]],

  /** Qualified Dividends and Capital Gain Tax Worksheet, lines 6 and 13. Also Rev. Proc. 2025-32 section 4.03. */
  zeroRateUpTo: byStatus(49_450, 98_900, 49_450, 66_200),
  fifteenRateUpTo: byStatus(545_500, 613_700, 306_850, 579_600),

  /** Form 1040 page 2. Also Rev. Proc. 2025-32 section 4.14(1). */
  standardDeduction: byStatus(16_100, 32_200, 16_100, 24_150),
  /** Standard Deduction Worksheet for Dependents, line 2. Also Rev. Proc. 2025-32 section 4.14(2). */
  dependentEarnedIncomePlus: 450,

  /** Schedule B is required over this much taxable interest or ordinary dividends. */
  scheduleBOver: 1_500,
  /** Form 8615 may apply over this much unearned income. Form 1040 instructions, line 16. */
  childUnearnedIncomeOver: 2_700,

  /** Form 6251, lines 5 and 7. Also Rev. Proc. 2025-32 section 4.10. */
  amt: {
    exemption: byStatus(90_100, 140_200, 70_100, 90_100),
    phaseOutOver: byStatus(500_000, 1_000_000, 500_000, 500_000),
    upperRateOver: byStatus(244_500, 244_500, 122_250, 244_500),
  },

  /** Schedule 2 lines 17b and 6. Form 1040 instructions. */
  additionalMedicareOver: byStatus(200_000, 250_000, 125_000, 200_000, 200_000),
  netInvestmentIncomeOver: byStatus(200_000, 250_000, 125_000, 200_000),
  /** An employer that paid more than this may have withheld Additional Medicare Tax. Form 1040 instructions, Schedule 2 line 17b. */
  employerMedicareWithholdingOver: 200_000,

  /** Form 1040 instructions, lines 27a to 27c, steps 1, 2 and 5. Also Rev. Proc. 2025-32 section 4.06. */
  earnedIncomeCredit: {
    investmentIncomeOver: 12_200,
    /** No credit at or above these, without a qualifying child and with three or more. */
    noChild: { joint: 26_820, other: 19_540 },
    threeChildren: { joint: 70_244, other: 62_974 },
  },

  /** Form 1040 instructions, Schedule 3 line 11. */
  socialSecurityWageBase: 184_500,

  /** Form 2210, lines 4 to 7 and 9. */
  penalty: { lessThan: 1_000, percentOfTax: 90 },

  /** Form 1040 instructions, Community Property States. */
  communityPropertyStates: ['AZ', 'CA', 'ID', 'LA', 'NV', 'NM', 'TX', 'WA', 'WI'],
  domesticPartnerStates: ['CA', 'NV', 'WA'],

  labels: {
    '1040.1a': 'Total amount from Form(s) W-2, box 1',
    '1040.1b': 'Household employee wages not reported on Form(s) W-2',
    '1040.1c': 'Tip income not reported on line 1a',
    '1040.1d': 'Medicaid waiver payments not reported on Form(s) W-2',
    '1040.1e': 'Taxable dependent care benefits from Form 2441, line 26',
    '1040.1f': 'Employer-provided adoption benefits from Form 8839, line 31',
    '1040.1g': 'Wages from Form 8919, line 6',
    '1040.1h': 'Other earned income',
    '1040.1z': 'Add lines 1a through 1h',
    '1040.2a': 'Tax-exempt interest',
    '1040.2b': 'Taxable interest',
    '1040.3a': 'Qualified dividends',
    '1040.3b': 'Ordinary dividends',
    '1040.4b': 'IRA distributions, taxable amount',
    '1040.5b': 'Pensions and annuities, taxable amount',
    '1040.6b': 'Social security benefits, taxable amount',
    '1040.7a': 'Capital gain or (loss)',
    '1040.8': 'Additional income from Schedule 1, line 10',
    '1040.9': 'Total income',
    '1040.10': 'Adjustments to income from Schedule 1, line 26',
    '1040.11a': 'Adjusted gross income',
    '1040.11b': 'Amount from line 11a (adjusted gross income)',
    '1040.12e': 'Standard deduction or itemized deductions',
    '1040.12f': 'Charitable contribution deduction for non-itemizers',
    '1040.13a': 'Additional deductions from Schedule 1-A, line 44',
    '1040.13b': 'Qualified business income deduction',
    '1040.14': 'Add lines 12e, 12f, 13a, and 13b',
    '1040.15': 'Taxable income',
    '1040.16': 'Tax',
    '1040.17': 'Amount from Schedule 2, line 3',
    '1040.18': 'Add lines 16 and 17',
    '1040.19': 'Child tax credit or credit for other dependents from Schedule 8812',
    '1040.20': 'Amount from Schedule 3, line 8',
    '1040.21': 'Add lines 19 and 20',
    '1040.22': 'Subtract line 21 from line 18',
    '1040.23': 'Additional taxes, including self-employment tax, from Schedule 2, line 21',
    '1040.24a': 'Total tax',
    '1040.24b': 'Amount from Form 1062, line 15',
    '1040.24c': 'Add lines 24a and 24b',
    '1040.25a': 'Federal income tax withheld from Form(s) W-2',
    '1040.25b': 'Federal income tax withheld from Form(s) 1099',
    '1040.25c': 'Federal income tax withheld from other forms',
    '1040.25d': 'Add lines 25a through 25c',
    '1040.26': '2026 estimated tax payments and amount applied from 2025 return',
    '1040.27a': 'Earned income credit (EIC)',
    '1040.28': 'Additional child tax credit (ACTC) from Schedule 8812',
    '1040.29': 'Refundable American opportunity credit from Form 8863, line 8',
    '1040.30': 'Refundable adoption credit from Form 8839, line 13',
    '1040.31': 'Amount from Schedule 3, line 15',
    '1040.32a': 'Add lines 27a, 28, 29, 30, and 31',
    '1040.32b': 'Amount from Schedule 3-A',
    '1040.32c': 'Subtract line 32b from line 32a',
    '1040.33': 'Total payments',
    '1040.34': 'Amount overpaid',
    '1040.35a': 'Amount of line 34 to be refunded',
    '1040.36': 'Amount of line 34 to be applied to 2027 estimated tax',
    '1040.37': 'Amount you owe',
    '1040.38': 'Estimated tax penalty',
    'schedule_b.1': 'Interest: payers and amounts',
    'schedule_b.2': 'Add the amounts on line 1',
    'schedule_b.3': 'Excludable interest on series EE and I U.S. savings bonds issued after 1989',
    'schedule_b.4': 'Subtract line 3 from line 2',
    'schedule_b.5': 'Ordinary dividends: payers and amounts',
    'schedule_b.6': 'Add the amounts on line 5',
    'schedule_b.7a': 'Foreign accounts (yes or no)',
    'schedule_b.8': 'Foreign trusts (yes or no)',
  },
} as const;

export type YearRules = typeof YEAR_2026;
export type LineId = keyof YearRules['labels'];
