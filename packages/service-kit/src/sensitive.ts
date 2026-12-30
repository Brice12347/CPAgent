import { PLACEHOLDER_PATTERN } from '@cpagent/contracts';

/**
 * Guards against sensitive identifiers (SSNs, ITINs, bank numbers, dates of birth) ending up
 * anywhere other than the vault service. Those values must be replaced with vault placeholders
 * such as [SSN:taxpayer] before they are stored as facts, logged, audited or sent to an AI model.
 */

/** The value of a decimal digit from any script. Each script's ten digits are consecutive. */
function digitValue(ch: string): string {
  const code = ch.codePointAt(0)!;
  let first = code;
  while (/\p{Nd}/u.test(String.fromCodePoint(first - 1))) first--;
  return String((code - first) % 10);
}

/**
 * Rewrites look-alike characters as the plain ones the patterns below expect. Phones and pasted
 * text use other hyphens, spaces and digits, and invisible characters can sit between digits.
 */
const plain = (text: string): string =>
  text
    .normalize('NFKC')
    .replace(/[\p{Cf}\u034f\ufe00-\ufe0f\u20e3]/gu, '')
    .replace(/(?![0-9])\p{Nd}/gu, digitValue)
    .replace(/[\p{Pd}\u2043\u2212\u30fc]/gu, '-')
    .replace(/[\u00b7\u2022\u2219\u30fb]/g, '.')
    .replace(/[\u2044\u2215]/g, '/')
    .replace(/[\p{Zs}\t]/gu, ' ');

const IDENTIFIER_PATTERNS: RegExp[] = [
  // SSN or ITIN with separators: 123-45-6789, 123 45 6789, 123.45.6789, 123/45/6789
  /(?<!\d)\d{3}(?:[-. ]\d{2}[-. ]|\/\d{2}\/)\d{4}(?!\d)/,
  // The same with spaces around the hyphens, or several spaces: 123 - 45 - 6789. Not for dots and
  // slashes, which also separate amounts: 41,250.17 / 3890.40
  /(?<!\d)\d{3}(?: *([-_]) *\d{2} *\1 *| +\d{2} +)\d{4}(?!\d)/,
  // SSN or ITIN with only the first separator: 123-456789
  /(?<!\d)\d{3}-\d{6}(?!\d)/,
  // Nine digits in a row (SSN, ITIN or routing number without separators)
  /(?<!\d)\d{9}(?!\d)/,
  // Ten to seventeen digits in a row (bank account numbers)
  /(?<!\d)\d{10,17}(?!\d)/,
];

// The end of the name is left open, so misspelled months count too.
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*';
const MONTH_NUMBER = '(?:0?[1-9]|1[0-2])';
const DAY = '(?:0?[1-9]|[12]\\d|3[01])';
const YEAR = '(?:19|20)\\d{2}';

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
  // The same with spaces, which must be real dates, because 25 / 40 / 60 is three amounts:
  // 03 / 14 / 1985, 14 - 3 - 85, 03. 14. 1985, 1985 - 03 - 14
  new RegExp(`(?<!\\d)(?:${MONTH_NUMBER} *([/-]) *${DAY} *\\1|${DAY} *([/-]) *${MONTH_NUMBER} *\\2) *(?:${YEAR}|\\d{2})(?!\\d)`),
  new RegExp(`(?<!\\d)${DAY}\\. +${DAY}\\. +${YEAR}(?!\\d)`),
  new RegExp(`(?<!\\d)${YEAR} *([/-]) *${MONTH_NUMBER} *\\1 *${DAY}(?!\\d)`),
  // 03141985 and 19850314
  /(?<!\d)(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?:19|20)\d{2}(?!\d)/,
  /(?<!\d)(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?!\d)/,
  // March 14, 1985, Mar-14-1985, and 14 March 1985, 14th of March, 1985, 14/Mar/1985
  new RegExp(`\\b${MONTH}[\\s,./-]*\\d{1,2}(?:st|nd|rd|th)?[\\s,./-]+${YEAR}\\b`, 'i'),
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?[\\s,./-]*(?:of\\s+)?${MONTH}[\\s,./-]*${YEAR}\\b`, 'i'),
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
  const withoutPlaceholders = plain(text).replace(PLACEHOLDER_PATTERN, (m) => (isSafePlaceholder(m) ? '' : m));
  return patternsFor(opts).some((p) => p.test(withoutPlaceholders));
}

/** Three or more groups with nine to seventeen digits in all, unless they are phone numbers: 021-000-021, 1234 5678 9012. */
const DIGIT_GROUPS = /(?<!\d)\d{2,6}(?:[ -]\d{2,6}){2,5}(?!\d)/g;
const PHONES = /^(?:(?:1[ -])?\d{3}[ -]\d{3}[ -]\d{4}(?:[ -]|$))+$/;

/**
 * For messages between people: identifiers, and account numbers typed in groups. Dates pass, because
 * people arrange things by date and no AI model reads these. A date has only eight digits.
 */
export function containsAccountOrTaxpayerNumber(text: string): boolean {
  if (containsIdentifier(text)) return true;
  return [...plain(text).matchAll(DIGIT_GROUPS)].some(([m]) => m.replace(/\D/g, '').length >= 9 && !PHONES.test(m));
}

export const REDACTED = '[REDACTED_IDENTIFIER]';

/**
 * Replaces anything that looks like an identifier with a marker, leaving vault placeholders
 * alone. Returns the new text and how many replacements were made. Text with nothing to replace
 * comes back exactly as it was.
 */
export function redactIdentifiers(text: string, opts?: IdentifierOptions): { text: string; count: number } {
  let count = 0;
  const placeholders: string[] = [];
  // Protect placeholders while redacting, then put them back.
  let working = plain(text).replace(PLACEHOLDER_PATTERN, (m) => {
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
  if (count === 0) return { text, count };
  working = working.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => placeholders[Number(i)]!);
  return { text: working, count };
}

/** True if a key name suggests it holds a sensitive identifier, for example taxpayer.ssn. */
export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key.toLowerCase());
}

const isPlaceholderOnly = (value: unknown) =>
  typeof value === 'string' && value.replace(PLACEHOLDER_PATTERN, '').trim() === '' && value.trim() !== '';

/** A record id. Its random digits can look like an account number, but it identifies no person. */
const RECORD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Returns the paths inside a JSON value that hold, or look like they hold, a sensitive identifier.
 * A sensitive key is allowed only when its value is a vault placeholder. A string that is nothing
 * but a record id is allowed: about 3% of random ids hold nine or more digits in a row.
 */
export function findIdentifiers(value: unknown, path = '$'): string[] {
  if (typeof value === 'string') return !RECORD_ID.test(value) && containsIdentifier(value) ? [path] : [];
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
