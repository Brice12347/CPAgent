import { z } from 'zod';
import { cases, consent, type documents } from '@cpagent/contracts';
import { HttpError, type ServiceClient } from '@cpagent/service-kit';
import type { AnalyzeResult } from './mapping.ts';

/** What the documents service needs from other services. Tests replace these with stubs. */
export type DocumentsPorts = {
  getCase(caseId: string): Promise<cases.CaseAccess | null>;
  consentStatus(caseId: string): Promise<consent.ConsentStatus>;
  /** What the case holds: the only source for what is accepted, and where. */
  record(caseId: string): Promise<cases.CaseRecord>;
  /** Records a whole form or nothing. */
  recordForm(caseId: string, req: cases.RecordFormRequest): Promise<void>;
  /** Takes back a form that added no facts. */
  withdrawForm(caseId: string, formId: string, req: cases.WithdrawFormRequest): Promise<void>;
};

/** Which document a stored file belongs to. The encryption is bound to it. */
export type FileRef = { id: string; tenantId: string; caseId: string };

/** Keeps uploaded files, encrypted. */
export type FileStorage = {
  put(ref: FileRef, bytes: Buffer): Promise<void>;
  get(ref: FileRef): Promise<Buffer | null>;
  delete(ref: FileRef): Promise<void>;
};

export type MalwareScanner = {
  scan(bytes: Buffer): Promise<{ clean: boolean }>;
};

/**
 * Reads tax forms. The answer has the shape of Azure Document Intelligence's analyze result, and
 * holds SSNs: it goes straight to mapAnalyzeResult and is never stored, logged or passed on.
 */
export type DocumentReader = {
  read(file: { bytes: Buffer; mediaType: documents.MediaType }): Promise<AnalyzeResult>;
};

export function remotePorts(client: ServiceClient): DocumentsPorts {
  return {
    async getCase(caseId) {
      try {
        return await client.request('case', { method: 'GET', path: `/internal/cases/${caseId}`, schema: cases.CaseAccess });
      } catch (err) {
        if (err instanceof Error && 'upstreamStatus' in err && err.upstreamStatus === 404) return null;
        throw err;
      }
    },
    consentStatus: (caseId) =>
      client.request('consent', { method: 'GET', path: `/internal/cases/${caseId}/consent-status`, schema: consent.ConsentStatus }),
    record: (caseId) => client.request('case', { method: 'GET', path: `/internal/cases/${caseId}/record`, schema: cases.CaseRecord }),
    async recordForm(caseId, req) {
      await decided(client.request('case', { method: 'POST', path: `/internal/cases/${caseId}/forms`, body: req, schema: cases.RecordedForm }));
    },
    async withdrawForm(caseId, formId, req) {
      await decided(client.request('case', { method: 'POST', path: `/internal/cases/${caseId}/forms/${formId}/withdraw`, body: req, schema: z.object({ withdrawn: z.boolean() }) }));
    },
  };
}

/** The case service's refusals are answers for the person, not failures. */
async function decided<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (err) {
    if (err instanceof HttpError && err.upstreamStatus === 409) throw new HttpError(409, err.code);
    throw err;
  }
}
