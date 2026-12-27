import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { cases } from '@cpagent/contracts';
import {
  HttpError,
  actorOf,
  assertCaseAccess,
  createGuards,
  createServer,
  findIdentifiers,
  isUniqueViolation,
  principalOf,
  userPrincipal,
  withTransaction,
  type AuditPort,
  type AuthDeps,
} from '@cpagent/service-kit';
import type { CasePorts } from './ports.ts';
import { canRecordFacts, canTransition } from './rules.ts';
import { toCase, toFact, type Store } from './store.ts';

export type CaseDeps = AuthDeps & {
  store: Store;
  audit: AuditPort;
  ports: CasePorts;
  logLevel?: string | false;
};

const IdParams = z.object({ id: z.uuid() });
const FACT_VALUE_MAX_BYTES = 10_000;

export function buildApp(deps: CaseDeps): FastifyInstance {
  const app = createServer({ logLevel: deps.logLevel ?? false });
  const guard = createGuards(deps);
  const { store, audit } = deps;

  async function loadCase(id: string) {
    const row = await store.getCase(id);
    if (!row) throw new HttpError(404, 'case_not_found');
    return row;
  }

  // ---- Cases ----

  app.post('/cases', { preHandler: guard.user(['cpa']) }, async (req, reply) => {
    const p = userPrincipal(req);
    const body = cases.CreateCaseRequest.parse(req.body);
    const client = await deps.ports.getUser(body.clientUserId);
    if (!client || client.tenantId !== p.tenantId || client.role !== 'client') throw new HttpError(400, 'client_not_found');
    try {
      const row = await withTransaction(store.pool, async (db) => {
        const created = await store.createCase(db, { tenantId: p.tenantId, clientUserId: client.id, taxYear: body.taxYear, createdBy: p.userId });
        await audit.record({
          tenantId: p.tenantId,
          actor: actorOf(p),
          action: 'case.created',
          subject: { type: 'case', id: created.id },
          caseId: created.id,
          metadata: { taxYear: body.taxYear },
        });
        return created;
      });
      return reply.status(201).send(toCase(row));
    } catch (err) {
      if (isUniqueViolation(err)) throw new HttpError(409, 'case_exists');
      throw err;
    }
  });

  /** The CPA sees every case in the practice. A client sees only their own. */
  app.get('/cases', { preHandler: guard.user(['cpa', 'client']) }, async (req) => {
    const p = userPrincipal(req);
    const rows = await store.listCases({ tenantId: p.tenantId, clientUserId: p.role === 'client' ? p.userId : undefined });
    return rows.map(toCase);
  });

  app.get('/cases/:id', { preHandler: guard.user(['cpa', 'client']) }, async (req) => {
    const p = userPrincipal(req);
    const row = await loadCase(IdParams.parse(req.params).id);
    assertCaseAccess(p, toCase(row));
    await audit.record({ tenantId: p.tenantId, actor: actorOf(p), action: 'case.viewed', subject: { type: 'case', id: row.id }, caseId: row.id });
    return toCase(row);
  });

  app.post(
    '/cases/:id/status',
    { preHandler: guard.userOrService({ roles: ['cpa', 'client'], services: ['interview'] }) },
    async (req) => {
      const p = principalOf(req);
      const { id } = IdParams.parse(req.params);
      const { status: to } = cases.UpdateCaseStatusRequest.parse(req.body);
      const existing = await loadCase(id);
      assertCaseAccess(p, toCase(existing));
      if (!canTransition(p, existing.status, to)) throw new HttpError(409, 'invalid_transition');
      // The interview may start only with a valid Section 7216 consent on file.
      if (to === 'interviewing') {
        const consent = await deps.ports.consentStatus(id);
        if (!consent.valid) throw new HttpError(409, 'consent_required', `Consent is not valid: ${consent.reason}`);
      }
      const row = await withTransaction(store.pool, async (db) => {
        const locked = await store.getCase(id, db, true);
        if (!locked || locked.status !== existing.status) throw new HttpError(409, 'status_changed');
        const updated = await store.setStatus(db, id, to);
        await audit.record({
          tenantId: existing.tenant_id,
          actor: actorOf(p),
          action: 'case.status_changed',
          subject: { type: 'case', id },
          caseId: id,
          metadata: { from: existing.status, to },
        });
        return updated;
      });
      return toCase(row);
    },
  );

  // ---- Facts ----

  app.post(
    '/cases/:id/facts',
    { preHandler: guard.userOrService({ roles: ['cpa'], services: ['interview', 'documents'] }) },
    async (req, reply) => {
      const p = principalOf(req);
      const { id } = IdParams.parse(req.params);
      const body = cases.RecordFactRequest.parse(req.body);
      if (p.kind === 'user' && body.source.type !== 'cpa') throw new HttpError(400, 'cpa_source_required');
      if (p.kind === 'service' && body.source.type === 'cpa') throw new HttpError(400, 'invalid_source');
      if (JSON.stringify(body.value).length > FACT_VALUE_MAX_BYTES) throw new HttpError(400, 'value_too_large');
      // Identifiers belong in the vault. Facts may hold only placeholders such as [SSN:taxpayer].
      if (findIdentifiers({ [body.key]: body.value, source: body.source }).length > 0) {
        throw new HttpError(400, 'identifier_not_allowed', 'Store identifiers in the vault and record the placeholder instead');
      }

      const row = await withTransaction(store.pool, async (db) => {
        const c = await store.getCase(id, db, true);
        if (!c) throw new HttpError(404, 'case_not_found');
        assertCaseAccess(p, toCase(c));
        if (!canRecordFacts(p, c.status)) throw new HttpError(409, 'case_not_accepting_facts');

        const current = await store.activeFact(db, id, body.key);
        if (current && body.supersedes !== current.id) {
          throw new HttpError(409, 'fact_exists', `Pass supersedes: ${current.id} to replace the current value`);
        }
        if (!current && body.supersedes) throw new HttpError(409, 'nothing_to_supersede');
        if (current) await store.supersede(db, current.id);

        const fact = await store.insertFact(db, {
          caseId: id,
          key: body.key,
          value: body.value,
          source: body.source,
          supersedes: current?.id ?? null,
          actor: actorOf(p),
        });
        // Only the key and source type are audited, never the value.
        await audit.record({
          tenantId: c.tenant_id,
          actor: actorOf(p),
          action: 'case.fact_recorded',
          subject: { type: 'fact', id: fact.id },
          caseId: id,
          metadata: { key: body.key, source: body.source.type, supersedes: current?.id ?? null },
        });
        return fact;
      });
      return reply.status(201).send(toFact(row));
    },
  );

  app.get(
    '/cases/:id/facts',
    { preHandler: guard.userOrService({ roles: ['cpa', 'client'], services: ['interview', 'documents', 'forms', 'summary'] }) },
    async (req) => {
      const p = principalOf(req);
      const { id } = IdParams.parse(req.params);
      const { history } = z.object({ history: z.enum(['true', 'false']).default('false') }).parse(req.query);
      const c = await loadCase(id);
      assertCaseAccess(p, toCase(c));
      const facts = await store.listFacts(id, history === 'true');
      if (p.kind === 'user') {
        await audit.record({
          tenantId: c.tenant_id,
          actor: actorOf(p),
          action: 'case.facts_viewed',
          subject: { type: 'case', id },
          caseId: id,
          metadata: { count: facts.length },
        });
      }
      return facts.map(toFact);
    },
  );

  // ---- Internal ----

  app.get(
    '/internal/cases/:id',
    { preHandler: guard.service(['vault', 'consent', 'interview', 'documents', 'forms', 'summary', 'messaging']) },
    async (req) => {
      const row = await loadCase(IdParams.parse(req.params).id);
      return cases.CaseAccess.parse(toCase(row));
    },
  );

  return app;
}
