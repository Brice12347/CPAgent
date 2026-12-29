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
import { canRecordFacts, canRecordForms, isConfirmed, canTransition } from './rules.ts';
import { toCase, toFact, toForm, type Store } from './store.ts';

export type CaseDeps = AuthDeps & {
  store: Store;
  audit: AuditPort;
  ports: CasePorts;
  logLevel?: string | false;
};

const IdParams = z.object({ id: z.uuid() });
const FormParams = z.object({ id: z.uuid(), formId: z.uuid() });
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
        if (current && p.kind === 'service' && isConfirmed(current, await store.listForms(db, id))) throw new HttpError(409, 'fact_confirmed');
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

  // ---- Forms from documents ----

  /** What is recorded, facts and forms, as of one moment: the documents service works everything out from it. */
  app.get('/internal/cases/:id/record', { preHandler: guard.service(['documents', 'tax-engine']) }, async (req): Promise<cases.CaseRecord> => {
    const { id } = IdParams.parse(req.params);
    await loadCase(id);
    return withTransaction(store.pool, async (db) => {
      await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      return { facts: (await store.listFacts(id, false, db)).map(toFact), forms: (await store.listForms(db, id)).map(toForm) };
    });
  });

  /** The person the documents service acts for. Their role comes from the identity service, not from the caller. */
  async function personFor(userId: string) {
    const user = await deps.ports.getUser(userId);
    if (!user) throw new HttpError(403, 'forbidden');
    return { kind: 'user' as const, subject: '', userId: user.id, tenantId: user.tenantId, role: user.role };
  }

  /**
   * Records an accepted form in one transaction: every fact, the form and the audit event, or
   * nothing. Sending the same form again changes nothing and succeeds.
   */
  app.post('/internal/cases/:id/forms', { preHandler: guard.service(['documents']) }, async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    const body = cases.RecordFormRequest.parse(req.body);
    const person = await personFor(body.userId);
    const fields = [...body.facts.map((f) => f.field), ...Object.keys(body.known)];
    if (fields.length === 0 || new Set(fields).size < fields.length) throw new HttpError(400, 'invalid_boxes');
    const facts = body.facts.map((f) => ({
      key: `${body.place}.${f.field}`,
      value: f.value,
      source: { type: 'document' as const, documentId: body.documentId, formId: body.formId, field: f.box, confidence: f.confidence },
    }));
    if (facts.some((f) => JSON.stringify(f.value).length > FACT_VALUE_MAX_BYTES)) throw new HttpError(400, 'value_too_large');
    if (facts.some((f) => findIdentifiers({ [f.key]: f.value, source: f.source }).length > 0)) throw new HttpError(400, 'identifier_not_allowed');
    const boxes = { ...body.known, ...Object.fromEntries(body.facts.map((f) => [f.field, 'recorded' as const])) };

    const { form, isNew } = await withTransaction(store.pool, async (db) => {
      const c = await store.getCase(id, db, true);
      if (!c) throw new HttpError(404, 'case_not_found');
      assertCaseAccess(person, toCase(c));

      const already = (await store.listForms(db, id)).find((f) => f.form_id === body.formId);
      if (already) {
        // Compared with what it recorded then, also where the CPA has changed a fact since.
        const recorded = (await store.listFacts(id, true, db)).filter((f) => f.source.type === 'document' && f.source.formId === body.formId);
        const same =
          already.place === body.place &&
          Object.keys(already.boxes).length === fields.length &&
          fields.every((f) => already.boxes[f] === boxes[f]) &&
          facts.every((f) => recorded.some((r) => r.key === f.key && r.value === f.value));
        if (!same) throw new HttpError(409, 'form_already_recorded');
        return { form: already, isNew: false };
      }
      if (!canRecordForms(person.role, c.status)) throw new HttpError(409, 'case_not_accepting_facts');
      if (Date.now() > Date.parse(body.notAfter)) throw new HttpError(409, 'too_late');

      const group = body.place.replace(/\[\d+\]$/, '[');
      const active = (await store.listFacts(id, false, db)).filter((f) => f.key.startsWith(group));
      const unchanged = active.length === Object.keys(body.basis).length && active.every((f) => body.basis[f.key] === f.id);
      if (!unchanged || facts.some((f) => f.key in body.basis)) throw new HttpError(409, 'case_changed');

      const actor = actorOf(person);
      for (const f of facts) await store.insertFact(db, { caseId: id, ...f, supersedes: null, actor });
      const created = await store.insertForm(db, id, { ...body, boxes });
      // Ids and field names only, never values.
      await audit.record({
        tenantId: c.tenant_id,
        actor,
        action: 'case.form_recorded',
        subject: { type: 'form', id: body.formId },
        caseId: id,
        metadata: {
          document: body.documentId,
          place: body.place,
          recorded: body.facts.map((f) => f.field).join(' '),
          known: Object.entries(body.known).map(([f, what]) => `${f}:${what}`).join(' '),
          answer: body.answer,
          separateFrom: body.separateFrom.join(' ').slice(0, 200),
        },
      });
      return { form: created, isNew: true };
    });
    return reply.status(isNew ? 201 : 200).send(toForm(form));
  });

  /** Takes back a form that added no facts, for example one that only differed. A form with facts stays: they lead back to it. */
  app.post('/internal/cases/:id/forms/:formId/withdraw', { preHandler: guard.service(['documents']) }, async (req) => {
    const { id, formId } = FormParams.parse(req.params);
    const { userId, notAfter } = cases.WithdrawFormRequest.parse(req.body);
    const person = await personFor(userId);
    return withTransaction(store.pool, async (db) => {
      const c = await store.getCase(id, db, true);
      if (!c) throw new HttpError(404, 'case_not_found');
      assertCaseAccess(person, toCase(c));
      const form = (await store.listForms(db, id)).find((f) => f.form_id === formId);
      if (!form) return { withdrawn: false };
      if (Object.values(form.boxes).includes('recorded')) throw new HttpError(409, 'form_has_facts');
      if (Date.now() > Date.parse(notAfter)) throw new HttpError(409, 'too_late');
      if (!canRecordForms(person.role, c.status)) throw new HttpError(409, 'case_not_accepting_facts');
      await store.withdrawForm(db, formId, person.userId);
      await audit.record({ tenantId: c.tenant_id, actor: actorOf(person), action: 'case.form_withdrawn', subject: { type: 'form', id: formId }, caseId: id, metadata: { document: form.document_id, place: form.place } });
      return { withdrawn: true };
    });
  });

  // ---- Internal ----

  app.get(
    '/internal/cases/:id',
    { preHandler: guard.service(['vault', 'consent', 'interview', 'documents', 'tax-engine', 'forms', 'summary', 'messaging']) },
    async (req) => {
      const row = await loadCase(IdParams.parse(req.params).id);
      return cases.CaseAccess.parse(toCase(row));
    },
  );

  return app;
}
