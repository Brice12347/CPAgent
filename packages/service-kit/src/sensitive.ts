import { PLACEHOLDER_PATTERN } from '@cpagent/contracts';

/**
 * Guards against sensitive identifiers (SSNs, ITINs, bank numbers, dates of birth) ending up
 * anywhere other than the vault service. Those values must be replaced with vault placeholders
 * such as [SSN:taxpayer] before they are stored as facts, logged, audited or sent to an AI model.
 */

const IDENTIFIER_PATTERNS: RegExp[] = [
  // SSN or ITIN with separators: 123-45-6789, 123 45 6789, 123.45.6789
  /(?<!\d)\d{3}[-. ]\d{2}[-. ]\d{4}(?!\d)/,
  // Nine digits in a row (SSN, ITIN or routing number without separators)
  /(?<!\d)\d{9}(?!\d)/,
  // Ten to seventeen digits in a row (bank account numbers)
  /(?<!\d)\d{10,17}(?!\d)/,
];

const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';

/**
 * Extra patterns for free text bound for an AI model (chat messages): dates, which may be dates
 * of birth, and digit groups such as "1234 5678 9012", which may be account numbers. They are not
 * applied to facts or audit metadata, which legitimately hold timestamps and ids.
 */
const FREE_TEXT_PATTERNS: RegExp[] = [
  // 03/14/1985, 3-14-85, 14.03.1985
  /(?<!\d)\d{1,2}[/.-]\d{1,2}[/.-](?:\d{4}|\d{2})(?!\d)/,
  // 1985-03-14, 1985/3/14
  /(?<!\d)\d{4}[/.-]\d{1,2}[/.-]\d{1,2}(?!\d)/,
  // March 14, 1985 and 14 March 1985
  new RegExp(`\\b${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}\\b`, 'i'),
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\s+\\d{4}\\b`, 'i'),
  // Three or more digit groups: 1234 5678 9012, 021-000-021
  /(?<!\d)\d{2,6}(?:[ -]\d{2,6}){2,5}(?!\d)/,
];

type IdentifierOptions = { freeText?: boolean };

const patternsFor = (opts?: IdentifierOptions) => (opts?.freeText ? [...IDENTIFIER_PATTERNS, ...FREE_TEXT_PATTERNS] : IDENTIFIER_PATTERNS);

/**
 * A placeholder is only trusted if it hides no identifier itself: [SSN:a123456789] matches the
 * placeholder shape but carries nine digits.
 */
const isSafePlaceholder = (m: string) => !IDENTIFIER_PATTERNS.some((p) => p.test(m));

const SENSITIVE_KEY_PATTERN = /(^|[._])(ssn|itin|tin|social_security|account_number|routing|date_of_birth|dob|birth_date)($|[._\[])/;

/** True if the text contains something that looks like a sensitive identifier. */
export function containsIdentifier(text: string, opts?: IdentifierOptions): boolean {
  const withoutPlaceholders = text.replace(PLACEHOLDER_PATTERN, (m) => (isSafePlaceholder(m) ? '' : m));
  return patternsFor(opts).some((p) => p.test(withoutPlaceholders));
}

export const REDACTED = '[REDACTED_IDENTIFIER]';

/**
 * Replaces anything that looks like an identifier with a marker, leaving vault placeholders
 * alone. Returns the new text and how many replacements were made.
 */
export function redactIdentifiers(text: string, opts?: IdentifierOptions): { text: string; count: number } {
  let count = 0;
  const placeholders: string[] = [];
  // Protect placeholders while redacting, then put them back.
  let working = text.replace(PLACEHOLDER_PATTERN, (m) => {
    if (!isSafePlaceholder(m)) return m;
    placeholders.push(m);
    return `\u0000${placeholders.length - 1}\u0000`;
  });
  for (const pattern of patternsFor(opts)) {
    working = working.replace(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`), () => {
      count++;
      return REDACTED;
    });
  }
  working = working.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => placeholders[Number(i)]!);
  return { text: working, count };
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
