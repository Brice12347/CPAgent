import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { placeholderFor, vault } from '@cpagent/contracts';
import {
  HttpError,
  actorOf,
  assertCaseAccess,
  createGuards,
  createServer,
  findIdentifiers,
  principalOf,
  userPrincipal,
  withTransaction,
  type AuditPort,
  type AuthDeps,
} from '@cpagent/service-kit';
import { aadFor, open, seal, type KeyWrapper } from './crypto.ts';
import type { VaultPorts } from './ports.ts';
import { createdAt, sealedOf, type IdentifierRow, type Store } from './store.ts';
import { validateIdentifier } from './validate.ts';

export type VaultDeps = AuthDeps & {
  store: Store;
  audit: AuditPort;
  ports: VaultPorts;
  keys: KeyWrapper;
  logLevel?: string | false;
};

const CaseParams = z.object({ caseId: z.uuid() });
const IdParams = z.object({ id: z.uuid() });

const summary = (r: IdentifierRow): vault.IdentifierSummary => ({
  id: r.id,
  caseId: r.case_id,
  kind: r.kind,
  subject: r.subject,
  placeholder: placeholderFor(r.kind, r.subject),
  masked: r.masked,
  createdAt: createdAt(r),
});

export function buildApp(deps: VaultDeps): FastifyInstance {
  const app = createServer({ logLevel: deps.logLevel ?? false });
  const guard = createGuards(deps);
  const { store, audit } = deps;

  async function loadCase(caseId: string) {
    const c = await deps.ports.getCase(caseId);
    if (!c) throw new HttpError(404, 'case_not_found');
    return c;
  }

  /**
   * The client (or the CPA) enters an identifier through a secure form field, never through the
   * chat. The response carries only the placeholder and the masked form.
   */
  app.put('/cases/:caseId/identifiers', { preHandler: guard.user(['client', 'cpa']) }, async (req) => {
    const p = userPrincipal(req);
    const { caseId } = CaseParams.parse(req.params);
    const body = vault.PutIdentifierRequest.parse(req.body);
    const c = await loadCase(caseId);
    assertCaseAccess(p, c);
    if (c.status === 'closed') throw new HttpError(409, 'case_closed');
    if (p.role === 'client' && c.status !== 'open' && c.status !== 'interviewing') throw new HttpError(409, 'case_locked');

    const checked = validateIdentifier(body.kind, body.value);
    if (!checked.ok) throw new HttpError(400, checked.reason);

    const id = randomUUID();
    const sealed = await seal(deps.keys, checked.value, aadFor({ id, tenantId: c.tenantId, caseId, kind: body.kind, subject: body.subject }));
    const row = await withTransaction(store.pool, async (db) => {
      const old = await store.replaceActive(db, caseId, body.kind, body.subject);
      if (body.replaces !== undefined && (body.replaces === null ? old.length > 0 : !old.some((o) => o.id === body.replaces))) throw new HttpError(409, 'identifier_changed');
      const inserted = await store.insert(db, {
        id,
        tenantId: c.tenantId,
        caseId,
        kind: body.kind,
        subject: body.subject,
        sealed,
        masked: checked.masked,
        actor: actorOf(p),
      });
      await audit.record({
        tenantId: c.tenantId,
        actor: actorOf(p),
        action: 'vault.identifier_stored',
        subject: { type: 'identifier', id },
        caseId,
        metadata: { kind: body.kind, subject: body.subject, replaced: old.map((o) => o.kind).sort().join(', ') || null },
      });
      return inserted;
    });
    return summary(row);
  });

  /** Lists identifiers as placeholders and masked values only. */
  app.get(
    '/cases/:caseId/identifiers',
    { preHandler: guard.userOrService({ roles: ['client', 'cpa'], services: ['interview', 'forms', 'summary'] }) },
    async (req) => {
      const p = principalOf(req);
      const { caseId } = CaseParams.parse(req.params);
      const c = await loadCase(caseId);
      assertCaseAccess(p, c);
      return (await store.listActive(caseId)).map(summary);
    },
  );

  /**
   * Returns the real value. Only the CPA and the forms service may do this, with a stated reason,
   * and every reveal is recorded in the audit log before the value is returned. Clients cannot
   * reveal values, which limits the damage if a client account is taken over.
   */
  app.post('/identifiers/:id/reveal', { preHandler: guard.userOrService({ roles: ['cpa'], services: ['forms'] }) }, async (req) => {
    const p = principalOf(req);
    const { id } = IdParams.parse(req.params);
    const { reason } = vault.RevealIdentifierRequest.parse(req.body);
    // The reason is kept in the audit log, which takes no numbers like these.
    if (findIdentifiers({ reason }).length > 0) throw new HttpError(400, 'identifier_not_allowed');
    const row = await store.getActive(id);
    if (!row) throw new HttpError(404, 'identifier_not_found');
    if (p.kind === 'user' && p.tenantId !== row.tenant_id) throw new HttpError(404, 'identifier_not_found');

    await audit.record({
      tenantId: row.tenant_id,
      actor: actorOf(p),
      action: 'vault.identifier_revealed',
      subject: { type: 'identifier', id },
      caseId: row.case_id,
      metadata: { kind: row.kind, subject: row.subject, reason },
    });
    const value = await open(deps.keys, sealedOf(row), aadFor({ id, tenantId: row.tenant_id, caseId: row.case_id, kind: row.kind, subject: row.subject }));
    return { id, kind: row.kind, subject: row.subject, value };
  });

  return app;
}
