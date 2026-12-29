import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { consent } from '@cpagent/contracts';
import {
  HttpError,
  actorOf,
  assertCaseAccess,
  createGuards,
  createServer,
  isUniqueViolation,
  userPrincipal,
  withTransaction,
  type AuditPort,
  type AuthDeps,
} from '@cpagent/service-kit';
import type { ConsentPorts } from './ports.ts';
import { consentCopy, consentStatus } from './status.ts';
import { toConsent, toText, type Store } from './store.ts';

export type ConsentDeps = AuthDeps & {
  store: Store;
  audit: AuditPort;
  ports: ConsentPorts;
  /** The tax return preparer named in each consent: the CPA or practice. */
  preparerName: string;
  /** Development only: treat consents against unapproved wording as valid. */
  allowUnapprovedText: boolean;
  logLevel?: string | false;
};

const CaseParams = z.object({ caseId: z.uuid() });
const IdParams = z.object({ id: z.uuid() });

const normalizeName = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

export function buildApp(deps: ConsentDeps): FastifyInstance {
  const app = createServer({ logLevel: deps.logLevel ?? false });
  const guard = createGuards(deps);
  const { store, audit } = deps;

  async function loadCase(caseId: string) {
    const c = await deps.ports.getCase(caseId);
    if (!c) throw new HttpError(404, 'case_not_found');
    return c;
  }

  async function loadConsent(id: string, p: ReturnType<typeof userPrincipal>) {
    const row = await store.getConsent(id);
    if (!row || row.tenant_id !== p.tenantId) throw new HttpError(404, 'consent_not_found');
    if (p.role === 'client' && row.taxpayer_user_id !== p.userId) throw new HttpError(404, 'consent_not_found');
    return row;
  }

  // ---- Consent wording ----

  /** The CPA loads counsel's wording. It becomes the active version at once. */
  app.post('/consent-texts', { preHandler: guard.user(['cpa']) }, async (req, reply) => {
    const p = userPrincipal(req);
    const body = consent.CreateConsentTextRequest.parse(req.body);
    try {
      const row = await withTransaction(store.pool, async (db) => {
        const created = await store.createText(db, {
          tenantId: p.tenantId,
          version: body.version,
          title: body.title,
          body: body.body,
          bodySha256: createHash('sha256').update(body.body).digest('hex'),
          durationDays: body.durationDays,
          approvedByCounsel: body.approvedByCounsel,
          createdBy: p.userId,
        });
        await audit.record({
          tenantId: p.tenantId,
          actor: actorOf(p),
          action: 'consent.text_published',
          subject: { type: 'consent_text', id: created.id },
          caseId: null,
          metadata: { version: body.version, approvedByCounsel: body.approvedByCounsel },
        });
        return created;
      });
      return reply.status(201).send(toText(row));
    } catch (err) {
      if (isUniqueViolation(err)) throw new HttpError(409, 'version_exists');
      throw err;
    }
  });

  app.get('/consent-texts/active', { preHandler: guard.user(['cpa', 'client']) }, async (req) => {
    const p = userPrincipal(req);
    const row = await store.activeText(p.tenantId);
    if (!row) throw new HttpError(404, 'no_active_consent_text');
    return toText(row);
  });

  // ---- Signing ----

  /** The taxpayer signs, and gets a copy to save or print at the same moment. */
  app.post('/cases/:caseId/consents', { preHandler: guard.user(['client']) }, async (req, reply) => {
    const p = userPrincipal(req);
    const { caseId } = CaseParams.parse(req.params);
    const body = consent.SignConsentRequest.parse(req.body);
    const c = await loadCase(caseId);
    assertCaseAccess(p, c);
    if (c.status === 'closed') throw new HttpError(409, 'case_closed');

    const text = await store.activeText(p.tenantId);
    if (!text || text.id !== body.consentTextId) throw new HttpError(409, 'consent_text_not_active');
    if (normalizeName(body.signatureName) !== normalizeName(body.taxpayerName)) {
      throw new HttpError(400, 'signature_mismatch', 'Type your full name exactly as entered above');
    }

    const row = await withTransaction(store.pool, async (db) => {
      const created = await store.insertConsent(db, {
        tenantId: p.tenantId,
        caseId,
        taxpayerUserId: p.userId,
        textId: text.id,
        preparerName: deps.preparerName,
        taxpayerName: body.taxpayerName,
        signatureName: body.signatureName,
        expiresAt: new Date(Date.now() + text.duration_days * 86_400_000),
        ip: req.ip ?? null,
        userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 500) : null,
      });
      await audit.record({
        tenantId: p.tenantId,
        actor: actorOf(p),
        action: 'consent.signed',
        subject: { type: 'consent', id: created.id },
        caseId,
        metadata: { version: text.version },
      });
      return created;
    });
    return reply.status(201).send({ consent: toConsent(row), copy: consent.ConsentCopy.parse({ consentId: row.id, text: consentCopy(row, text) }) });
  });

  app.get('/cases/:caseId/consents', { preHandler: guard.user(['cpa', 'client']) }, async (req) => {
    const p = userPrincipal(req);
    const { caseId } = CaseParams.parse(req.params);
    assertCaseAccess(p, await loadCase(caseId));
    return (await store.listForCase(caseId)).map(toConsent);
  });

  app.get('/consents/:id/copy', { preHandler: guard.user(['cpa', 'client']) }, async (req) => {
    const p = userPrincipal(req);
    const row = await loadConsent(IdParams.parse(req.params).id, p);
    const text = await store.getText(row.consent_text_id);
    if (!text) throw new HttpError(404, 'consent_text_not_found');
    return consent.ConsentCopy.parse({ consentId: row.id, text: consentCopy(row, text) });
  });

  /** The taxpayer may withdraw consent. The interview then cannot continue until they sign again. */
  app.post('/consents/:id/revoke', { preHandler: guard.user(['client']) }, async (req) => {
    const p = userPrincipal(req);
    const row = await loadConsent(IdParams.parse(req.params).id, p);
    if (row.revoked_at) throw new HttpError(409, 'already_revoked');
    await withTransaction(store.pool, async (db) => {
      await store.revoke(db, row.id);
      await audit.record({
        tenantId: p.tenantId,
        actor: actorOf(p),
        action: 'consent.revoked',
        subject: { type: 'consent', id: row.id },
        caseId: row.case_id,
      });
    });
    return toConsent((await store.getConsent(row.id))!);
  });

  // ---- Internal ----

  app.get('/internal/cases/:caseId/consent-status', { preHandler: guard.service(['case', 'interview', 'documents']) }, async (req) => {
    const { caseId } = CaseParams.parse(req.params);
    const [latest] = await store.listForCase(caseId);
    const active = latest ? await store.activeText(latest.tenant_id) : null;
    return consentStatus(latest, active, { allowUnapprovedText: deps.allowUnapprovedText });
  });

  return app;
}
