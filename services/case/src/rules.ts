import type { Role, cases } from '@cpagent/contracts';
import type { Principal } from '@cpagent/service-kit';

type CaseStatus = cases.CaseStatus;

/** Which status changes are possible at all. */
const TRANSITIONS: Record<CaseStatus, CaseStatus[]> = {
  open: ['interviewing', 'closed'],
  interviewing: ['submitted', 'closed'],
  submitted: ['in_review', 'interviewing', 'closed'],
  in_review: ['interviewing', 'closed'],
  closed: [],
};

/** Changes the client, or the interview service on the client's behalf, may make. */
const CLIENT_TRANSITIONS: Array<[CaseStatus, CaseStatus]> = [
  ['open', 'interviewing'],
  ['interviewing', 'submitted'],
];

export function canTransition(principal: Principal, from: CaseStatus, to: CaseStatus): boolean {
  if (!TRANSITIONS[from].includes(to)) return false;
  if (principal.kind === 'user' && principal.role === 'cpa') return true;
  if (principal.kind === 'service' && principal.service !== 'interview') return false;
  return CLIENT_TRANSITIONS.some(([f, t]) => f === from && t === to);
}

/**
 * Whether a person may accept a document's form. The client may during the interview. The CPA may
 * until the case is closed, because papers often turn up late.
 */
export function canRecordForms(role: Role, status: CaseStatus): boolean {
  return role === 'cpa' ? status !== 'closed' : status === 'interviewing';
}

/** The boxes that say whose form a place is. */
const IDENTITY = new Set(['employer_name', 'employer_ein', 'payer']);

/**
 * True if a paper or the CPA stands behind a fact, so an answer in the chat may not replace it: the
 * two disagree, and the CPA decides. The same goes for the name a paper's amounts stand under.
 */
export function isConfirmed(fact: Pick<cases.Fact, 'key' | 'source'>, forms: Array<Pick<cases.RecordedForm, 'place' | 'boxes'>>): boolean {
  if (fact.source.type !== 'answer') return true;
  const dot = fact.key.lastIndexOf('.');
  const [place, field] = [fact.key.slice(0, dot), fact.key.slice(dot + 1)];
  return forms.some((f) => f.place === place && (IDENTITY.has(field) || f.boxes[field] === 'matched' || f.boxes[field] === 'recorded'));
}

/** Statuses in which a caller may record facts. */
export function canRecordFacts(principal: Principal, status: CaseStatus): boolean {
  if (principal.kind === 'user') return principal.role === 'cpa' && status !== 'closed';
  return status === 'interviewing';
}
