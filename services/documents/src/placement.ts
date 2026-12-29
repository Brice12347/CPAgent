import type { documents } from '@cpagent/contracts';

/**
 * Decides where a form's values go in the case (income.w2[0], income.w2[1], ...) at the moment a
 * person accepts it. Whenever the case has something the form could be the same as, nothing is
 * recorded until the person says "the same" or "separate".
 */

type Kind = documents.FormKind;
type Values = Record<string, unknown>;

/** One place of the case, with what is recorded there. */
export type Slot = {
  values: Values;
  /** An accepted form of a document is already there, so another form like it may be a copy. */
  held: boolean;
};
export type Answer = { separate?: boolean; sameAs?: number };
export type Doubt = { doubt: 'possible_duplicate' | 'unclear_match'; resembles: number[] };

export const MAX_SLOTS = 20;
const AMOUNTS: Record<Kind, string[]> = { w2: ['wages', 'federal_withholding'], '1099_int': ['amount'], '1099_div': ['ordinary', 'qualified'] };
export const nameField = (kind: Kind) => (kind === 'w2' ? 'employer_name' : 'payer');

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** Names are compared without case and punctuation: "ACME CORP." is "Acme Corp". */
export const sameValue = (a: unknown, b: unknown) => a === b || (typeof a === 'string' && typeof b === 'string' && squash(a) === squash(b));
/** Null when either side does not have the box. */
const agree = (a: Values, b: Values, field: string) => (a[field] === undefined || b[field] === undefined ? null : sameValue(a[field], b[field]));

const sharesAmount = (kind: Kind, a: Values, b: Values) => AMOUNTS[kind].some((f) => a[f] !== 0 && agree(a, b, f));

/**
 * What a form is to a place that is in use: its own place (same amount, or nothing against it),
 * someone else's, or not clear. Only two different EINs, or amounts that all differ, rule it out.
 */
function relate(kind: Kind, form: Values, slot: Slot): 'exact' | 'match' | 'ask' | 'other' {
  const ein = agree(form, slot.values, 'employer_ein');
  const name = agree(form, slot.values, nameField(kind));
  // The same name with another EIN: a misread digit, or a second company.
  if (ein === false) return name ? 'ask' : 'other';
  const amounts = AMOUNTS[kind].map((f) => agree(form, slot.values, f));
  const shares = sharesAmount(kind, form, slot.values);
  if ((ein || name) && !slot.held) return amounts.includes(false) ? 'ask' : shares ? 'exact' : 'match';
  return !shares && amounts[0] === false && !amounts.includes(null) ? 'other' : 'ask';
}

/** The place for a form, or the doubt that a person has to settle. Null when there is no place, or the answer does not fit. */
export function findPlace(kind: Kind, form: Values, slots: Slot[], answer: Answer = {}): number | Doubt | null {
  const inUse = (s: Slot) => s.held || Object.keys(s.values).length > 0;
  const relation = slots.map((s) => (inUse(s) ? relate(kind, form, s) : 'empty'));
  const first = (r: (typeof relation)[number]) => (relation.includes(r) ? relation.indexOf(r) : null);

  if (answer.sameAs !== undefined) return ['exact', 'match', 'ask'].includes(relation[answer.sameAs]!) ? answer.sameAs : null;
  if (answer.separate) return first('empty');
  if (first('exact') === null && relation.includes('ask')) {
    // Also the places that fit: the answer "separate" must be an answer about those too.
    const resembles = [...relation.keys()].filter((i) => relation[i] === 'ask' || relation[i] === 'match');
    return { doubt: resembles.some((i) => sharesAmount(kind, form, slots[i]!.values)) ? 'possible_duplicate' : 'unclear_match', resembles };
  }
  return first('exact') ?? first('match') ?? first('empty');
}
