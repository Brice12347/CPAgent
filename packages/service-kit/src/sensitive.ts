import { PLACEHOLDER_PATTERN } from '@cpagent/contracts';

/**
 * Guards against sensitive identifiers (SSNs, ITINs, bank numbers, dates of birth) ending up
 * anywhere other than the vault service. Those values must be replaced with vault placeholders
 * such as [SSN:taxpayer] before they are stored as facts, logged, audited or sent to an AI model.
 */

const IDENTIFIER_PATTERNS: RegExp[] = [
  // SSN or ITIN with separators: 123-45-6789, 123 45 6789
  /(?<!\d)\d{3}[- ]\d{2}[- ]\d{4}(?!\d)/,
  // Nine digits in a row (SSN, ITIN or routing number without separators)
  /(?<!\d)\d{9}(?!\d)/,
  // Ten to seventeen digits in a row (bank account numbers)
  /(?<!\d)\d{10,17}(?!\d)/,
];

const SENSITIVE_KEY_PATTERN = /(^|[._])(ssn|itin|tin|social_security|account_number|routing|date_of_birth|dob|birth_date)($|[._\[])/;

/** True if the text contains something that looks like a sensitive identifier. */
export function containsIdentifier(text: string): boolean {
  const withoutPlaceholders = text.replace(PLACEHOLDER_PATTERN, '');
  return IDENTIFIER_PATTERNS.some((p) => p.test(withoutPlaceholders));
}

/** True if a key name suggests it holds a sensitive identifier, for example taxpayer.ssn. */
export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key.toLowerCase());
}

const isPlaceholderOnly = (value: unknown) =>
  typeof value === 'string' && value.replace(PLACEHOLDER_PATTERN, '').trim() === '' && value.trim() !== '';

/**
 * Returns the paths inside a JSON value that hold, or look like they hold, a sensitive identifier.
 * A sensitive key is allowed only when its value is a vault placeholder.
 */
export function findIdentifiers(value: unknown, path = '$'): string[] {
  if (typeof value === 'string') return containsIdentifier(value) ? [path] : [];
  if (Array.isArray(value)) return value.flatMap((v, i) => findIdentifiers(v, `${path}[${i}]`));
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => {
      const childPath = `${path}.${k}`;
      if (isSensitiveKey(k) && v !== null && !isPlaceholderOnly(v)) return [childPath];
      return findIdentifiers(v, childPath);
    });
  }
  return [];
}
