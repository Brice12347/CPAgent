import { z } from 'zod';
import { cases, documents, interview, tax, vault } from '@cpagent/contracts';
import { HttpError, type ServiceClient } from '@cpagent/service-kit';

/** What the summary needs from other services. Tests replace these with stubs. */
export type SummaryPorts = {
  getCase(caseId: string): Promise<cases.CaseAccess | null>;
  /** Every fact, also the ones that were replaced. */
  facts(caseId: string): Promise<cases.Fact[]>;
  computed(caseId: string): Promise<tax.CaseReturn>;
  notes(caseId: string): Promise<interview.InterviewNote[]>;
  documents(caseId: string): Promise<documents.DocumentDetail[]>;
  /** Masked: only whether each one is on file matters here. */
  identifiers(caseId: string): Promise<vault.IdentifierSummary[]>;
};

export const remotePorts = (client: ServiceClient): SummaryPorts => ({
  getCase: (caseId) =>
    client.request('case', { method: 'GET', path: `/internal/cases/${caseId}`, schema: cases.CaseAccess }).catch((err: unknown) => {
      if (err instanceof HttpError && err.upstreamStatus === 404) return null;
      throw err;
    }),
  facts: (caseId) => client.request('case', { method: 'GET', path: `/cases/${caseId}/facts?history=true`, schema: z.array(cases.Fact) }),
  computed: (caseId) => client.request('tax-engine', { method: 'GET', path: `/cases/${caseId}/return`, schema: tax.CaseReturn }),
  notes: (caseId) => client.request('interview', { method: 'GET', path: `/internal/cases/${caseId}/notes`, schema: z.array(interview.InterviewNote) }),
  documents: (caseId) => client.request('documents', { method: 'GET', path: `/internal/cases/${caseId}/documents`, schema: z.array(documents.DocumentDetail) }),
  identifiers: (caseId) => client.request('vault', { method: 'GET', path: `/cases/${caseId}/identifiers`, schema: z.array(vault.IdentifierSummary) }),
});
