import { interview } from '@cpagent/contracts';
import type { IdentifierKind } from '@cpagent/contracts';
import type { Identifier } from './types.ts';
import { byDetail, detailName } from './wording.ts';

/** One line of the private details: one on file, or one this return needs that nobody has entered. */
export type PrivateRow = { key: string; kind: IdentifierKind; subject: string; name: string; detail: Identifier | null };

const isNumber = (kind: IdentifierKind) => kind === 'ssn' || kind === 'itin';

/** `facts` is null when the answers could not be loaded: then nobody knows what is missing. What a return needs is up to the contract. */
export function privateRows(have: readonly Identifier[], facts: interview.FactMap | null): PrivateRow[] {
  const missing = facts === null ? [] : interview.remainingItems(facts, [...have]).missingIdentifiers;
  return [
    ...have.map((d): PrivateRow => ({ key: d.id, kind: d.kind, subject: d.subject, name: detailName(d.kind, d.subject), detail: d })),
    // The number of a person can be either one until it is typed.
    ...missing.map(({ kind, subject }): PrivateRow => ({ key: `${kind}:${subject}`, kind, subject, name: kind === 'ssn' ? detailName('ssn_or_itin', subject) : detailName(kind, subject), detail: null })),
  ].sort(byDetail);
}

/**
 * Why a detail may not go to the vault, or null when it may. `replaces` is the one the CPA saw on
 * the page: something entered since, by the client for example, is never replaced unseen. The vault
 * checks that again when it saves.
 */
export function entryProblem(have: readonly Pick<Identifier, 'id' | 'kind' | 'subject'>[], entry: { kind: IdentifierKind; subject: string; replaces: string | null }): 'identifier_changed' | 'bad_request' | null {
  // A person has one taxpayer number, an SSN or an ITIN: each can take the place of the other.
  const there = have.filter((d) => d.subject === entry.subject && (d.kind === entry.kind || (isNumber(d.kind) && isNumber(entry.kind))));
  if (entry.replaces !== null) return there.some((d) => d.id === entry.replaces) ? null : 'identifier_changed';
  if (there.length > 0) return 'identifier_changed';
  return interview.IDENTIFIER_REQUIREMENTS.some((r) => interview.satisfies(entry, r)) ? null : 'bad_request';
}
