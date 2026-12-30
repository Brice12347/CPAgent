import { describe, expect, it } from 'vitest';
import { groupClients, taxYears, usualTaxYear } from '../lib/clients.ts';
import type { Case, Client, Invitation } from '../lib/types.ts';

const NOW = new Date('2027-02-10T12:00:00Z');
const client = (id: string): Client => ({ id, tenantId: 't', role: 'client', email: `${id}@example.com`, displayName: id, createdAt: '2027-01-01T00:00:00Z' });
const kase = (clientUserId: string, status: Case['status'], updatedAt = '2027-02-01T00:00:00Z'): Case => ({ id: `${clientUserId}-${status}`, tenantId: 't', clientUserId, taxYear: 2026, status, createdAt: updatedAt, updatedAt });
const invite = (id: string, status: Invitation['status'], expiresAt: string): Invitation => ({ id, email: '', displayName: id, status, expiresAt, createdAt: '2027-01-20T00:00:00Z' });
const names = (g: ReturnType<typeof groupClients>) => Object.fromEntries(g.map((x) => [x.id, x.rows.map((r) => r.name)]));

describe('groupClients', () => {
  it('puts what waits for the CPA first, the longest wait at the top', () => {
    const groups = groupClients(
      ['new', 'late', 'soon', 'mine', 'busy', 'done'].map(client),
      [kase('soon', 'submitted', '2027-02-09T00:00:00Z'), kase('late', 'submitted', '2027-02-02T00:00:00Z'), kase('mine', 'in_review'), kase('busy', 'interviewing'), kase('done', 'closed')],
      [],
      [],
      NOW,
    );
    expect(groups[0]!.id).toBe('you');
    expect(names(groups)).toEqual({ you: ['late', 'soon', 'new', 'mine'], client: ['busy'], closed: ['done'] });
  });

  it('shows open invitations, also those that ran out, and no others', () => {
    const [g] = groupClients([], [], [invite('a', 'pending', '2027-03-01T00:00:00Z'), invite('b', 'pending', '2027-02-01T00:00:00Z'), invite('c', 'accepted', '2027-03-01T00:00:00Z'), invite('d', 'revoked', '2027-03-01T00:00:00Z')], [], NOW);
    expect(g!.rows.map((r) => [r.name, r.stage])).toEqual([['a', 'Invited'], ['b', 'Invitation ran out']]);
  });

  it('brings a return with new messages to the CPA, wherever it stands, and lists it once', () => {
    const cases = [kase('review', 'submitted'), kase('busy', 'interviewing'), kase('quiet', 'interviewing'), kase('done', 'closed')];
    const groups = groupClients(['review', 'busy', 'quiet', 'done'].map(client), cases, [], [{ caseId: 'busy-interviewing', count: 2 }, { caseId: 'done-closed', count: 1 }, { caseId: 'review-submitted', count: 3 }], NOW);
    expect(names(groups)).toEqual({ you: ['review', 'busy', 'done'], client: ['quiet'] });
    expect(groups[0]!.rows.map((r) => r.unread)).toEqual([3, 2, 1]);
  });

  it('keeps a return whose client is not in the list', () => {
    expect(groupClients([], [kase('gone', 'submitted')], [], [], NOW)[0]!.rows[0]!.name).toBe('Unknown client');
  });
});

describe('the years a return can still be opened for', () => {
  const at = (id: string, taxYear: number, status: Case['status'] = 'closed'): Case => ({ ...kase(id, status), id: `${id}-${taxYear}`, taxYear });
  const rows = (cases: Case[], clients = [client('a')]) => groupClients(clients, cases, [], [], NOW).flatMap((g) => g.rows);

  it('offers a client with a closed return every year they do not have', () => {
    expect(rows([at('a', 2026)])[0]!.newReturn).toEqual({ clientId: 'a', years: taxYears(NOW).filter((y) => y !== 2026) });
  });

  it('offers it once per client, at the newest return, also while one is running', () => {
    const [newest, older] = [at('a', 2026, 'interviewing'), at('a', 2025)];
    const all = rows([older, newest]);
    expect(all.filter((r) => r.newReturn).map((r) => r.taxYear)).toEqual([2026]);
    expect(all.find((r) => r.newReturn)!.newReturn!.years).not.toContain(2025);
  });

  it('offers nothing when every year is taken, or the client is unknown', () => {
    expect(rows(taxYears(NOW).map((y) => at('a', y))).every((r) => r.newReturn === null)).toBe(true);
    expect(rows([at('gone', 2026)], []).every((r) => r.newReturn === null)).toBe(true);
  });

  it('offers a client without a return every year', () => {
    expect(rows([])[0]!.newReturn).toEqual({ clientId: 'a', years: taxYears(NOW) });
  });
});

it('suggests the year that is ending from November on', () => {
  expect([usualTaxYear(new Date(2027, 1, 1)), usualTaxYear(new Date(2026, 11, 29))]).toEqual([2026, 2026]);
});
