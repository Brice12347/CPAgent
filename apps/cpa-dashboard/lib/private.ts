import { interview } from '@cpagent/contracts';
import type { IdentifierKind } from '@cpagent/contracts';
import type { Identifier } from './types.ts';

export { privateRows } from '@cpagent/findings/private.ts';
export type { PrivateRow } from '@cpagent/findings/private.ts';

const isNumber = (kind: IdentifierKind) => kind === 'ssn' || kind === 'itin';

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
