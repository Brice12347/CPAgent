import type { TaxDocument, TaxDocumentDetail, TaxForm, TaxItem } from './types.ts';
import { formTitle } from '@cpagent/web-kit/forms.ts';
import { identifierProblems } from '@cpagent/web-kit/identifiers.ts';

/** What the page says when something did not work, by the service's error code. */
const PROBLEMS: Record<string, string> = {
  ...identifierProblems,
  identifier_changed: 'Nothing was saved: this detail has changed since you opened the page. It is up to date now, so look at it again first.',
  unauthenticated: 'Your session has ended. Sign in again.',
  network: 'You appear to be offline. Check your connection, then try again.',
  timeout: 'This took too long. Reload the page to see whether it went through.',
  forbidden: 'This account may not do that.',
  case_exists: 'This client already has a return for that year.',
  client_not_found: 'This client is no longer in your practice.',
  invalid_transition: 'The return has moved on since you opened this page. It is up to date now.',
  status_changed: 'Nothing was changed: the return has moved on since you opened this page. It is up to date now, so look at it again first.',
  consent_required: 'This needs a valid consent. The client has to sign the current wording first.',
  case_closed: 'This return is closed, so nothing in it can change.',
  case_not_accepting_facts: 'This return no longer takes changes.',
  case_changed: 'The answers have just changed. Look at the form again, then decide.',
  fact_exists: 'This value has just changed. Look at the new one before you replace it.',
  nothing_to_supersede: 'This value has just changed. Look at it again.',
  identifier_not_allowed: 'This looks like it holds a Social Security or account number. Those belong only under Private details.',
  invalid_value: 'This is not a valid value for this item.',
  already_recorded: 'A value from this form is already in the return, so the form stays. Change the value itself if it is wrong.',
  document_in_use: 'A value from this file is in the return, so it cannot be removed.',
  name_required: 'The form needs the name of the employer or payer. Keep that box, or add the name to the answers first.',
  nothing_to_accept: 'Every box is left out. Keep at least one, or turn the form down.',
  too_many_forms: 'The return already has the most forms of this kind it can hold.',
  not_in_review: 'This file has just been dealt with. It is up to date now.',
  wrong_tax_year: 'This form is for another year, so its values cannot be used.',
  version_exists: 'There is already wording with this version name. Choose another one.',
  invitation_not_found: 'This invitation is no longer open.',
  file_not_found: 'The file is no longer there.',
  not_failed: 'This file has just been dealt with. It is up to date now.',
  already_rejected: 'This file has already been removed.',
  document_not_found: 'This file is no longer there.',
  identifier_not_found: 'This detail has just been replaced. Reload the page to see the new one.',
  consent_not_found: 'This consent could not be found.',
  not_scanned: 'The file has not been checked for malware yet, so it cannot be opened.',
  bad_request: 'Something in the form is not filled in correctly.',
};
export const problemText = (code: string): string => PROBLEMS[code] ?? 'That did not go through. Try again in a minute.';
/** For a part of the page that did not load. */
export const loadProblem = (code: string): string => (code === 'unauthenticated' ? PROBLEMS[code]! : code === 'network' ? PROBLEMS[code]! : 'The service did not answer. Nothing is lost.');

export function documentStatus(d: Pick<TaxDocument, 'status' | 'reason'>): string {
  switch (d.status) {
    case 'uploaded':
    case 'scanning':
      return 'Being checked for malware';
    case 'reading':
      return 'Being read';
    case 'needs_review':
      return 'Not decided yet';
    case 'confirmed':
      return 'Decided';
    case 'failed':
      return 'Could not be read';
    case 'rejected':
      return d.reason === 'malware' ? 'Refused as unsafe and deleted' : 'Removed and deleted';
  }
}

const FILES: Record<TaxDocument['mediaType'], string> = { 'application/pdf': 'PDF', 'image/png': 'Picture', 'image/jpeg': 'Photo' };
/** A file is named by what is on it. Its own name was never stored, because names often hold personal details. */
export function documentTitle(d: TaxDocument, detail?: TaxDocumentDetail): string {
  const [first, ...rest] = detail?.forms ?? [];
  return first ? (rest.length > 0 ? `${formTitle(first)}, and ${rest.length} more` : formTitle(first)) : `${FILES[d.mediaType]} without a known form`;
}

/** The state of one box, and whether it needs a second look. */
export function boxState(item: TaxItem, form: Pick<TaxForm, 'decision'>, leftOut = false): { text: string; look: boolean } {
  const unsure = item.flags.includes('low_confidence') ? `Hard to read${item.confidence === null ? '' : `, ${Math.round(item.confidence * 100)}% certain`}` : null;
  if (item.value === null) return { text: item.flags.includes('identifier_removed') ? 'Not kept: it looked like a private number' : 'Could not be read', look: false };
  if (leftOut) return { text: 'Left out', look: false };
  switch (item.status) {
    case 'recorded':
      return { text: unsure ? `In the answers. ${unsure}` : 'In the answers', look: unsure !== null };
    case 'matched':
      // The service takes 312 for 312.48 when one of them is in whole dollars.
      return { text: 'Agrees with the answer on file', look: false };
    case 'conflict':
      return { text: 'Differs from the answer on file', look: true };
    case 'rejected':
      return { text: form.decision === 'rejected' ? 'Not used' : 'Left out', look: false };
    default:
      return { text: unsure ?? 'Not accepted yet', look: unsure !== null };
  }
}

/** What stands out about a form as a whole. */
export function formNotes(form: TaxForm, taxYear: number): string[] {
  const text: Partial<Record<TaxForm['flags'][number], string>> = {
    wrong_tax_year: `This form is for another year, so it cannot be used for the ${taxYear} return.`,
    tax_year_unreadable: `The year could not be read. Check on the file that it says ${taxYear}.`,
    corrected_form: 'Marked as corrected.',
    territory_form: 'A W-2 of a U.S. territory.',
    more_forms_than_answered: 'One more form of this kind than the client said they have.',
    copies_merged: 'The file held identical copies. They count once.',
  };
  return form.flags.flatMap((f) => text[f] ?? []);
}

const DETAILS: Record<string, string> = {
  ssn: 'Social Security number',
  ssn_or_itin: 'Social Security number or ITIN',
  itin: 'ITIN',
  date_of_birth: 'Date of birth',
  bank_routing: 'Routing number',
  bank_account_type: 'Account type',
  bank_account: 'Account number',
};
const WHOSE: Record<string, string> = { taxpayer: 'Taxpayer', spouse: 'Spouse', refund: 'Refund account' };
export const detailName = (kind: string, subject: string) => `${WHOSE[subject] ?? subject}: ${DETAILS[kind] ?? kind}`;
const DETAIL_ORDER = ['ssn', 'itin', 'date_of_birth', 'bank_routing', 'bank_account_type', 'bank_account'];
const WHOSE_ORDER = ['taxpayer', 'spouse', 'refund'];
export const byDetail = (a: { kind: string; subject: string }, b: { kind: string; subject: string }) =>
  WHOSE_ORDER.indexOf(a.subject) - WHOSE_ORDER.indexOf(b.subject) || DETAIL_ORDER.indexOf(a.kind) - DETAIL_ORDER.indexOf(b.kind);

/** A revealed value, spaced for reading aloud or typing over. */
export function readable(kind: string, value: string): string {
  if ((kind === 'ssn' || kind === 'itin') && /^\d{9}$/.test(value)) return `${value.slice(0, 3)}-${value.slice(3, 5)}-${value.slice(5)}`;
  if (kind === 'bank_account_type') return value === 'savings' ? 'Savings' : 'Checking';
  return value;
}
