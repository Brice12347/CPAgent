import type { documents } from '@cpagent/contracts';
import type { InterviewState } from './types.ts';

/**
 * What the page says about a client's tax forms, and what it sends back. Everything here is plain
 * wording and small decisions, so it can be tested without a browser.
 */

export type TaxDocument = documents.Document;
export type TaxDocumentDetail = documents.DocumentDetail;
export type TaxForm = documents.DocumentForm;
export type TaxItem = documents.DocumentItem;
export type LookAlike = documents.LookAlike;
type Collected = NonNullable<InterviewState['collected']>[number];

export const MAX_BYTES = 10 * 1024 * 1024;
export const FILE_TYPES = ['application/pdf', 'image/png', 'image/jpeg'] as const;
export const isFileType = (type: string): type is (typeof FILE_TYPES)[number] => (FILE_TYPES as readonly string[]).includes(type);

const KINDS: Record<documents.FormKind, string> = { w2: 'W-2', '1099_int': '1099-INT', '1099_div': '1099-DIV' };

/** Why a file is refused before it is sent. Null when it may go. */
export function fileProblem(file: { type: string; size: number }): string | null {
  if (!isFileType(file.type)) return 'unsupported_file';
  if (file.size === 0) return 'file_required';
  return file.size > MAX_BYTES ? 'file_too_large' : null;
}

// ---- Wording ----

const PROBLEMS: Record<string, string> = {
  unsupported_file: 'This file cannot be read. Add a PDF, a PNG or a JPEG.',
  file_required: 'This file is empty. Choose another one.',
  file_too_large: 'This file is larger than 10 MB. Take a smaller photo, or save the page as a PDF.',
  duplicate_document: 'You have already added this file.',
  too_many_documents: 'You have added 50 files, which is the most we can take. Your CPA can help with the rest.',
  consent_required: 'Forms can be added once your consent is in place. Reload the page to see where it stands.',
  case_locked: 'Your answers are with your CPA now, so your forms can no longer be changed here.',
  case_closed: 'This return is closed. Contact your CPA.',
  case_changed: 'Your answers have changed since this was opened. Look at the form again, then accept it.',
  name_required: 'The form needs the name of the employer or payer. Keep that line, or do not use the form.',
  nothing_to_accept: 'Every line is left out, so there is nothing to accept. Put a line back, or do not use the form.',
  wrong_tax_year: 'This form is for another year, so it cannot be used for this return.',
  too_many_forms: 'There is no room for another form of this kind. Your CPA can add it.',
  already_recorded: 'This form is already in your answers. If something is wrong, tell your CPA.',
  document_in_use: 'Something from this file is already in your answers, so it cannot be removed. If it is wrong, tell your CPA.',
  already_rejected: 'This file has already been removed.',
  not_in_review: 'This file has changed since it was opened. It has been updated here.',
  not_failed: 'This file has changed since it was opened. It has been updated here.',
  document_not_found: 'This file is no longer here.',
  unauthenticated: 'Your session has ended. Sign in again.',
  network: 'You appear to be offline. Check your connection, then try again.',
};
const UNAVAILABLE = 'That did not go through. Try again in a minute.';
export const problemText = (code: string): string => PROBLEMS[code] ?? UNAVAILABLE;

/** Why a file could not be read, and whether trying the same file again can help. */
export function failureOf(reason: string | null): { text: string; retry: boolean } {
  switch (reason) {
    case 'no_known_form':
      return { text: 'We found no W-2, 1099-INT or 1099-DIV in this file. If it is one of these, add a clearer photo or a PDF.', retry: false };
    case 'file_missing':
      return { text: 'The file did not reach us whole. Remove it and add it again.', retry: false };
    case 'identifier_found':
      return { text: 'A Social Security number or account number was in an unexpected place, so nothing was kept from this file. Type the amounts in the chat instead.', retry: false };
    case 'consent_required':
      return { text: 'It was not read, because your consent is no longer in place.', retry: false };
    case 'case_closed':
      return { text: 'It was not read, because this return is closed.', retry: false };
    default:
      return { text: 'Something went wrong while reading it. The file itself may be fine.', retry: true };
  }
}

export const isBusy = (d: Pick<TaxDocument, 'status'>) => d.status === 'uploaded' || d.status === 'scanning' || d.status === 'reading';

/** `closed` is true once the answers are with the CPA: then nothing waits for the client any more. */
export function statusText(d: Pick<TaxDocument, 'status'>, closed = false): string {
  switch (d.status) {
    case 'uploaded':
    case 'scanning':
      return 'Being checked';
    case 'reading':
      return 'Being read';
    case 'needs_review':
      return closed ? 'Your CPA will look at it' : 'Ready for you to check';
    case 'confirmed':
      return 'Done';
    case 'failed':
      return 'Could not be read';
    case 'rejected':
      return 'Refused and deleted: the file did not pass our safety check';
  }
}

/** Files the client removed are gone from the list. One refused as unsafe stays, to say why. */
export const isListed = (d: TaxDocument) => d.status !== 'rejected' || d.reason === 'malware';

/**
 * The one line above the message box, or null when there is nothing to say. `notAdded` counts files
 * that were refused or did not arrive, until the client dismisses them. `seen` holds failures
 * already looked at.
 */
export function stripOf(list: readonly TaxDocument[], sending: number, notAdded = 0, seen: ReadonlySet<string> = new Set()): { text: string; waiting: boolean; action: string } | null {
  const ready = list.filter((d) => d.status === 'needs_review').length;
  const missed = notAdded === 0 ? null : notAdded === 1 ? 'A file was not added' : `${notAdded} files were not added`;
  if (ready > 0) {
    const text = ready === 1 ? 'A tax form is ready to check' : `${ready} files are ready to check`;
    return missed ? { text: `${text}. ${missed}.`, waiting: true, action: 'Show' } : { text, waiting: true, action: ready === 1 ? 'Check it' : 'Check them' };
  }
  if (missed) return { text: missed, waiting: true, action: 'See why' };
  if (sending > 0) return { text: sending === 1 ? 'Sending your file' : `Sending ${sending} files`, waiting: false, action: 'Show' };
  if (list.some((d) => isListed(d) && (d.status === 'failed' || d.status === 'rejected') && !seen.has(d.id))) return { text: 'A file could not be read', waiting: true, action: 'See why' };
  const busy = list.filter(isBusy).length;
  return busy > 0 ? { text: busy === 1 ? 'Reading your file' : `Reading ${busy} files`, waiting: false, action: 'Show' } : null;
}

/** Seconds until the next look at files being read, or null to stop. Every look is audited, so they thin out. */
const LOOKS = [2, 3, 5, 8, 12, 20, ...Array<number>(18).fill(30)];
export const nextLook = (looks: number): number | null => LOOKS[looks] ?? null;

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const shown = (value: string | number) => (typeof value === 'number' ? dollars.format(value) : value);

const isName = (field: string) => field === 'employer_name' || field === 'payer';
const nameOf = (form: TaxForm) => form.items.find((i) => isName(i.field))?.value;
export function formTitle(form: TaxForm): string {
  const name = nameOf(form);
  return typeof name === 'string' ? `${KINDS[form.kind]} from ${name}` : KINDS[form.kind];
}

const FILES: Record<documents.MediaType, string> = { 'application/pdf': 'PDF', 'image/png': 'Picture', 'image/jpeg': 'Photo' };
/** A file is named by what is on it, else by when it was added. Its own name is never sent or stored. */
export function documentTitle(d: TaxDocument, detail?: TaxDocumentDetail): string {
  const [first, ...rest] = detail?.forms ?? [];
  if (first) return rest.length > 0 ? `${formTitle(first)}, and ${rest.length} more` : formTitle(first);
  const when = new Date(d.createdAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return `${FILES[d.mediaType]} added ${when}`;
}

/** "W-2 box 1" is "Box 1" under the title of its form. */
export const boxName = (box: string) => box.replace(/^(?:W-2|1099-[A-Z]+),?\s*/, '').replace(/^./, (c) => c.toUpperCase());

/** What stands out about a form as a whole. The question about a look-alike is asked separately. */
export function formNotes(form: TaxForm, taxYear: number): string[] {
  const text: Partial<Record<documents.FormFlag, string>> = {
    wrong_tax_year: `This form is for another year, so it cannot be used for your ${taxYear} return.`,
    tax_year_unreadable: `We could not read the year on this form. Check on your paper that it says ${taxYear}.`,
    corrected_form: 'This form is marked as corrected. Your CPA will see that.',
    territory_form: 'This W-2 is from a U.S. territory. Your CPA will look at it.',
    more_forms_than_answered: 'This is one more form of this kind than you told us about. Your CPA will see that.',
    copies_merged: 'The file held identical copies of this W-2. They count once.',
  };
  return form.flags.flatMap((f) => text[f] ?? []);
}

/** The note beside one box, and whether it needs a second look. */
export function itemNote(item: TaxItem, form: Pick<TaxForm, 'decision' | 'flags'>, leftOut: boolean, closed = false): { text: string; look: boolean } | null {
  // The interview asks for what is missing, but not about a form beyond the number the client gave,
  // and not once the answers are with the CPA.
  const next = closed || form.flags.includes('more_forms_than_answered') ? 'Your CPA will see that.' : 'CPAgent will ask you for it.';
  if (form.decision === 'accepted') {
    if (item.status === 'conflict') return { text: 'Your answers say something else. Your CPA will look at it.', look: false };
    if (item.status === 'matched') return { text: 'Same as your answer', look: false };
    if (item.status === 'rejected') return { text: 'Left out', look: false };
  }
  if (item.value === null) {
    if (item.flags.includes('identifier_removed')) return { text: 'Not kept: it looked like a private number', look: false };
    // Without a name the form cannot go in at all: nameProblem says what to do.
    return { text: form.decision !== null || isName(item.field) ? 'Could not be read' : `Could not be read. ${next}`, look: false };
  }
  if (form.decision === null && leftOut) return { text: isName(item.field) ? 'Left out' : `Left out. ${next}`, look: false };
  if (item.flags.includes('low_confidence')) {
    const look = form.decision === null && !closed;
    return { text: look ? 'Hard to read. Compare it with your paper.' : 'Hard to read. Your CPA will see that.', look };
  }
  return null;
}

/** The reader's own names, such as "SocialSecurityTips", are written as words. */
const inWords = (name: string) => (/^[A-Za-z0-9]+$/.test(name) && /[a-z][A-Z]/.test(name) ? name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase() : name);
export const notReadText = (n: documents.NotRead) => `${n.form}${n.box ? `, ${inWords(n.box)}` : ''}${n.amount === null ? '' : `: ${shown(n.amount)}`}`;

// ---- The question about a look-alike ----

export const isAsked = (form: Pick<TaxForm, 'flags' | 'decision'>) => form.decision === null && (form.flags.includes('possible_duplicate') || form.flags.includes('unclear_match'));

/**
 * Why a form cannot be accepted for want of a name, or null when it can. The service refuses a form
 * whose employer or payer it does not know, unless the answers have the name: when the client says
 * it is a form they told us about, or when the EIN is one of theirs.
 */
export function nameProblem(form: TaxForm, drop: readonly string[], answer: Answer | null, likes: readonly LookAlike[], collected: readonly Collected[]): string | null {
  const name = form.items.find((i) => isName(i.field));
  if (name && name.value !== null && !drop.includes(name.id)) return null;
  if (answer && 'same' in answer && likes.some((l) => l.ref === answer.same)) return null;
  const ein = form.items.find((i) => i.field === 'employer_ein' && i.value !== null && !drop.includes(i.id))?.value;
  if (ein !== undefined && collected.some((c) => c.key.endsWith('.employer_ein') && c.value === ein && collected.some((n) => n.key === c.key.replace(/employer_ein$/, 'employer_name')))) return null;
  if (name && name.value !== null) return PROBLEMS['name_required']!;
  const who = form.kind === 'w2' ? 'employer' : 'payer';
  return `The ${who}'s name could not be read, and the form cannot be used without it. Add a clearer photo, or tell CPAgent about this form in the chat.`;
}

export type Alike = { ref: string; title: string; rows: Array<{ label: string; value: string }>; /** Another form of the same file, which is not in the answers yet. */ sameFile: boolean; /** False when there is nothing to show, so nobody can say whether it is the same. */ known: boolean };

/** What a look-alike is, in the client's own answers or among the other forms of its file. */
export function alikeOf(like: LookAlike, collected: readonly Collected[], forms: readonly TaxForm[]): Alike {
  const { ref, place } = like;
  const here = place === null ? [] : collected.filter((c) => c.key.startsWith(`${place}.`));
  if (here.length > 0) {
    return { ref, title: here[0]!.group, rows: here.filter((c) => !isName(c.key.slice(c.key.lastIndexOf('.') + 1))).map(({ label, value }) => ({ label, value })), sameFile: false, known: true };
  }
  // Another form of this file, or one accepted a moment ago that the answers do not show yet.
  const twin = forms.find((f) => f.id === ref || (place !== null && f.items.some((i) => i.key?.startsWith(`${place}.`))));
  if (!twin) return { ref, title: 'A form already in your answers', rows: [], sameFile: false, known: false };
  const rows = twin.items.flatMap((i) => (typeof i.value === 'number' ? [{ label: i.label, value: shown(i.value) }] : []));
  return { ref, title: place === null ? `${formTitle(twin)}, also in this file` : formTitle(twin), rows, sameFile: place === null, known: true };
}

/** The client's answer: a look-alike's ref, or separate from all that were shown. */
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
