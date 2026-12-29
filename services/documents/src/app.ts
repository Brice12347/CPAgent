import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { documents, interview, type cases } from '@cpagent/contracts';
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
  type Queryable,
  type UserPrincipal,
} from '@cpagent/service-kit';
import { detectType } from './file-type.ts';
import type { DocumentsPorts, FileStorage } from './ports.ts';
import { sameValue } from './placement.ts';
import { isFrom, planReview, slotKey, type PlannedForm } from './review.ts';
import { toDocument, type DocumentRow, type FormWithItems, type Store } from './store.ts';
import { deleteRejectedFiles, refOf } from './worker.ts';

export type DocumentsDeps = AuthDeps & {
  store: Store;
  audit: AuditPort;
  ports: DocumentsPorts;
  storage: FileStorage;
  /** Called when a document is waiting to be read. */
  onWaiting: () => void;
  logLevel?: string | false;
};

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_PER_CASE = 50;
const CaseParams = z.object({ caseId: z.uuid() });
const IdParams = z.object({ id: z.uuid() });

export function buildApp(deps: DocumentsDeps): FastifyInstance {
  const app = createServer({ logLevel: deps.logLevel ?? false });
  const guard = createGuards(deps);
  const { store, audit, ports, storage } = deps;

  // Files arrive as the raw request body. Their type is decided from the bytes, not this header.
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

  async function loadCase(p: UserPrincipal, caseId: string) {
    const c = await ports.getCase(caseId);
    if (!c) throw new HttpError(404, 'case_not_found');
    assertCaseAccess(p, c);
    return c;
  }

  /** Someone else's document looks the same as one that does not exist. */
  async function loadDocument(p: UserPrincipal, id: string) {
    const row = await store.get(id);
    const c = row && row.tenant_id === p.tenantId ? await ports.getCase(row.case_id) : null;
    if (!row || !c || (p.role === 'client' && c.clientUserId !== p.userId)) throw new HttpError(404, 'document_not_found');
    return { row, c };
  }

  /** The client may change documents until the interview is submitted, the CPA until the case is closed. */
  function assertOpen(p: UserPrincipal, c: cases.CaseAccess) {
    if (c.status === 'closed') throw new HttpError(409, 'case_closed');
    if (p.role === 'client' && c.status !== 'open' && c.status !== 'interviewing') throw new HttpError(409, 'case_locked');
  }

  const record = (p: UserPrincipal, row: Pick<DocumentRow, 'id' | 'tenant_id' | 'case_id'>, action: string, metadata: Record<string, string | number | null> = {}) =>
    audit.record({ tenantId: row.tenant_id, actor: actorOf(p), action, subject: { type: 'document', id: row.id }, caseId: row.case_id, metadata });

  /** What the person sees. For forms that can still be accepted, it says what they would be asked now. */
  async function detail(row: DocumentRow): Promise<documents.DocumentDetail> {
    const forms = await store.forms(row.id);
    // Rejected ones last: they take no place from the others.
    const waiting = [...forms.filter((f) => !f.decision), ...forms.filter((f) => f.decision === 'rejected')];
    const preview =
      waiting.length > 0 && row.status !== 'rejected'
        ? planReview(row, waiting.map((form) => ({ form, request: { id: form.id, decision: 'accept' as const, drop: [], separate: false } })), await ports.listFacts(row.case_id), await store.heldPlaces(row.case_id, []))
        : [];
    return documents.DocumentDetail.parse({
      ...toDocument(row),
      forms: forms.map((f) => {
        const plan = preview.find((p) => p.form.id === f.id);
        return {
          id: f.id,
          kind: f.kind,
          decision: f.decision,
          flags: plan ? plan.flags : f.flags,
          resembles: (plan?.resembles ?? []).map((i) => slotKey(f.kind, i)),
          identifiersSeen: f.identifiers_seen,
          items: f.items.map((i) => ({
            id: i.id,
            field: i.field,
            key: f.item_index === null ? null : `${slotKey(f.kind, f.item_index)}.${i.field}`,
            label: interview.definitionFor(`${slotKey(f.kind, 0)}.${i.field}`)?.label ?? i.field,
            box: i.box,
            page: i.page,
            value: i.value,
            confidence: i.confidence,
            flags: i.flags,
            status: i.status,
          })),
        };
      }),
    });
  }

  /** Checked before the body is read, so nobody can make the service hold files it will refuse. */
  async function mayUpload(req: FastifyRequest) {
    const p = userPrincipal(req);
    const c = await loadCase(p, CaseParams.parse(req.params).caseId);
    assertOpen(p, c);
    if (!(await ports.consentStatus(c.id)).valid) throw new HttpError(409, 'consent_required');
    if ((await store.count(c.id)) >= MAX_PER_CASE) throw new HttpError(409, 'too_many_documents');
  }

  // ---- Uploading ----

  app.post('/cases/:caseId/documents', { bodyLimit: MAX_FILE_BYTES, onRequest: [guard.user(['client']), mayUpload] }, async (req, reply) => {
    const p = userPrincipal(req);
    const { caseId } = CaseParams.parse(req.params);
    const bytes = req.body;
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new HttpError(400, 'file_required');
    const mediaType = detectType(bytes);
    if (!mediaType) throw new HttpError(400, 'unsupported_file', 'Send a PDF, PNG or JPEG file.');

    const ref = { id: randomUUID(), tenantId: p.tenantId, caseId };
    await storage.put(ref, bytes);
    try {
      const row = await withTransaction(store.pool, async (db) => {
        const inserted = await store.insert(db, { ...ref, mediaType, sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest(), uploadedBy: p.userId });
        await record(p, inserted, 'documents.uploaded', { mediaType, sizeBytes: bytes.length });
        return inserted;
      });
      deps.onWaiting();
      return reply.status(201).send(toDocument(row));
    } catch (err) {
      await storage.delete(ref).catch(() => req.log.warn({ code: 'file_not_deleted' }, 'an upload left its file behind'));
      if (isUniqueViolation(err)) throw new HttpError(409, 'duplicate_document', 'This file has already been uploaded.');
      throw err;
    }
  });

  // ---- Reading ----

  app.get('/cases/:caseId/documents', { preHandler: guard.user(['client', 'cpa']) }, async (req) => {
    const p = userPrincipal(req);
    const c = await loadCase(p, CaseParams.parse(req.params).caseId);
    const rows = await store.list(c.id);
    await audit.record({ tenantId: c.tenantId, actor: actorOf(p), action: 'documents.list_viewed', subject: { type: 'case', id: c.id }, caseId: c.id, metadata: { count: rows.length } });
    return rows.map(toDocument);
  });

  app.get('/documents/:id', { preHandler: guard.user(['client', 'cpa']) }, async (req) => {
    const p = userPrincipal(req);
    const { row } = await loadDocument(p, IdParams.parse(req.params).id);
    await record(p, row, 'documents.viewed');
    return detail(row);
  });

  /**
   * The file itself, for the CPA only: it shows the client's SSN, which clients cannot reveal in
   * the vault either. The audit event is saved before the file is returned.
   */
  app.get('/documents/:id/file', { preHandler: guard.user(['cpa']) }, async (req, reply) => {
    const p = userPrincipal(req);
    const { row } = await loadDocument(p, IdParams.parse(req.params).id);
    // Rejected files are malware or were sent by mistake, and are being deleted.
    if (row.status === 'rejected') throw new HttpError(404, 'file_not_found');
    if (!row.scanned_at) throw new HttpError(409, 'not_scanned');
    await record(p, row, 'documents.file_opened');
    const bytes = await storage.get(refOf(row));
    if (!bytes) throw new HttpError(404, 'file_not_found');
    return reply.header('content-type', row.media_type).header('content-disposition', 'attachment').send(bytes);
  });

  // ---- Deciding ----

  /** Records an accepted form. A value the case already has is never replaced: a different one is a conflict for the CPA. */
  async function recordForm(db: Queryable, row: DocumentRow, plan: PlannedForm, facts: cases.Fact[]) {
    for (const item of plan.form.items) {
      const flags = item.flags.filter((f) => f !== 'conflict');
      if (item.value === null) continue;
      if (plan.dropped.includes(item.id)) {
        await store.decideItem(db, item.id, 'rejected', flags);
        continue;
      }
      const key = `${slotKey(plan.form.kind, plan.index!)}.${item.field}`;
      const known = facts.find((f) => f.key === key);
      if (known) {
        // From this document: an earlier try recorded it, and stopped before it was noted here.
        const status = !sameValue(known.value, item.value) ? 'conflict' : isFrom(row, known) ? 'recorded' : 'matched';
        await store.decideItem(db, item.id, status, status === 'conflict' ? [...flags, 'conflict'] : flags);
        continue;
      }
      try {
        const field = item.page ? `${item.box}, page ${item.page}` : item.box;
        await ports.recordFact(row.case_id, { key, value: item.value, source: { type: 'document', documentId: row.id, field, confidence: item.confidence ?? 0 } });
      } catch (err) {
        const code = err instanceof HttpError ? err.code : null;
        if (code === 'case_not_accepting_facts') throw new HttpError(409, code);
        // Someone recorded this fact a moment ago: the place may be theirs. Trying again looks afresh.
        if (code === 'fact_exists') throw new HttpError(409, 'case_changed', 'The case has just changed. Try again.');
        throw err;
      }
      await store.decideItem(db, item.id, 'recorded', flags);
    }
  }

  /** Forms are decided one by one, but each as a whole. Nothing is recorded while anything asked for is in doubt. */
  app.post('/documents/:id/review', { preHandler: guard.user(['client', 'cpa']) }, async (req, reply) => {
    const p = userPrincipal(req);
    const body = documents.ReviewRequest.parse(req.body);
    const { row, c } = await loadDocument(p, IdParams.parse(req.params).id);
    assertOpen(p, c);

    const result = await withTransaction(store.pool, async (db): Promise<DocumentRow | PlannedForm> => {
      // Both held until the end: the document cannot be rejected meanwhile, nor two copies accepted at once.
      const locked = await store.get(row.id, db, true);
      if (locked?.status !== 'needs_review' && locked?.status !== 'confirmed') throw new HttpError(409, 'not_in_review');
      await store.lockCase(db, row.case_id);
      const forms = await store.forms(row.id, db);
      const chosen = forms.flatMap((form: FormWithItems) => body.forms.filter((f) => f.id === form.id).map((request) => ({ form, request })));
      if (chosen.length < body.forms.length) throw new HttpError(400, 'unknown_form');
      const facts = await ports.listFacts(row.case_id);
      const plans = planReview(locked, chosen, facts, await store.heldPlaces(row.case_id, body.forms.map((f) => f.id), db));
      const refused = plans.find((plan) => plan.refused);
      if (refused?.resembles.length) return refused;
      if (refused) throw new HttpError(refused.refused!.startsWith('unknown') ? 400 : 409, refused.refused!);

      for (const plan of plans) {
        const { form, index } = plan;
        if (index === null) for (const item of form.items) await store.decideItem(db, item.id, item.value === null ? 'missing' : 'rejected', item.flags);
        else await recordForm(db, locked, plan, facts);
        await store.decideForm(db, form.id, index === null ? 'rejected' : 'accepted', index, plan.flags);
        await record(p, locked, 'documents.form_decided', { form: form.id, decision: index === null ? 'rejected' : 'accepted', place: index, answer: plan.answer, dropped: plan.dropped.length });
      }
      const waiting = forms.some((f) => !f.decision && !body.forms.some((d) => d.id === f.id));
      if (waiting || locked.status === 'confirmed') return locked;
      await record(p, locked, 'documents.status_changed', { from: 'needs_review', to: 'confirmed', reason: null });
      return store.setStatus(db, row.id, 'confirmed');
    });
    if ('resembles' in result) {
      const resembles = result.resembles.map((i) => slotKey(result.form.kind, i));
      return reply.status(409).send(documents.ReviewQuestion.parse({ error: result.refused, formId: result.form.id, resembles }));
    }
    return detail(result);
  });

  /** For the wrong file. The stored file is deleted; the record that it existed stays. */
  app.post('/documents/:id/reject', { preHandler: guard.user(['client', 'cpa']) }, async (req) => {
    const p = userPrincipal(req);
    const { row, c } = await loadDocument(p, IdParams.parse(req.params).id);
    assertOpen(p, c);
    const updated = await withTransaction(store.pool, async (db) => {
      const locked = await store.get(row.id, db, true);
      if (!locked || locked.status === 'rejected') throw new HttpError(409, 'already_rejected');
      // A fact must always lead back to its document, including one a stopped review left behind.
      const recorded = (await store.forms(row.id, db)).some((f) => f.items.some((i) => i.status === 'recorded'));
      if (recorded || (await ports.listFacts(row.case_id)).some((f) => isFrom(locked, f))) throw new HttpError(409, 'document_in_use');
      await record(p, locked, 'documents.status_changed', { from: locked.status, to: 'rejected', reason: 'wrong_document' });
      return store.setStatus(db, row.id, 'rejected', 'wrong_document');
    });
    await deleteRejectedFiles({ store, storage, audit, onError: (code) => req.log.warn({ code }, 'will be tried again') });
    return toDocument(updated);
  });

  app.post('/documents/:id/retry', { preHandler: guard.user(['client', 'cpa']) }, async (req) => {
    const p = userPrincipal(req);
    const { row, c } = await loadDocument(p, IdParams.parse(req.params).id);
    assertOpen(p, c);
    const updated = await withTransaction(store.pool, async (db) => {
      const locked = await store.get(row.id, db, true);
      if (locked?.status !== 'failed') throw new HttpError(409, 'not_failed');
      await record(p, locked, 'documents.status_changed', { from: 'failed', to: 'uploaded', reason: 'retry' });
      return store.setStatus(db, row.id, 'uploaded');
    });
    deps.onWaiting();
    return toDocument(updated);
  });

  return app;
}
