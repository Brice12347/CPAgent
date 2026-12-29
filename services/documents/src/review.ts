import type { cases, documents } from '@cpagent/contracts';
import { KEY_PREFIX } from './mapping.ts';
import { findPlace, isNamed, lookAlikes, nameField, placesOf, sameValue, sharesAmount } from './placement.ts';
import type { FormWithItems, ItemRow } from './store.ts';

export const valuesOf = (form: FormWithItems, without: string[] = []) =>
  Object.fromEntries(form.items.flatMap((i) => (i.value === null || without.includes(i.id) ? [] : [[i.field, i.value]])));

/** What the plans of a review are made from. */
export type Situation = {
  record: cases.CaseRecord;
  /** What was read from the forms that are recorded, by form id: the boxes that were accepted. */
  read: ReadonlyMap<string, Record<string, unknown>>;
};

export type Plan =
  | { refused: string; resembles: documents.LookAlike[] }
  /** The form is recorded already, with this same content. */
  | { done: true }
  | { flags: documents.FormFlag[]; request: Omit<cases.RecordFormRequest, 'userId' | 'notAfter'> };

const refuse = (refused: string, resembles: documents.LookAlike[] = []): Plan => ({ refused, resembles });

/** Works out what accepting a form would record, without doing it. */
export function planForm(form: FormWithItems, decision: documents.FormDecision, { record, read }: Situation): Plan {
  if (decision.drop.some((id) => !form.items.some((i) => i.id === id && i.value !== null))) return refuse('unknown_item');
  // A dropped box is wrong, so it says nothing about whose form it is.
  const values = valuesOf(form, decision.drop);
  const kept = form.items.filter((i) => i.field in values);

  if (kept.length === 0) return refuse('nothing_to_accept');

  const recorded = record.forms.find((f) => f.formId === form.id);
  if (recorded) {
    const answer = decision.sameAs !== undefined ? 'same' : decision.separateFrom ? 'separate' : null;
    const same = kept.length === Object.keys(recorded.boxes).length && kept.every((i) => i.field in recorded.boxes) && (answer === null || answer === recorded.answer);
    return same ? { done: true } : refuse('already_recorded');
  }
  if (form.flags.includes('wrong_tax_year')) return refuse('wrong_tax_year');

  const places = placesOf(form.kind, record, read);
  const found = findPlace(form.kind, values, places, decision);
  if (!found) return refuse(decision.sameAs === undefined ? 'too_many_forms' : 'case_changed');
  if ('doubt' in found) return refuse(found.doubt, found.resembles);
  const { place } = found;
  // Without a name, the interview would ask for one and could be given another employer's.
  if (!(nameField(form.kind) in { ...values, ...place.facts })) return refuse('name_required');

  const count = record.facts.find((f) => f.key === `${KEY_PREFIX[form.kind]}_count`)?.value;
  return {
    flags: typeof count === 'number' && places.indexOf(place) >= count ? ['more_forms_than_answered'] : [],
    request: {
      formId: form.id,
      documentId: form.document_id,
      place: place.key,
      facts: kept
        .filter((i) => !place.facts[i.field])
        .map((i) => ({ field: i.field, value: i.value!, box: i.page ? `${i.box}, page ${i.page}` : i.box, confidence: i.confidence ?? 0 })),
      known: Object.fromEntries(kept.flatMap((i) => (place.facts[i.field] ? [[i.field, sameValue(place.facts[i.field]!.value, i.value) ? 'matched' : 'conflict']] : []))),
      answer: decision.sameAs !== undefined ? 'same' : decision.separateFrom ? 'separate' : null,
      separateFrom: places.filter((p) => isNamed(p, decision.separateFrom ?? [])).map((p) => p.key),
      // Every fact of this kind, also beyond the places used here: the case service compares them all.
      basis: Object.fromEntries(record.facts.flatMap((f) => (f.key.startsWith(`${KEY_PREFIX[form.kind]}[`) ? [[f.key, f.id]] : []))),
    },
  };
}

/** The case as it will be once a planned form is recorded, to plan the next one of the same request. */
export function afterwards(form: FormWithItems, plan: Plan, situation: Situation): Situation {
  if (!('request' in plan)) return situation;
  const { request } = plan;
  const at = new Date(0).toISOString();
  const boxes = { ...request.known, ...Object.fromEntries(request.facts.map((f) => [f.field, 'recorded' as const])) };
  const added = request.facts.map(
    (f): cases.Fact => ({
      id: `${form.id}.${f.field}`,
      caseId: form.case_id,
      key: `${request.place}.${f.field}`,
      value: f.value,
      source: { type: 'document', documentId: form.document_id, formId: form.id, field: f.box, confidence: f.confidence },
      status: 'active',
      supersedes: null,
      recordedBy: { type: 'service', id: 'documents' },
      createdAt: at,
    }),
  );
  const recorded: cases.RecordedForm = { formId: form.id, documentId: form.document_id, place: request.place, boxes, answer: request.answer, recordedBy: form.id, createdAt: at };
  return {
    record: { facts: [...situation.record.facts, ...added], forms: [...situation.record.forms, recorded] },
    read: new Map([...situation.read, [form.id, Object.fromEntries(Object.entries(valuesOf(form)).filter(([field]) => field in boxes))]]),
  };
}

/**
 * What a person would be asked about a form now: the look-alikes in the case, and those among the
 * other forms of its file, which are not in the case yet.
 */
export function previewForm(form: FormWithItems, siblings: FormWithItems[], situation: Situation): { flags: documents.FormFlag[]; resembles: documents.LookAlike[] } {
  const plan = planForm(form, { id: form.id, decision: 'accept', drop: [] }, situation);
  const values = valuesOf(form);
  const waiting = siblings.filter((s) => s.id !== form.id && s.kind === form.kind && !s.rejected && !situation.record.forms.some((f) => f.formId === s.id));
  const twins = waiting.filter((s) => sharesAmount(form.kind, values, valuesOf(s)));
  const asked = 'refused' in plan && plan.resembles.length > 0;
  // An answer has to cover all of them, so all are shown as soon as there is anything to ask.
  const inCase = asked || twins.length > 0 ? lookAlikes(form.kind, values, placesOf(form.kind, situation.record, situation.read)) : [];
  const resembles = [...inCase, ...twins.map((s) => ({ ref: s.id, place: null }))];
  if (asked) return { flags: [plan.refused as documents.FormFlag], resembles };
  // Of two equal forms in one file, the first can simply be accepted. The question is about the second.
  if (twins.some((s) => s.position < form.position)) return { flags: ['possible_duplicate'], resembles };
  return { flags: 'flags' in plan ? plan.flags : [], resembles };
}

/** How an accepted box stands today: the CPA or the interview may have changed the fact since. */
export function boxStatus(form: FormWithItems, item: ItemRow, recorded: cases.RecordedForm, record: cases.CaseRecord): documents.ItemStatus {
  if (!(item.field in recorded.boxes)) return 'rejected';
  const fact = record.facts.find((f) => f.key === `${recorded.place}.${item.field}`);
  if (fact?.source.type === 'document' && fact.source.formId === form.id) return 'recorded';
  return fact && sameValue(fact.value, item.value) ? 'matched' : 'conflict';
}

/** The number of a recorded form is more than the client said there are. Kept visible for the CPA. */
export function recordedFlags(form: FormWithItems, record: cases.CaseRecord): documents.FormFlag[] {
  const place = record.forms.find((f) => f.formId === form.id)!.place;
  const count = record.facts.find((f) => f.key === `${KEY_PREFIX[form.kind]}_count`)?.value;
  return typeof count === 'number' && Number(/\[(\d+)\]$/.exec(place)![1]) >= count ? ['more_forms_than_answered'] : [];
}
