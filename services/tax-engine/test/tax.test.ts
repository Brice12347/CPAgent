import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { toDollars } from '../src/money.ts';
import { ordinaryTax, qualifiedDividendsTax, scheduleTax, tentativeMinimumTaxAtMost } from '../src/tax.ts';
import { YEAR_2026, type FilingStatus } from '../src/years/2026.ts';

const tax = (status: FilingStatus, income: number) => ordinaryTax(YEAR_2026, status, income) / 100;
const dividendsTax = (status: FilingStatus, income: number, qualified: number) => qualifiedDividendsTax(YEAR_2026, status, income, qualified) / 100;

describe('the rate schedules of Rev. Proc. 2025-32, section 4.01', () => {
  // [bracket edge, "The Tax Is" amount printed for income over that edge]
  const PRINTED: Record<FilingStatus, Array<[number, number]>> = {
    married_filing_jointly: [[24_800, 2_480], [100_800, 11_600], [211_400, 35_932], [403_550, 82_048], [512_450, 116_896], [768_700, 206_583.5]], // table 1
    qualifying_surviving_spouse: [[24_800, 2_480], [100_800, 11_600], [211_400, 35_932], [403_550, 82_048], [512_450, 116_896], [768_700, 206_583.5]], // table 1
    head_of_household: [[17_700, 1_770], [67_450, 7_740], [105_700, 16_155], [201_750, 39_207], [256_200, 56_631], [640_600, 191_171]], // table 2
    single: [[12_400, 1_240], [50_400, 5_800], [105_700, 17_966], [201_775, 41_024], [256_225, 58_448], [640_600, 192_979.25]], // table 3
    married_filing_separately: [[12_400, 1_240], [50_400, 5_800], [105_700, 17_966], [201_775, 41_024], [256_225, 58_448], [384_350, 103_291.75]], // table 4
  };
  const NEXT_RATE = [0.12, 0.22, 0.24, 0.32, 0.35, 0.37];

  it.each(Object.entries(PRINTED))('matches every edge for %s, and the next rate after it', (status, edges) => {
    expect(YEAR_2026.brackets[status as FilingStatus]).toEqual(edges.map(([edge]) => edge));
    edges.forEach(([edge, printed], i) => {
      expect(scheduleTax(YEAR_2026, status as FilingStatus, edge) / 100).toBe(printed);
      expect(scheduleTax(YEAR_2026, status as FilingStatus, edge + 100) / 100).toBeCloseTo(printed + 100 * NEXT_RATE[i]!, 6);
    });
  });
});

describe('the 2026 Tax Table (Publication 1040)', () => {
  /** All rows of the published table: at least, less than, single, joint (and surviving spouse), separate, head of household. */
  const rows = readFileSync(new URL('fixtures/tax-table-2026.txt', import.meta.url), 'utf8').trim().split('\n').map((l) => l.split(' ').map(Number));

  it('gives the published tax on every row, at both ends, for every filing status', () => {
    expect(rows).toHaveLength(2062);
    const columns: FilingStatus[] = ['single', 'married_filing_jointly', 'married_filing_separately', 'head_of_household'];
    const wrong = rows.flatMap(([from, to, ...published]) =>
      columns.flatMap((status, i) => [from!, to! - 1].filter((income) => tax(status, income) !== published[i]).map((income) => ({ status, income }))),
    );
    expect(wrong).toEqual([]);
    expect(rows.every(([from]) => tax('qualifying_surviving_spouse', from!) === tax('married_filing_jointly', from!))).toBe(true);
  });

  it('gives the example in the Form 1040 instructions: a joint return with $25,300 owes $2,543', () => {
    expect(tax('married_filing_jointly', 25_300)).toBe(2_543);
  });

  it.each<[FilingStatus, number, number]>([
    // The last row of the table, and the first amount of the worksheet: 100,000 x 22% - 5,288, x 12% - 496, x 22% - 7,099.
    ['single', 16_707, 16_712],
    ['married_filing_jointly', 11_501, 11_504],
    ['married_filing_separately', 16_707, 16_712],
    ['head_of_household', 14_896, 14_901],
  ])('changes from the table to the worksheet at $100,000 for %s', (status, table, worksheet) => {
    expect(tax(status, 99_999)).toBe(table);
    expect(tax(status, 100_000)).toBe(worksheet);
  });
});

describe('the 2026 Tax Computation Worksheet (Publication 1040)', () => {
  // [not over, rate, subtraction amount] of each printed row.
  it.each<[FilingStatus, Array<[number, number, number]>]>([
    ['single', [[105_700, 0.22, 5_288], [201_775, 0.24, 7_402], [256_225, 0.32, 23_544], [640_600, 0.35, 31_230.75], [900_000, 0.37, 44_042.75]]],
    ['married_filing_jointly', [[100_800, 0.12, 496], [211_400, 0.22, 10_576], [403_550, 0.24, 14_804], [512_450, 0.32, 47_088], [768_700, 0.35, 62_461.5], [900_000, 0.37, 77_835.5]]],
    ['married_filing_separately', [[105_700, 0.22, 5_288], [201_775, 0.24, 7_402], [256_225, 0.32, 23_544], [384_350, 0.35, 31_230.75], [900_000, 0.37, 38_917.75]]],
    ['head_of_household', [[105_700, 0.22, 7_099], [201_750, 0.24, 9_213], [256_200, 0.32, 25_353], [640_600, 0.35, 33_039], [900_000, 0.37, 45_851]]],
  ])('gives the same tax as every row for %s', (status, printed) => {
    for (const [income, rate, less] of printed) expect(tax(status, income)).toBeCloseTo(income * rate - less, 6);
  });
});

describe('the Qualified Dividends and Capital Gain Tax Worksheet', () => {
  // All income is qualified dividends, so line 5 is zero. Limits from worksheet lines 6 and 13.
  it.each<[FilingStatus, number, number, number]>([
    ['single', 49_450, 545_500, 74_407.5], // (545,500 - 49,450) x 15%
    ['married_filing_separately', 49_450, 306_850, 38_610], // (306,850 - 49,450) x 15%
    ['married_filing_jointly', 98_900, 613_700, 77_220], // (613,700 - 98,900) x 15%
    ['qualifying_surviving_spouse', 98_900, 613_700, 77_220],
    ['head_of_household', 66_200, 579_600, 77_010], // (579,600 - 66,200) x 15%
  ])('changes from 0 to 15 to 20 percent at the limits for %s', (status, zero, fifteen, taxAtFifteen) => {
    expect(dividendsTax(status, zero, zero)).toBe(0);
    expect(dividendsTax(status, zero + 100, zero + 100)).toBe(15);
    expect(dividendsTax(status, fifteen, fifteen)).toBe(taxAtFifteen);
    expect(dividendsTax(status, fifteen + 100, fifteen + 100)).toBe(taxAtFifteen + 20);
  });

  it('taxes ordinary income first, and dividends on top of it', () => {
    // Taxable 50,000 with 10,000 qualified. Line 5: 40,000. Line 9: 49,450 - 40,000 = 9,450 at 0%.
    // Line 17: 550 x 15% = 82.50. Table for 40,000: 1,240 + 12% x (40,025 - 12,400) = 4,555.
    expect(dividendsTax('single', 50_000, 10_000)).toBe(4_637.5);
  });

  it('ignores qualified dividends above taxable income', () => {
    expect(dividendsTax('single', 10_000, 25_000)).toBe(0);
  });

  it('is never more than the tax without the worksheet (line 25)', () => {
    // Line 5 falls in a table row whose middle is higher than the income: 12% of nothing is saved on $1.
    for (let income = 0; income < 130_000; income += 37) {
      for (const q of [1, 20, 5_000]) expect(dividendsTax('single', income, Math.min(q, income))).toBeLessThanOrEqual(tax('single', income));
    }
  });
});

describe('Form 6251, the most the tentative minimum tax can be', () => {
  it('uses the exemption, the 28 percent rate and the phase-out of the form', () => {
    const most = (status: FilingStatus, income: number) => tentativeMinimumTaxAtMost(YEAR_2026, status, income) / 100;
    expect(most('single', 90_100)).toBe(0); // line 5
    expect(most('single', 90_100 + 244_500)).toBe(63_570); // 244,500 x 26%
    expect(most('single', 90_100 + 244_600)).toBe(63_598); // 244,600 x 28% - 4,890
    expect(most('single', 600_000)).toBe(151_882); // exemption 90,100 - 50% x 100,000 = 40,100; 559,900 x 28% - 4,890
    expect(most('single', 680_200)).toBe(185_566); // no exemption left: 680,200 x 28% - 4,890
    expect(most('married_filing_jointly', 1_280_400)).toBe(353_622); // no exemption left: 1,280,400 x 28% - 4,890
    expect(most('married_filing_separately', 70_100 + 122_350)).toBe(31_813); // 122,350 x 28% - 2,445
  });
});

describe('rounding to whole dollars (Form 1040 instructions)', () => {
  it('drops cents under 50 and goes up from 50', () => {
    // The instructions' own example: $1.39 becomes $1 and $2.50 becomes $3.
    expect([139, 250, 249, 0, 99].map(toDollars)).toEqual([1, 3, 2, 0, 1]);
  });
});
