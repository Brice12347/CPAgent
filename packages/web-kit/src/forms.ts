import type { documents } from '@cpagent/contracts';
import { formTitle, isName, shown } from '@cpagent/findings/names.ts';

export { boxName, formTitle, isBusy, isName, notReadText, shown } from '@cpagent/findings/names.ts';

/**
 * How a person's decision on a tax form is put to the documents service, and how forms and boxes
 * are named. Both apps use this: a wrong answer about a look-alike counts income twice.
 */

export type TaxForm = documents.DocumentForm;
export type LookAlike = documents.LookAlike;

export const isAsked = (form: Pick<TaxForm, 'flags' | 'decision'>) => form.decision === null && (form.flags.includes('possible_duplicate') || form.flags.includes('unclear_match'));

/** A person's answer: a look-alike's ref, or separate from all that were shown. */
export type Answer = { same: string } | { separate: true };

/**
 * The decision to send for a form. A copy of a form in the same file, which is not in the answers
 * yet, is simply not used: there is nothing in the case it could be the same as.
 */
export function decisionFor(form: Pick<TaxForm, 'id'>, drop: readonly string[], answer: Answer | null, likes: readonly LookAlike[]): documents.FormDecision {
  const base = { id: form.id, decision: 'accept' as const, drop: [...drop] };
  if (!answer) return base;
  if ('separate' in answer) return { ...base, separateFrom: likes.map((l) => l.ref) };
  return likes.find((l) => l.ref === answer.same)?.place === null ? { id: form.id, decision: 'reject', drop: [] } : { ...base, sameAs: answer.same };
}

/** The list in a refusal that asks about look-alikes, or null for any other refusal. */
export function questionIn(error: string, body: unknown): LookAlike[] | null {
  if (error !== 'possible_duplicate' && error !== 'unclear_match') return null;
  const list = body && typeof body === 'object' && 'resembles' in body ? body.resembles : null;
  return Array.isArray(list) ? (list as LookAlike[]) : null;
}

type Collected = { key: string; group: string; label: string; value: string };
export type Alike = { ref: string; title: string; rows: Array<{ label: string; value: string }>; /** Another form of the same file, which is not in the answers yet. */ sameFile: boolean; /** False when there is nothing to show, so nobody can say whether it is the same. */ known: boolean };

/** What a look-alike is, in the recorded answers or among the other forms of its file. */
export function alikeOf(like: LookAlike, collected: readonly Collected[], forms: readonly TaxForm[]): Alike {
  const { ref, place } = like;
  const here = place === null ? [] : collected.filter((c) => c.key.startsWith(`${place}.`));
  if (here.length > 0) {
    return { ref, title: here[0]!.group, rows: here.filter((c) => !isName(c.key.slice(c.key.lastIndexOf('.') + 1))).map(({ label, value }) => ({ label, value })), sameFile: false, known: true };
  }
  // Another form of this file, or one accepted a moment ago that the answers do not show yet.
  const twin = forms.find((f) => f.id === ref || (place !== null && f.items.some((i) => i.key?.startsWith(`${place}.`))));
  if (!twin) return { ref, title: 'A form already in the answers', rows: [], sameFile: false, known: false };
  const rows = twin.items.flatMap((i) => (typeof i.value === 'number' ? [{ label: i.label, value: shown(i.value) }] : []));
  return { ref, title: place === null ? `${formTitle(twin)}, also in this file` : formTitle(twin), rows, sameFile: place === null, known: true };
}
