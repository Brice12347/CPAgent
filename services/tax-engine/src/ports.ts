import { cases } from '@cpagent/contracts';
import type { ServiceClient } from '@cpagent/service-kit';

/** What the tax engine needs from other services. Tests replace these with stubs. */
export type TaxEnginePorts = {
  getCase(caseId: string): Promise<cases.CaseAccess | null>;
  /** The active facts of a case and the forms accepted in it, as of one moment. */
  record(caseId: string): Promise<cases.CaseRecord>;
};

export function remotePorts(client: ServiceClient): TaxEnginePorts {
  return {
    async getCase(caseId) {
      try {
        return await client.request('case', { method: 'GET', path: `/internal/cases/${caseId}`, schema: cases.CaseAccess });
      } catch (err) {
        if (err instanceof Error && 'upstreamStatus' in err && err.upstreamStatus === 404) return null;
        throw err;
      }
    },
    record: (caseId) => client.request('case', { method: 'GET', path: `/internal/cases/${caseId}/record`, schema: cases.CaseRecord }),
  };
}
