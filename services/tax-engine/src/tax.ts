import type { FilingStatus, YearRules } from './years/2026.ts';
import { toDollars } from './money.ts';

/*
 * The tax on taxable income. Income is in whole dollars, as on the form, and the tax in cents: a
 * dollar at a rate in percent is that many cents, so nothing is lost before the final rounding.
 */

/** The rate schedules. For $100,000 and more this is the Tax Computation Worksheet. */
export function scheduleTax(year: YearRules, status: FilingStatus, income: number): number {
  let [cents, from] = [0, 0];
  year.rates.forEach((rate, i) => {
    const to = Math.min(income, year.brackets[status][i] ?? Infinity);
    if (to > from) {
      cents += (to - from) * rate;
      from = to;
    }
  });
  return cents;
}

/** The Tax Table: the tax on the middle of the row the income falls in, in whole dollars. */
export function tableTax(year: YearRules, status: FilingStatus, income: number): number {
  const [from, width] = year.taxTableRows.findLast(([start]) => income >= start)!;
  const row = from + Math.floor((income - from) / width) * width;
  return toDollars(scheduleTax(year, status, row + width / 2)) * 100;
}

/** Form 1040 instructions, line 16: the Tax Table under $100,000, the Tax Computation Worksheet from there. */
export const ordinaryTax = (year: YearRules, status: FilingStatus, income: number): number =>
  income < year.taxTableBelow ? tableTax(year, status, income) : scheduleTax(year, status, income);

/**
 * Qualified Dividends and Capital Gain Tax Worksheet, line 16. The numbers are its lines. There is
 * no Schedule D here, so its line 3 is Form 1040 line 7a.
 */
export function qualifiedDividendsTax(year: YearRules, status: FilingStatus, taxableIncome: number, qualified: number, capitalGain = 0): number {
  const l1 = taxableIncome;
  const l4 = qualified + capitalGain;
  const l5 = Math.max(0, l1 - l4);
  const l7 = Math.min(l1, year.zeroRateUpTo[status]);
  const l8 = Math.min(l5, l7);
  const l9 = l7 - l8;
  const l10 = Math.min(l1, l4);
  const l12 = l10 - l9;
  const l14 = Math.min(l1, year.fifteenRateUpTo[status]);
  const l16 = Math.max(0, l14 - (l5 + l9));
  const l17 = Math.min(l12, l16);
  const l20 = l10 - (l9 + l17);
  const l23 = l17 * 15 + l20 * 20 + ordinaryTax(year, status, l5);
  return Math.min(l23, ordinaryTax(year, status, l1));
}

/**
 * The most the tentative minimum tax can be: Form 6251 lines 4 to 7 without the lower rates of its
 * Part III. If the regular tax is at least this much, there is no alternative minimum tax.
 */
export function tentativeMinimumTaxAtMost(year: YearRules, status: FilingStatus, amtIncome: number): number {
  const { exemption, phaseOutOver, upperRateOver } = year.amt;
  const left = Math.max(0, exemption[status] - Math.max(0, amtIncome - phaseOutOver[status]) / 2);
  const base = Math.max(0, amtIncome - left);
  const over = upperRateOver[status];
  return base <= over ? base * 26 : base * 28 - over * 2;
}
