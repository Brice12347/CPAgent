import { z } from 'zod';

export const Uuid = z.uuid();

export const Role = z.enum(['client', 'cpa']);
export type Role = z.infer<typeof Role>;

export const TaxYear = z.int().min(2020).max(2100);

/** The kinds of sensitive identifiers that live only in the vault service. */
export const IdentifierKind = z.enum(['ssn', 'itin', 'bank_account', 'bank_routing', 'bank_account_type', 'date_of_birth']);
export type IdentifierKind = z.infer<typeof IdentifierKind>;

/** Whose identifier it is, for example taxpayer, spouse, dependent_1 or refund. */
export const IdentifierSubject = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);

const PLACEHOLDER_LABELS: Record<IdentifierKind, string> = {
  ssn: 'SSN',
  itin: 'ITIN',
  bank_account: 'BANK_ACCOUNT',
  bank_routing: 'BANK_ROUTING',
  bank_account_type: 'BANK_ACCOUNT_TYPE',
  date_of_birth: 'DATE_OF_BIRTH',
};

/** The text an AI model sees in place of a sensitive identifier, for example [SSN:taxpayer]. */
export function placeholderFor(kind: IdentifierKind, subject: string): string {
  return `[${PLACEHOLDER_LABELS[kind]}:${subject}]`;
}

export const PLACEHOLDER_PATTERN = /\[(SSN|ITIN|BANK_ACCOUNT_TYPE|BANK_ACCOUNT|BANK_ROUTING|DATE_OF_BIRTH):[a-z][a-z0-9_]{0,31}\]/g;

/** Who performed an action: a signed-in user or one of our services. */
export const Actor = z.object({
  type: z.enum(['user', 'service']),
  id: z.string().min(1).max(100),
});
export type Actor = z.infer<typeof Actor>;

export const ErrorResponse = z.object({
  error: z.string(),
  message: z.string().optional(),
});
