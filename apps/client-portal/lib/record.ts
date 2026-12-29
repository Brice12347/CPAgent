import type { InterviewState, SavedIdentifier } from './types.ts';

type Collected = NonNullable<InterviewState['collected']>[number];
export type RecordRow = { id: string; label: string; value: string };
/** `id` stays the same when a W-2 is renamed after its employer. */
export type RecordGroup = { id: string; name: string; rows: RecordRow[] };

/** An SSN field also takes an ITIN, so both are the same private detail. */
export const fieldKey = (kind: string, subject: string) => `${kind === 'itin' ? 'ssn' : kind}:${subject}`;

/** The order the private details are asked for and listed. */
const FIELD_ORDER = [
  'ssn:taxpayer',
  'date_of_birth:taxpayer',
  'ssn:spouse',
  'date_of_birth:spouse',
  'bank_routing:refund',
  'bank_account_type:refund',
  'bank_account:refund',
];
export const rank = (key: string) => {
  const i = FIELD_ORDER.indexOf(key);
  return i === -1 ? FIELD_ORDER.length : i;
};

/** A row's id changes with its value, so a corrected answer counts as new. */
const rowId = (key: string, value: string) => `${key}=${value}`;

/** Puts the recorded answers into the parts of the return they belong to, keeping their order. */
export function groupAnswers(collected: readonly Collected[]): RecordGroup[] {
  const groups: RecordGroup[] = [];
  for (const { key, group, label, value } of collected) {
    let part = groups.find((g) => g.name === group);
    if (!part) groups.push((part = { id: /^(.*\[\d+\])/.exec(key)?.[1] ?? group, name: group, rows: [] }));
    part.rows.push({ id: rowId(key, value), label, value });
  }
  return groups;
}

/** The private details saved so far, from the service and from this visit, each once. */
export function mergeSaved(fromState: readonly SavedIdentifier[], thisVisit: readonly SavedIdentifier[]): SavedIdentifier[] {
  const byKey = new Map([...fromState, ...thisVisit].map((s) => [fieldKey(s.kind, s.subject), s]));
  return [...byKey].sort(([a], [b]) => rank(a) - rank(b)).map(([, s]) => s);
}

/** Names short enough for the sheet. The tray uses the longer ones it is given. */
const SHORT: Record<string, string> = {
  'ssn:taxpayer': 'SSN or ITIN',
  'date_of_birth:taxpayer': 'Date of birth',
  'ssn:spouse': 'Spouse SSN or ITIN',
  'date_of_birth:spouse': 'Spouse date of birth',
  'bank_routing:refund': 'Routing number',
  'bank_account_type:refund': 'Account type',
  'bank_account:refund': 'Account number',
};

export const savedRows = (saved: readonly SavedIdentifier[]): RecordRow[] =>
  saved.map((s) => {
    const key = fieldKey(s.kind, s.subject);
    return { id: rowId(key, s.masked), label: SHORT[key] ?? s.label, value: s.masked };
  });
