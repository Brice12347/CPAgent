/** Amounts from the facts are kept in whole cents. */
export const toCents = (dollars: number): number => Math.round(dollars * 100);

/**
 * Rounds cents to whole dollars: under 50 cents is dropped, 50 to 99 cents goes to the next dollar.
 * Form 1040 instructions (2026), Rounding Off to Whole Dollars. A line that adds up several amounts
 * is added in cents first, and only the total is rounded.
 */
export const toDollars = (cents: number): number => Math.floor((cents + 50) / 100);
