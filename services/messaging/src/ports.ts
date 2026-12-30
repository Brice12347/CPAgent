import { cases } from '@cpagent/contracts';
import type { ServiceClient } from '@cpagent/service-kit';

export type MessagingPorts = {
  getCase(caseId: string): Promise<cases.CaseAccess | null>;
};

export function remotePorts(client: ServiceClient): MessagingPorts {
  return {
    async getCase(caseId) {
      try {
        return await client.request('case', { method: 'GET', path: `/internal/cases/${caseId}`, schema: cases.CaseAccess });
      } catch (err) {
        if (err instanceof Error && 'upstreamStatus' in err && err.upstreamStatus === 404) return null;
        throw err;
      }
    },
  };
}
