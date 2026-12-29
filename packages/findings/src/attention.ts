import type { cases, documents } from '@cpagent/contracts';
import { labelOf, loaded, missingAnswers, sourceOf, valueText } from './facts.ts';
import { formTitle, isBusy, notReadText, shown } from './names.ts';
import { privateRows } from './private.ts';
import type { Evidence, Findable } from './types.ts';

type Fact = cases.Fact;
type TaxDocumentDetail = documents.DocumentDetail;
type TaxForm = documents.DocumentForm;

/**
 * What in a return needs the CPA. `decide` waits for a decision, `ask` is unresolved with the
 * client, and `check` is recorded but should be compared with the paper or taken note of.
 */
export type AttentionGroup = 'decide' | 'ask' | 'check';
export type Attention = {
  id: string;
  group: AttentionGroup;
  what: string;
  text: string;
  evidence: Evidence | null;
  /** A value the CPA can fill in right here. */
  fill?: string;
  /** A private detail the CPA can enter, by its line under Private details. */
  enter?: string;
};

export const attentionTitles: Record<AttentionGroup, string> = { decide: 'Decide', ask: 'Unresolved with the client', check: 'Check' };

const FORM_NOTES: Partial<Record<TaxForm['flags'][number], { what: string; text: string }>> = {
  corrected_form: { what: 'Corrected form', text: 'is marked as corrected.' },
  territory_form: { what: 'Territory W-2', text: 'is a W-2 of a U.S. territory.' },
  more_forms_than_answered: { what: 'One form more', text: 'is one more form of its kind than the client said they have.' },
  copies_merged: { what: 'Copies merged', text: 'was in the file more than once, the same in every box. It counts once.' },
  tax_year_unreadable: { what: 'Year not readable', text: 'has a year that could not be read.' },
};

const FAILURES: Record<string, string> = {
  no_known_form: 'No W-2, 1099-INT or 1099-DIV was found in it.',
  file_missing: 'The file did not arrive whole.',
  identifier_found: 'A Social Security number or account number was in an unexpected place, so nothing was kept.',
  consent_required: 'The consent was no longer valid when it was to be read.',
  case_closed: 'The return was closed before it was read.',
};
export const failureText = (reason: string | null) => FAILURES[reason ?? ''] ?? 'Something went wrong while reading it.';

/** Whether two forms say the same in every box both have, an amount among them. */
function sameValues(a: TaxForm, b: TaxForm): boolean {
  if (a.kind !== b.kind) return false;
  const both = a.items.flatMap((i) => {
    const other = b.items.find((o) => o.field === i.field)?.value;
    return i.value === null || other === null || other === undefined ? [] : [[i.value, other]];
  });
  return both.every(([x, y]) => x === y) && both.some(([x]) => typeof x === 'number' && x !== 0);
}

/** `active` is null when the recorded answers could not be loaded: then nothing is said about them. */
function fromDocument(d: TaxDocumentDetail, active: ReadonlyMap<string, Fact> | null, accepted: readonly TaxForm[], closed: boolean): Attention[] {
  const out: Attention[] = [];
  const at = (formId?: string, itemId?: string): Evidence => ({ type: 'document', documentId: d.id, ...(formId ? { formId } : {}), ...(itemId ? { itemId } : {}) });
  // A removed file has been deleted, and nothing on it can count any more.
  if (d.status === 'rejected') return out;
  if (d.status === 'failed') out.push({ id: `${d.id}-failed`, group: 'decide', what: 'File not read', text: failureText(d.reason), evidence: at() });
  for (const f of d.forms) {
    const title = formTitle(f);
    if (f.decision === null && d.status === 'needs_review' && !closed) {
      const other = f.flags.includes('wrong_tax_year');
      const alike = f.flags.includes('possible_duplicate') || f.flags.includes('unclear_match');
      out.push({
        id: f.id,
        group: 'decide',
        what: 'Form not accepted yet',
        text: `${title}. ${other ? 'It is for another year, so its values cannot be used.' : alike ? 'It looks like something already in the return: say whether it is the same form or a separate one.' : 'Its values do not count until it is accepted.'}`,
        evidence: at(f.id),
      });
      continue;
    }
    if (f.decision === 'rejected') {
      // Whoever turned it down, the paper is on file, and its income could be missing from the return.
      const copy = accepted.some((a) => sameValues(f, a));
      out.push({
        id: `${f.id}-not-used`,
        group: 'check',
        what: copy ? 'Copy not used' : 'Form not used',
        text: copy ? `${title} says the same as a form that is accepted, so it counts once.` : `${title} was turned down${f.flags.includes('wrong_tax_year') ? '. It is for another year' : ', so its values are not in the answers'}.`,
        evidence: at(f.id),
      });
      continue;
    }
    if (f.decision !== 'accepted') continue;
    for (const flag of f.flags) {
      const note = FORM_NOTES[flag];
      if (note) out.push({ id: `${f.id}-${flag}`, group: 'check', what: note.what, text: `${title} ${note.text}`, evidence: at(f.id) });
    }
    for (const i of f.items) {
      const where = `${i.label}, ${title}`;
      const fact = i.key ? active?.get(i.key) : undefined;
      if (i.status === 'conflict' && i.value !== null && fact?.source.type === 'cpa' && f.acceptedAt && Date.parse(fact.createdAt) > Date.parse(f.acceptedAt)) {
        // Recorded by the CPA after the form was accepted: they have seen both values. The tax engine has the same rule.
        out.push({ id: i.id, group: 'check', what: 'Settled by you', text: `${where}: the form says ${shown(i.value)}, and you recorded ${valueText(fact.key, fact.value)}.`, evidence: at(f.id, i.id) });
      } else if (i.status === 'conflict' && i.value !== null) {
        out.push({ id: i.id, group: 'decide', what: 'Two different values', text: `${where}: the form says ${shown(i.value)}, ${active === null ? 'and the answer on file is another one, but the answers could not be loaded' : `on file is ${fact ? valueText(fact.key, fact.value) : 'nothing'}`}.`, evidence: at(f.id, i.id), ...(i.key && active ? { fill: i.key } : {}) });
      } else if ((i.status === 'missing' || i.status === 'rejected') && i.key && !fact) {
        out.push({ id: i.id, group: 'ask', what: 'Box without a value', text: `${where}: ${i.status === 'missing' ? 'could not be read' : 'was read wrong and left out'}${active ? ', and nobody has given it' : '. The answers could not be loaded, so somebody may have given it'}.`, evidence: at(f.id, i.id), ...(active ? { fill: i.key } : {}) });
      } else if (i.status === 'missing' && fact?.source.type === 'answer') {
        out.push({ id: i.id, group: 'check', what: 'Not compared with the paper', text: `${where}: the box could not be read, so ${valueText(fact.key, fact.value)} rests on the chat alone.`, evidence: at(f.id, i.id) });
      } else if (i.status === 'recorded' && i.flags.includes('low_confidence')) {
        out.push({ id: i.id, group: 'check', what: 'Hard to read', text: `${where}: read as ${i.value === null ? 'nothing' : shown(i.value)}${i.confidence === null ? '' : `, ${Math.round(i.confidence * 100)}% certain`}.`, evidence: at(f.id, i.id) });
      }
    }
  }
  d.notRead.forEach((n, i) => out.push({ id: `${d.id}-not-read-${i}`, group: 'check', what: n.box === null ? 'Form not read' : 'Box not read', text: `${notReadText(n)}. It is on the paper and not in the answers.`, evidence: at() }));
  return out;
}

/** The parts of a return that could not be loaded, so the list may be incomplete. */
export function missingParts(file: Findable): string[] {
  const parts: Array<[string, { ok: boolean }]> = [
    ['the notes from the interview', file.notes],
    ['the recorded answers', file.facts],
    ['the tax forms', file.documents],
    ['the private details', file.identifiers],
    ['the consent', file.consents],
  ];
  const docs = file.documents.ok && file.documents.data.some((d) => !d.detail.ok) ? ['one or more tax forms'] : [];
  return [...parts.flatMap(([name, p]) => (p.ok ? [] : [name])), ...docs];
}

/** Everything that needs attention, the decisions first. */
export function attentionOf(file: Findable, now: Date): Attention[] {
  const facts = file.facts.ok ? file.facts.data : [];
  const active = new Map(facts.filter((f) => f.status === 'active').map((f) => [f.key, f]));
  const closed = file.case.status === 'closed';
  const out: Attention[] = [];

  const consent = file.consents.ok ? file.consents.data[0] : undefined;
  if (consent?.revokedAt) out.push({ id: 'consent-revoked', group: 'decide', what: 'Consent withdrawn', text: 'The client has withdrawn their consent. The interview cannot go on.', evidence: null });
  else if (consent && !closed && new Date(consent.expiresAt) <= now) out.push({ id: 'consent-over', group: 'decide', what: 'Consent ran out', text: 'The interview cannot go on until the client signs again.', evidence: null });

  if (file.documents.ok) {
    const accepted = loaded(file.documents.data).flatMap((d) => d.forms.filter((f) => f.decision === 'accepted'));
    for (const { doc, detail } of file.documents.data) {
      if (detail.ok) out.push(...fromDocument(detail.data, file.facts.ok ? active : null, accepted, closed));
      if (isBusy(doc)) out.push({ id: `${doc.id}-busy`, group: 'check', what: 'File still being read', text: 'A tax form the client added is not ready yet. Reload the page in a minute.', evidence: { type: 'document', documentId: doc.id } });
    }
  }

  if (file.notes.ok) {
    const messages = file.interview.ok ? file.interview.data.messages : [];
    const details = file.documents.ok ? loaded(file.documents.data) : [];
    for (const n of file.notes.data) {
      const fact = n.factKey ? active.get(n.factKey) : undefined;
      // The client could not say, and nobody has filled it in since.
      const left = file.facts.ok && n.deferred && n.factKey !== null && !fact;
      // The box on the form that has no value either is the same gap: say it once, and lead to the box.
      const box = left ? out.findIndex((i) => i.what === 'Box without a value' && i.fill === n.factKey) : -1;
      const boxEvidence = box < 0 ? null : out.splice(box, 1)[0]!.evidence;
      out.push({
        id: n.id,
        group: n.kind === 'flag' ? 'check' : 'ask',
        what: left ? 'Left for you' : n.kind === 'flag' ? 'Flag' : n.kind === 'missing_document' ? 'Missing document' : 'Open question',
        text: left ? `${labelOf(n.factKey!)}. ${n.text}` : n.text,
        evidence: fact ? sourceOf(fact, messages, details).evidence : boxEvidence,
        ...(left ? { fill: n.factKey! } : {}),
      });
    }
  }

  // Once the interview is over, what nobody was asked or answered must not look complete.
  if (file.case.status === 'submitted' || file.case.status === 'in_review') {
    const told = new Set(out.map((i) => i.fill));
    const gaps = file.facts.ok ? missingAnswers(facts).filter((m) => !told.has(m.key)) : [];
    if (gaps.length > 0) out.push({ id: 'not-answered', group: 'ask', what: gaps.length === 1 ? 'No answer' : `${gaps.length} items without an answer`, text: `${gaps.map((m) => m.label).join(', ')}.`, evidence: null, fill: gaps[0]!.key });
    if (file.facts.ok && file.identifiers.ok) {
      const map = Object.fromEntries([...active].map(([key, f]) => [key, f.value]));
      const missing = privateRows(file.identifiers.data, map).filter((r) => r.detail === null);
      if (missing.length > 0) out.push({ id: 'not-entered', group: 'ask', what: missing.length === 1 ? 'Private detail not entered' : 'Private details not entered', text: `${missing.map((r) => r.name).join('; ')}.`, evidence: null, enter: missing[0]!.key });
    }
  }
  const order: AttentionGroup[] = ['decide', 'ask', 'check'];
  return out.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
}
