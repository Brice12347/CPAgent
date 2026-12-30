import { stageName } from './moves.ts';
import type { Case, Client, Invitation, Unread } from './types.ts';

/** One line of the client list: a client with one of their returns, or without any, or an invitation. */
export type ClientRow = {
  id: string;
  name: string;
  email: string;
  taxYear: number | null;
  stage: string;
  /** When it got there, or when an invitation runs out. */
  since: { word: string; at: string };
  action: { type: 'open'; caseId: string } | { type: 'none' } | { type: 'withdraw'; invitationId: string; over: boolean };
  /** Messages from the client that the CPA has not read. */
  unread: number;
  /** The years a return can still be opened for. Once per client, at their newest return. */
  newReturn: { clientId: string; years: number[] } | null;
};
export type ClientGroup = { id: 'you' | 'client' | 'invited' | 'closed'; title: string; hint: string; rows: ClientRow[] };

const newestFirst = (a: ClientRow, b: ClientRow) => b.since.at.localeCompare(a.since.at);
const oldestFirst = (a: ClientRow, b: ClientRow) => a.since.at.localeCompare(b.since.at);

/** The list, with what waits for the CPA first and the longest wait at its top. */
export function groupClients(clients: readonly Client[], cases: readonly Case[], invitations: readonly Invitation[], unread: readonly Unread[], now: Date): ClientGroup[] {
  const byId = new Map(clients.map((c) => [c.id, c]));
  const newReturn = (clientId: string): ClientRow['newReturn'] => {
    const taken = cases.filter((c) => c.clientUserId === clientId).map((c) => c.taxYear);
    const years = taxYears(now).filter((y) => !taken.includes(y));
    return years.length > 0 ? { clientId, years } : null;
  };
  const waiting = (c: Case) => unread.find((u) => u.caseId === c.id)?.count ?? 0;
  const newest = (c: Case) => !cases.some((o) => o.clientUserId === c.clientUserId && o.taxYear > c.taxYear);
  const row = (c: Case): ClientRow => {
    const client = byId.get(c.clientUserId);
    return {
      id: c.id,
      name: client?.displayName ?? 'Unknown client',
      email: client?.email ?? '',
      taxYear: c.taxYear,
      stage: stageName[c.status],
      since: { word: 'since', at: c.updatedAt },
      action: { type: 'open', caseId: c.id },
      unread: waiting(c),
      newReturn: client && newest(c) ? newReturn(client.id) : null,
    };
  };
  const of = (...statuses: Case['status'][]) => cases.filter((c) => statuses.includes(c.status)).map(row);
  /** Wherever a return stands, a message nobody has read waits for the CPA. */
  const written = of('open', 'interviewing', 'closed').filter((r) => r.unread > 0);
  const quiet = (rows: ClientRow[]) => rows.filter((r) => r.unread === 0);
  const without = clients
    .filter((c) => !cases.some((k) => k.clientUserId === c.id))
    .map((c): ClientRow => ({ id: c.id, name: c.displayName, email: c.email, taxYear: null, stage: 'Joined, no return yet', since: { word: 'since', at: c.createdAt }, action: { type: 'none' }, unread: 0, newReturn: newReturn(c.id) }));
  const invited = invitations
    .filter((i) => i.status === 'pending')
    .map((i): ClientRow => {
      const over = new Date(i.expiresAt) <= now;
      return { id: i.id, name: i.displayName, email: i.email, taxYear: null, stage: over ? 'Invitation ran out' : 'Invited', since: { word: over ? 'on' : 'until', at: i.expiresAt }, action: { type: 'withdraw', invitationId: i.id, over }, unread: 0, newReturn: null };
    });
  const groups: ClientGroup[] = [
    { id: 'you', title: 'Waiting for you', hint: 'Returns to review, new messages, and clients who need a return opened.', rows: [...of('submitted').sort(oldestFirst), ...written.sort(oldestFirst), ...without.sort(oldestFirst), ...of('in_review').sort(oldestFirst)] },
    { id: 'client', title: 'With your clients', hint: 'They have not started, or are answering questions.', rows: quiet(of('interviewing', 'open')).sort(newestFirst) },
    { id: 'invited', title: 'Invited', hint: 'They have not joined yet.', rows: invited.sort(newestFirst) },
    { id: 'closed', title: 'Closed', hint: 'Finished returns. You can still read them.', rows: quiet(of('closed')).sort(newestFirst) },
  ];
  return groups.filter((g) => g.rows.length > 0);
}

/** The tax years a return can be opened for, newest first. The case service takes none before 2020. */
export const taxYears = (now: Date) => Array.from({ length: now.getFullYear() - 2019 }, (_, i) => now.getFullYear() - i);
/** From November on, a new return is usually for the year that is ending; before that, for the last one. */
export const usualTaxYear = (now: Date) => (now.getMonth() >= 10 ? now.getFullYear() : now.getFullYear() - 1);
