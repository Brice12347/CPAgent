import { z } from 'zod';
import { cases, tax, vault } from '@cpagent/contracts';
import { HttpError, type ServiceClient } from '@cpagent/service-kit';

/** What the forms service needs from other services. Tests replace these with stubs. */
export type FormsPorts = {
  getCase(caseId: string): Promise<cases.CaseAccess | null>;
  facts(caseId: string): Promise<cases.Fact[]>;
  computed(caseId: string): Promise<tax.CaseReturn>;
  /** The private details on file, masked. */
  identifiers(caseId: string): Promise<vault.IdentifierSummary[]>;
  /** The real value, or null when it is no longer the active one. The vault records it in the audit log. */
  reveal(identifierId: string, reason: string): Promise<string | null>;
};

const orNull = async <T>(request: Promise<T>): Promise<T | null> =>
  request.catch((err: unknown) => {
    if (err instanceof HttpError && err.upstreamStatus === 404) return null;
    throw err;
  });

export const remotePorts = (client: ServiceClient): FormsPorts => ({
  getCase: (caseId) => orNull(client.request('case', { method: 'GET', path: `/internal/cases/${caseId}`, schema: cases.CaseAccess })),
  facts: (caseId) => client.request('case', { method: 'GET', path: `/cases/${caseId}/facts`, schema: z.array(cases.Fact) }),
  computed: (caseId) => client.request('tax-engine', { method: 'GET', path: `/cases/${caseId}/return`, schema: tax.CaseReturn }),
  identifiers: (caseId) => client.request('vault', { method: 'GET', path: `/cases/${caseId}/identifiers`, schema: z.array(vault.IdentifierSummary) }),
  reveal: async (id, reason) => (await orNull(client.request('vault', { method: 'POST', path: `/identifiers/${id}/reveal`, body: { reason }, schema: vault.RevealedIdentifier })))?.value ?? null,
});
