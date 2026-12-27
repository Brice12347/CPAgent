import { audit, identity } from '@cpagent/contracts';
import type { ResolvePrincipal } from './auth.ts';
import type { ServiceClient } from './service-client.ts';
import { findIdentifiers } from './sensitive.ts';

/** Records an audit event. Callers await it: if the audit log cannot be written, the action fails. */
export type AuditPort = {
  record(event: audit.AuditEventInput): Promise<void>;
};

export function remoteAudit(client: ServiceClient): AuditPort {
  return {
    async record(event) {
      if (findIdentifiers(event.metadata ?? {}).length > 0) {
        throw new Error('Audit metadata must not contain identifiers');
      }
      await client.request('audit', { method: 'POST', path: '/internal/events', body: event, schema: audit.RecordedAuditEvent });
    },
  };
}

/** Looks up a signed-in user's account in the identity service. */
export function remotePrincipalResolver(client: ServiceClient): ResolvePrincipal {
  return async (subject) => {
    try {
      return await client.request('identity', {
        method: 'POST',
        path: '/internal/principals/resolve',
        body: { subject },
        schema: identity.Principal,
      });
    } catch (err) {
      if (err instanceof Error && 'upstreamStatus' in err && err.upstreamStatus === 404) return null;
      throw err;
    }
  };
}
