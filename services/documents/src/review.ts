import type { cases, documents } from '@cpagent/contracts';
import { KEY_PREFIX } from './mapping.ts';
import { MAX_SLOTS, findPlace, nameField, sameValue, type Slot } from './placement.ts';
import type { DocumentRow, FormWithItems } from './store.ts';

type Decision = documents.ReviewRequest['forms'][number];

export type PlannedForm = {
  form: FormWithItems;
  /** The place its values go to. Null for a rejected form. */
  index: number | null;
  dropped: string[];
  answer: 'separate' | 'same' | null;
  flags: documents.FormFlag[];
  /** What it could be the same as, when a person has to say. */
  resembles: number[];
  /** Why the request cannot be carried out. */
  refused: string | null;
};

/** What planning adds to the flags a form was read with, afresh each time. */
const PLANNED: readonly string[] = ['more_forms_than_answered', 'possible_duplicate', 'unclear_match'];

/** A place of the case as the start of its fact keys, for example income.w2[0]. */
export const slotKey = (kind: documents.FormKind, index: number) => `${KEY_PREFIX[kind]}[${index}]`;

export const isFrom = (doc: Pick<DocumentRow, 'id'>, f: cases.Fact) => f.source.type === 'document' && f.source.documentId === doc.id;

/**
 * Works out what a set of decisions would do, without doing it. Each form is placed after the ones
 * before it, so two copies in one request are noticed too.
 */
export function planReview(
  doc: Pick<DocumentRow, 'id'>,
  chosen: Array<{ form: FormWithItems; request: Decision }>,
  facts: cases.Fact[],
  held: Array<{ kind: documents.FormKind; item_index: number }>,
): PlannedForm[] {
  const slotsOf = (kind: documents.FormKind) =>
    [...Array(MAX_SLOTS).keys()].map((i) => {
      const start = `${slotKey(kind, i)}.`;
      const here = facts.filter((f) => f.key.startsWith(start));
      const accepted = held.some((h) => h.kind === kind && h.item_index === i);
      return {
        values: Object.fromEntries(here.map((f) => [f.key.slice(start.length), f.value])) as Slot['values'],
        held: accepted || here.some((f) => f.source.type === 'document'),
        /** Fields a review of this document recorded here before it stopped. */
        unfinished: accepted ? [] : here.filter((f) => isFrom(doc, f)).map((f) => f.key.slice(start.length)),
      };
    });
  const slots = { w2: slotsOf('w2'), '1099_int': slotsOf('1099_int'), '1099_div': slotsOf('1099_div') };

  return chosen.map(({ form, request }): PlannedForm => {
    const places = slots[form.kind];
    const own = form.flags.filter((f) => !PLANNED.includes(f));
    const plan: PlannedForm = { form, index: null, dropped: request.drop, answer: request.separate ? 'separate' : request.sameAs ? 'same' : null, flags: own, resembles: [], refused: null };
    const refuse = (refused: string): PlannedForm => ({ ...plan, refused });

    // To be accepted in another way, a form is rejected first. That is not possible once a fact came from it.
    if (form.items.some((i) => i.status === 'recorded') || (form.decision === 'accepted' && request.decision === 'accept')) return refuse('already_decided');
    if (request.drop.some((id) => !form.items.some((i) => i.id === id && i.value !== null))) return refuse('unknown_item');
    const read = Object.fromEntries(form.items.filter((i) => i.value !== null).map((i) => [i.field, i.value]));
    // An earlier review of this form that stopped halfway: it goes on where it was.
    const begun = places.findIndex((s) => s.unfinished.length > 0 && s.unfinished.every((f) => sameValue(s.values[f], read[f])));
    if (request.decision === 'reject') return begun >= 0 ? refuse('already_recorded') : plan;
    if (form.flags.includes('wrong_tax_year')) return refuse('wrong_tax_year');

    // A dropped box is wrong, so it says nothing about whose form it is.
    const values = Object.fromEntries(form.items.filter((i) => i.value !== null && !request.drop.includes(i.id)).map((i) => [i.field, i.value]));
    const sameAs = request.sameAs === undefined ? undefined : places.findIndex((_, i) => slotKey(form.kind, i) === request.sameAs);
    const found = begun >= 0 ? begun : findPlace(form.kind, values, places, { separate: request.separate, sameAs });
    if (found === null) return refuse(request.sameAs === undefined ? 'too_many_forms' : 'case_changed');
    if (typeof found === 'object') return { ...refuse(found.doubt), flags: [...own, found.doubt], resembles: found.resembles };

    const slot = places[found]!;
    const merged = { ...values, ...slot.values };
    const name = nameField(form.kind);
    // Without a name, the interview would ask for one and could be given another employer's.
    if (!merged[name]) return refuse('name_required');
    // Changed by someone after the earlier review stopped. Nothing more may go in.
    if (begun >= 0 && [name, 'employer_ein'].some((f) => slot.values[f] !== undefined && read[f] !== undefined && !sameValue(slot.values[f], read[f]))) return refuse('case_changed');
    places[found] = { values: merged, held: true, unfinished: [] };
    const count = facts.find((f) => f.key === `${KEY_PREFIX[form.kind]}_count`)?.value;
    return { ...plan, index: found, flags: typeof count === 'number' && found >= count ? [...own, 'more_forms_than_answered'] : own };
  });
}
