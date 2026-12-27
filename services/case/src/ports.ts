import { consent, identity } from '@cpagent/contracts';
import type { ServiceClient } from '@cpagent/service-kit';

/** What the case service needs from other services. Tests replace these with stubs. */
export type CasePorts = {
  getUser(userId: string): Promise<identity.UserSummary | null>;
  consentStatus(caseId: string): Promise<consent.ConsentStatus>;
};

export function remotePorts(client: ServiceClient): CasePorts {
  return {
    async getUser(userId) {
      try {
        return await client.request('identity', { method: 'GET', path: `/internal/users/${userId}`, schema: identity.UserSummary });
      } catch (err) {
        if (err instanceof Error && 'upstreamStatus' in err && err.upstreamStatus === 404) return null;
        throw err;
      }
    },
    consentStatus(caseId) {
      return client.request('consent', {
        method: 'GET',
        path: `/internal/cases/${caseId}/consent-status`,
        schema: consent.ConsentStatus,
      });
    },
  };
}
