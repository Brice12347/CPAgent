import { interview } from '@cpagent/contracts';
import type { IdentifierKind, vault } from '@cpagent/contracts';

type Identifier = vault.IdentifierSummary;

const DETAILS: Record<string, string> = {
  ssn: 'Social Security number',
  ssn_or_itin: 'Social Security number or ITIN',
  itin: 'ITIN',
  date_of_birth: 'Date of birth',
  bank_routing: 'Routing number',
  bank_account_type: 'Account type',
  bank_account: 'Account number',
};
const WHOSE: Record<string, string> = { taxpayer: 'Taxpayer', spouse: 'Spouse', refund: 'Refund account' };
export const detailName = (kind: string, subject: string) => `${WHOSE[subject] ?? subject}: ${DETAILS[kind] ?? kind}`;
const DETAIL_ORDER = ['ssn', 'itin', 'date_of_birth', 'bank_routing', 'bank_account_type', 'bank_account'];
const WHOSE_ORDER = ['taxpayer', 'spouse', 'refund'];
export const byDetail = (a: { kind: string; subject: string }, b: { kind: string; subject: string }) =>
  WHOSE_ORDER.indexOf(a.subject) - WHOSE_ORDER.indexOf(b.subject) || DETAIL_ORDER.indexOf(a.kind) - DETAIL_ORDER.indexOf(b.kind);

/** One line of the private details: one on file, or one this return needs that nobody has entered. */
export type PrivateRow = { key: string; kind: IdentifierKind; subject: string; name: string; detail: Identifier | null };

/** `facts` is null when the answers could not be loaded: then nobody knows what is missing. What a return needs is up to the contract. */
export function privateRows(have: readonly Identifier[], facts: interview.FactMap | null): PrivateRow[] {
  const missing = facts === null ? [] : interview.remainingItems(facts, [...have]).missingIdentifiers;
  return [
    ...have.map((d): PrivateRow => ({ key: d.id, kind: d.kind, subject: d.subject, name: detailName(d.kind, d.subject), detail: d })),
    // The number of a person can be either one until it is typed.
    ...missing.map(({ kind, subject }): PrivateRow => ({ key: `${kind}:${subject}`, kind, subject, name: kind === 'ssn' ? detailName('ssn_or_itin', subject) : detailName(kind, subject), detail: null })),
  ].sort(byDetail);
}
