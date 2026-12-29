import { createHash } from 'node:crypto';
import type { cases, documents } from '@cpagent/contracts';
import { KEY_PREFIX } from './mapping.ts';

/**
 * Decides where a form's values go in the case (income.w2[0], income.w2[1], ...) when a person
 * accepts it. Whenever the case has something the form could be the same as, nothing is recorded
 * until the person says which of those it is, or that it is separate from all of them.
 */

type Kind = documents.FormKind;
type Values = Record<string, unknown>;

export type Place = {
  key: string;
  /** The facts there, by field. */
  facts: Record<string, cases.Fact>;
  /** The forms recorded there, with what was read from them: a fact may differ from its paper. */
  forms: Array<{ id: string; values: Values }>;
};

const MAX_PLACES = 20;
const AMOUNTS: Record<Kind, string[]> = { w2: ['wages', 'federal_withholding'], '1099_int': ['amount'], '1099_div': ['ordinary', 'qualified'] };
export const nameField = (kind: Kind) => (kind === 'w2' ? 'employer_name' : 'payer');

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/**
 * Names without case and punctuation: "ACME CORP." is "Acme Corp". Amounts in whole dollars, as on
 * the return, when one side has no cents: 312 is 312.48. Two amounts with different cents differ.
 */
export function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return a === b || (Math.round(a) === Math.round(b) && (Number.isInteger(a) || Number.isInteger(b)));
  return typeof a === 'string' && typeof b === 'string' && squash(a) === squash(b);
}
/** Null when either side does not have the box. */
const agree = (a: Values, b: Values, field: string) => (a[field] === undefined || b[field] === undefined ? null : sameValue(a[field], b[field]));
/** "Chase" and "JPMorgan Chase Bank", or "Citi" and "Citibank". */
const oneNameHoldsTheOther = (a: unknown, b: unknown) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const [x, y] = [squash(a).split(' '), squash(b).split(' ')];
  const holds = (long: string[], short: string[]) => short.every((word) => long.includes(word)) || (short.join('').length >= 4 && long.join('').includes(short.join('')));
  return holds(x, y) || holds(y, x);
};
const oneDigitOff = (a: unknown, b: unknown) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && [...a].filter((c, i) => c !== b[i]).length === 1;
/** Less than a dollar apart also counts here: people cut off the cents as often as they round. */
const near = (a: unknown, b: unknown) => typeof a === 'number' && typeof b === 'number' && a !== 0 && b !== 0 && Math.abs(a - b) < 1;
export const sharesAmount = (kind: Kind, a: Values, b: Values) => AMOUNTS[kind].some((f) => near(a[f], b[f]));

/** Every place of the case for a kind of form. */
export function placesOf(kind: Kind, record: cases.CaseRecord, read: ReadonlyMap<string, Values>): Place[] {
  return [...Array(MAX_PLACES).keys()].map((i) => {
    const key = `${KEY_PREFIX[kind]}[${i}]`;
    return {
      key,
      facts: Object.fromEntries(record.facts.flatMap((f) => (f.key.startsWith(`${key}.`) ? [[f.key.slice(key.length + 1), f]] : []))),
      forms: record.forms.filter((f) => f.place === key).map((f) => ({ id: f.formId, values: read.get(f.formId) ?? {} })),
    };
  });
}
export const valuesAt = (place: Place): Values => Object.fromEntries(Object.entries(place.facts).map(([field, f]) => [field, f.value]));

/** What a form is to other values: its own (same amount, or nothing against it), someone else's, or not clear. */
function relate(kind: Kind, form: Values, other: Values, isForm: boolean): 'exact' | 'match' | 'ask' | 'other' {
  const ein = agree(form, other, 'employer_ein');
  const name = agree(form, other, nameField(kind));
  const amounts = AMOUNTS[kind].map((f) => agree(form, other, f));
  const shares = sharesAmount(kind, form, other);
  const akin = name || oneNameHoldsTheOther(form[nameField(kind)], other[nameField(kind)]);
  // What the client typed about this employer. Of two papers with the same employer, a person decides.
  if (!isForm && ein !== false && (ein || name)) {
    // The same EIN under another name: a trade name, or an EIN typed for the wrong employer.
    if (name === false && !akin) return 'ask';
    if (amounts.includes(false)) return 'ask';
    if (shares) return 'exact';
    return AMOUNTS[kind].some((f) => other[f] !== undefined) ? 'ask' : 'match';
  }
  if (shares) return 'ask';
  // A like name with another EIN, or one digit of difference: a misreading, or a second company.
  if (ein === false) return akin || oneDigitOff(form['employer_ein'], other['employer_ein']) ? 'ask' : 'other';
  // Clients shorten names, and type amounts from memory.
  if (!isForm && akin) return 'ask';
  return amounts[0] === false && !amounts.includes(null) ? 'other' : 'ask';
}

function relateTo(kind: Kind, form: Values, place: Place): 'exact' | 'match' | 'ask' | 'other' | 'empty' {
  if (place.forms.length > 0) return [valuesAt(place), ...place.forms.map((f) => f.values)].some((v) => relate(kind, form, v, true) === 'ask') ? 'ask' : 'other';
  return Object.keys(place.facts).length > 0 ? relate(kind, form, valuesAt(place), false) : 'empty';
}

/**
 * How a place is named to a person, and by them in their answer: by the form recorded there, else
 * with a digest of its facts, so an answer about a place that has changed since does not count.
 */
export function lookAlike(place: Place): documents.LookAlike {
  const facts = Object.values(place.facts).map((f) => f.id).sort().join();
  return { ref: place.forms[0]?.id ?? `${place.key}#${createHash('sha256').update(facts).digest('hex').slice(0, 12)}`, place: place.key };
}
export const isNamed = (place: Place, refs: string[]) => refs.includes(lookAlike(place).ref) || place.forms.some((f) => refs.includes(f.id));

export type Answer = Pick<documents.FormDecision, 'separateFrom' | 'sameAs'>;
export type Found = { place: Place } | { doubt: 'possible_duplicate' | 'unclear_match'; resembles: documents.LookAlike[] };

/** Every place a form could belong to, or be the same as. */
const placesLike = (kind: Kind, form: Values, places: Place[]) => places.filter((p) => ['exact', 'match', 'ask'].includes(relateTo(kind, form, p)));
export const lookAlikes = (kind: Kind, form: Values, places: Place[]) => placesLike(kind, form, places).map(lookAlike);

/** The place for a form, or what a person has to answer first. Null when there is no place left, or the answer fits nothing. */
export function findPlace(kind: Kind, form: Values, places: Place[], { separateFrom, sameAs }: Answer): Found | null {
  const by = (...relations: string[]) => places.filter((p) => relations.includes(relateTo(kind, form, p)));
  const alike = placesLike(kind, form, places);
  const doubt = (): Found => ({
    doubt: alike.some((p) => [valuesAt(p), ...p.forms.map((f) => f.values)].some((v) => sharesAmount(kind, form, v))) ? 'possible_duplicate' : 'unclear_match',
    resembles: alike.map(lookAlike),
  });
  const empty = by('empty')[0];
  const at = (place: Place | undefined): Found | null => (place ? { place } : null);

  if (sameAs !== undefined) return at(alike.find((p) => isNamed(p, [sameAs]))) ?? (alike.length > 0 ? doubt() : null);
  if (separateFrom) return alike.every((p) => isNamed(p, separateFrom)) ? at(empty) : doubt();

  const exact = by('exact');
  const best = exact.length > 0 ? exact : by('match');
  // Beside an exact match, only what could also be this paper is worth a question.
  const others = by('ask').filter((p) => exact.length === 0 || p.forms.length > 0 || sharesAmount(kind, form, valuesAt(p)));
  return best.length > 1 || others.length > 0 ? doubt() : at(best[0] ?? empty);
}
