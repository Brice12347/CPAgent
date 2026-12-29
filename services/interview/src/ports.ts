import { z } from 'zod';
import { cases, consent, llm, vault } from '@cpagent/contracts';
import type { ServiceClient } from '@cpagent/service-kit';

/** What the interview needs from other services. Tests replace these with stubs. */
export type InterviewPorts = {
  getCase(caseId: string): Promise<cases.CaseAccess | null>;
  setStatus(caseId: string, status: cases.CaseStatus): Promise<void>;
  listFacts(caseId: string): Promise<cases.Fact[]>;
  recordFact(caseId: string, req: cases.RecordFactRequest): Promise<void>;
  consentStatus(caseId: string): Promise<consent.ConsentStatus>;
  listIdentifiers(caseId: string): Promise<vault.IdentifierSummary[]>;
  /** How many tax forms the client added are being read or wait for their decision. */
  formsWaiting(caseId: string): Promise<number>;
  chat(req: llm.ChatRequest): Promise<llm.ChatResponse>;
};

const is404 = (err: unknown) => err instanceof Error && 'upstreamStatus' in err && err.upstreamStatus === 404;

export function remotePorts(client: ServiceClient): InterviewPorts {
  return {
    async getCase(caseId) {
      try {
        return await client.request('case', { method: 'GET', path: `/internal/cases/${caseId}`, schema: cases.CaseAccess });
      } catch (err) {
        if (is404(err)) return null;
        throw err;
      }
    },
    async setStatus(caseId, status) {
      await client.request('case', { method: 'POST', path: `/cases/${caseId}/status`, body: { status }, schema: cases.Case });
    },
    listFacts: (caseId) => client.request('case', { method: 'GET', path: `/cases/${caseId}/facts`, schema: z.array(cases.Fact) }),
    async recordFact(caseId, req) {
      await client.request('case', { method: 'POST', path: `/cases/${caseId}/facts`, body: req, schema: cases.Fact });
    },
    consentStatus: (caseId) =>
      client.request('consent', { method: 'GET', path: `/internal/cases/${caseId}/consent-status`, schema: consent.ConsentStatus }),
    listIdentifiers: (caseId) =>
      client.request('vault', { method: 'GET', path: `/cases/${caseId}/identifiers`, schema: z.array(vault.IdentifierSummary) }),
    async formsWaiting(caseId) {
      try {
        return (await client.request('documents', { method: 'GET', path: `/internal/cases/${caseId}/waiting`, schema: z.object({ waiting: z.number() }) })).waiting;
      } catch {
        // Not worth stopping an interview for: the CPA can still accept the forms afterwards.
        return 0;
      }
    },
    chat: (req) =>
      client.request('llm-gateway', { method: 'POST', path: '/internal/chat', body: req, schema: llm.ChatResponse, timeoutMs: 90_000 }),
  };
}
