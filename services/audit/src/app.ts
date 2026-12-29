import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit } from '@cpagent/contracts';
import {
  HttpError,
  createGuards,
  createServer,
  findIdentifiers,
  userPrincipal,
  type AuthDeps,
} from '@cpagent/service-kit';
import type { Store } from './store.ts';

export type AuditDeps = AuthDeps & {
  store: Store;
  logLevel?: string | false;
};

/** Services allowed to write audit events. */
const WRITERS = ['identity', 'case', 'vault', 'consent', 'interview', 'documents', 'tax-engine', 'forms', 'summary', 'messaging', 'llm-gateway'];

const ListQuery = z.object({
  caseId: z.uuid().optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export function buildApp(deps: AuditDeps): FastifyInstance {
  const app = createServer({ logLevel: deps.logLevel ?? false });
  const guard = createGuards(deps);

  app.post('/internal/events', { preHandler: guard.service(WRITERS) }, async (req, reply) => {
    const input = audit.AuditEventInput.parse(req.body);
    // Defense in depth: the audit log must never become a copy of client tax data.
    if (findIdentifiers(input.metadata).length > 0) throw new HttpError(400, 'metadata_contains_identifier');
    const recorded = await deps.store.append(input);
    return reply.status(201).send(recorded);
  });

  /** The CPA reads their own practice's audit log. */
  app.get('/events', { preHandler: guard.user(['cpa']) }, async (req) => {
    const p = userPrincipal(req);
    const q = ListQuery.parse(req.query);
    const events = await deps.store.list({ tenantId: p.tenantId, caseId: q.caseId, beforeSeq: q.before, limit: q.limit });
    // Reading the audit log is itself recorded.
    await deps.store.append({
      tenantId: p.tenantId,
      actor: { type: 'user', id: p.userId },
      action: 'audit.log_viewed',
      subject: null,
      caseId: q.caseId ?? null,
      metadata: { count: events.length },
    });
    return events;
  });

  app.get('/events/verify', { preHandler: guard.user(['cpa']) }, async () => {
    return audit.AuditChainStatus.parse(await deps.store.verify());
  });

  return app;
}
