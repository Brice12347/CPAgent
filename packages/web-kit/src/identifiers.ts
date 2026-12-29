import type { IdentifierKind } from '@cpagent/contracts';

/**
 * Entering a private detail (an SSN, a date of birth, a bank number), the same for the client and
 * the CPA. The vault service checks the value and keeps it; what is here helps with typing it and
 * says what the vault found wrong.
 */

/** What is left without spaces, every kind of hyphen, and the hidden marks that pasted text can carry. The vault does the same. */
const digitsOf = (value: string) => value.replace(/[\s\p{Pd}\p{Cf}\u2212]/gu, '');

/** One field takes an SSN or an ITIN; ITINs always begin with 9. */
export const kindOf = (kind: IdentifierKind, value: string): IdentifierKind => (kind === 'ssn' && /^9\d{8}$/.test(digitsOf(value)) ? 'itin' : kind);

export const identifierPlaceholders: Partial<Record<IdentifierKind, string>> = { ssn: '9 digits', itin: '9 digits', bank_routing: '9 digits', bank_account: '4 to 17 digits' };

export const ACCOUNT_TYPES = [
  { value: 'checking', label: 'Checking' },
  { value: 'savings', label: 'Savings' },
] as const;

/** For every field that takes a private detail: nothing may complete, correct, keep or read along with it. */
export const privateField = {
  autoComplete: 'off',
  autoCorrect: 'off',
  autoCapitalize: 'off',
  spellCheck: false,
  maxLength: 40,
  'data-1p-ignore': true,
  'data-lpignore': 'true',
  // Asks Grammarly to stay off: it sends what people type to its own servers.
  'data-gramm': 'false',
  'data-gramm_editor': 'false',
  'data-enable-grammarly': 'false',
} as const;

/** What the vault found wrong, by its error code. The last three are the demo's. */
export const identifierProblems: Record<string, string> = {
  ssn_must_be_9_digits: 'Enter all 9 digits.',
  ssn_invalid: 'That is not a valid Social Security number. Check it and try again.',
  itin_must_be_9_digits: 'Enter all 9 digits.',
  itin_invalid: 'That is not a valid ITIN. Check it and try again.',
  routing_must_be_9_digits: 'A routing number has 9 digits.',
  routing_checksum_failed: 'No U.S. bank has that routing number, so nothing was saved.',
  account_type_must_be_checking_or_savings: 'Choose checking or savings.',
  account_must_be_4_to_17_digits: 'An account number has 4 to 17 digits.',
  date_must_be_yyyy_mm_dd: 'Enter the full date.',
  date_invalid: 'That date does not exist. Check it and try again.',
  date_out_of_range: 'Enter a date between 1900 and today.',
  bank_routing_invalid: 'A routing number has 9 digits.',
  bank_account_invalid: 'An account number has 4 to 17 digits.',
  date_of_birth_invalid: 'Enter the full date.',
};

// ---- Demo mode: a stand-in for the vault ----

/** A rough mask. The real masking is done by the vault service. */
export function demoMask(kind: IdentifierKind, value: string): string | null {
  const d = digitsOf(value);
  switch (kind) {
    case 'ssn':
    case 'itin':
      return /^\d{9}$/.test(d) ? `***-**-${d.slice(5)}` : null;
    case 'bank_routing':
      return isRoutingNumber(d) ? `*****${d.slice(5)}` : null;
    case 'bank_account':
      return /^\d{4,17}$/.test(d) ? `****${d.slice(-4)}` : null;
    case 'bank_account_type':
      return value === 'checking' ? 'Checking' : value === 'savings' ? 'Savings' : null;
    case 'date_of_birth':
      return /^\d{4}-\d{2}-\d{2}$/.test(value.trim()) ? '****-**-**' : null;
  }
}

/** The error code for a value the demo does not take, or null. */
export const demoProblem = (kind: IdentifierKind, value: string): string | null =>
  demoMask(kind, value) !== null ? null : kind === 'bank_routing' && /^\d{9}$/.test(digitsOf(value)) ? 'routing_checksum_failed' : `${kind}_invalid`;

/** The check digit every real U.S. routing number has. The vault service makes the same check. */
export function isRoutingNumber(digits: string): boolean {
  if (!/^\d{9}$/.test(digits)) return false;
  const sum = [...digits].reduce((total, d, i) => total + Number(d) * [3, 7, 1][i % 3]!, 0);
  return sum % 10 === 0;
}
