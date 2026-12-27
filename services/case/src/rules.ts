import type { cases } from '@cpagent/contracts';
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

/** Statuses in which a caller may record facts. */
export function canRecordFacts(principal: Principal, status: CaseStatus): boolean {
  if (principal.kind === 'user') return principal.role === 'cpa' && status !== 'closed';
  return status === 'interviewing';
}
