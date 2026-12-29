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
import { KEY_PREFIX } from './mapping.ts';
import { afterwards, boxStatus, planForm, previewForm, recordedFlags, valuesOf, type Situation } from './review.ts';
import { toDocument, type DocumentRow, type Store } from './store.ts';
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

  /** The case as it is now, with what was read from the forms recorded in it. */
  async function situationOf(caseId: string, db?: Queryable): Promise<Situation> {
    const record = await ports.record(caseId);
    const forms = await store.formsById(record.forms.map((f) => f.formId), db);
    const boxes = new Map(record.forms.map((f) => [f.formId, f.boxes]));
    return { record, read: new Map(forms.map((f) => [f.id, Object.fromEntries(Object.entries(valuesOf(f)).filter(([field]) => field in boxes.get(f.id)!))])) };
  }

  /** A document is confirmed once each of its forms is in the case or rejected. */
  const withStatus = (row: DocumentRow, forms: Array<{ id: string; rejected: boolean }>, record: cases.CaseRecord): documents.Document => {
    const decided = forms.length > 0 && forms.every((f) => f.rejected || record.forms.some((r) => r.formId === f.id));
    return { ...toDocument(row), ...(row.status === 'needs_review' && decided ? { status: 'confirmed' } : {}) };
  };

  /** What the person sees. What is accepted, and where, is what the case says, not what this service remembers. */
  async function detail(row: DocumentRow, asOfNow = situationOf(row.case_id)): Promise<documents.DocumentDetail> {
    const [forms, situation, notRead] = await Promise.all([store.forms(row.id), asOfNow, store.notRead(row.id)]);
    const none = { flags: [] as documents.FormFlag[], resembles: [] as documents.LookAlike[] };
    return documents.DocumentDetail.parse({
      ...withStatus(row, forms, situation.record),
      notRead,
      forms: forms.map((f) => {
        const recorded = situation.record.forms.find((r) => r.formId === f.id);
        const asked = recorded ? { ...none, flags: recordedFlags(f, situation.record) } : row.status === 'needs_review' ? previewForm(f, forms, situation) : none;
        return {
          id: f.id,
          kind: f.kind,
          decision: recorded ? 'accepted' : f.rejected ? 'rejected' : null,
          ...(recorded ? { acceptedAt: recorded.createdAt } : {}),
          flags: [...f.flags, ...asked.flags],
          resembles: asked.resembles,
          identifiersSeen: f.identifiers_seen,
          items: f.items.map((i) => {
            const status = i.value === null ? 'missing' : recorded ? boxStatus(f, i, recorded, situation.record) : f.rejected ? 'rejected' : 'open';
            return {
              id: i.id,
              field: i.field,
              key: recorded ? `${recorded.place}.${i.field}` : null,
              label: interview.definitionFor(`${KEY_PREFIX[f.kind]}[0].${i.field}`)?.label ?? i.field,
              box: i.box,
              page: i.page,
              value: i.value,
              confidence: i.confidence,
              flags: status === 'conflict' ? [...i.flags, 'conflict'] : i.flags,
              status,
            };
          }),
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
    const [rows, forms, record] = await Promise.all([store.list(c.id), store.formsOfCase(c.id), ports.record(c.id)]);
    await audit.record({ tenantId: c.tenantId, actor: actorOf(p), action: 'documents.list_viewed', subject: { type: 'case', id: c.id }, caseId: c.id, metadata: { count: rows.length } });
    return rows.map((row) => withStatus(row, forms.filter((f) => f.document_id === row.id), record));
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

  /** Every document with what was read from it, for the summary service, which records who reads the summary. */
  app.get('/internal/cases/:caseId/documents', { preHandler: guard.service(['summary']) }, async (req): Promise<documents.DocumentDetail[]> => {
    const { caseId } = CaseParams.parse(req.params);
    const rows = await store.list(caseId);
    // Asked for once, not for every document.
    const situation = situationOf(caseId);
    return (await Promise.all([situation, ...rows.map((row) => detail(row, situation))])).slice(1) as documents.DocumentDetail[];
  });

  /**
   * For the interview, which does not close over a form the client still has to decide. A file that
   * has been waiting to be read for longer than this got stuck, and holds nothing up.
   */
  app.get('/internal/cases/:caseId/waiting', { preHandler: guard.service(['interview']) }, async (req) => {
    const { caseId } = CaseParams.parse(req.params);
    const [rows, forms] = await Promise.all([store.list(caseId), store.formsOfCase(caseId)]);
    const open = rows.filter((r) => r.status === 'needs_review' || (['uploaded', 'scanning', 'reading'].includes(r.status) && Date.now() - r.updated_at.getTime() < STUCK_AFTER_MS));
    if (open.length === 0) return { waiting: 0 };
    const record = await ports.record(caseId);
    return { waiting: open.filter((r) => withStatus(r, forms.filter((f) => f.document_id === r.id), record).status !== 'confirmed').length };
  });

  // ---- Deciding ----

  /** Holds a document and its case: it cannot be rejected meanwhile, nor two copies accepted at once. */
  const withDocument = <T>(id: string, caseId: string, fn: (db: Queryable, row: DocumentRow) => Promise<T>) =>
    withTransaction(store.pool, async (db) => {
      const locked = (await store.get(id, db, true))!;
      await store.lockCase(db, caseId);
      return fn(db, locked);
    });

  /**
   * Takes a form back before it is rejected, also when the case shows none: a write we stopped
   * waiting for may still be running there. This one waits for it, and is refused if it went in.
   */
  const takeBack = async (caseId: string, formId: string, userId: string, refusal: string) => {
    try {
      await ports.withdrawForm(caseId, formId, { userId, notAfter: soon() });
    } catch (err) {
      if (err instanceof HttpError && err.code === 'form_has_facts') throw new HttpError(409, refusal);
      throw err;
    }
  };

  /**
   * Decides forms, each as a whole. Every accepted form is one write in the case service, which
   * also audits it, and nothing about it is kept here: if anything fails, the case says what
   * happened, and the same request can be sent again.
   */
  app.post('/documents/:id/review', { preHandler: guard.user(['client', 'cpa']) }, async (req, reply) => {
    const p = userPrincipal(req);
    const body = documents.ReviewRequest.parse(req.body);
    const { row, c } = await loadDocument(p, IdParams.parse(req.params).id);
    assertOpen(p, c);

    const question = await withDocument(row.id, row.case_id, async (db, locked): Promise<documents.ReviewQuestion | null> => {
      if (locked.status !== 'needs_review') throw new HttpError(409, 'not_in_review');
      const forms = await store.forms(row.id, db);
      const chosen = forms.flatMap((form) => body.forms.filter((f) => f.id === form.id).map((decision) => ({ form, decision })));
      if (chosen.length < body.forms.length) throw new HttpError(400, 'unknown_form');

      // First everything is worked out as if it were done. Nothing is recorded while any of it is in doubt.
      const now = await situationOf(row.case_id, db);
      let later = now;
      for (const { form, decision } of chosen) {
        const recorded = now.record.forms.find((f) => f.formId === form.id);
        if (decision.decision === 'reject') {
          if (recorded && Object.values(recorded.boxes).includes('recorded')) throw new HttpError(409, 'already_recorded');
          continue;
        }
        const plan = planForm(form, decision, later);
        if ('refused' in plan) {
          if (plan.resembles.length > 0) return documents.ReviewQuestion.parse({ error: plan.refused, formId: form.id, resembles: plan.resembles });
          throw new HttpError(plan.refused.startsWith('unknown') ? 400 : 409, plan.refused);
        }
        later = afterwards(form, plan, later);
      }

      for (const [i, { form, decision }] of chosen.entries()) {
        if (decision.decision === 'reject') {
          await takeBack(row.case_id, form.id, p.userId, 'already_recorded');
          if (form.rejected) continue;
          await store.rejectForm(db, form.id);
          await record(p, locked, 'documents.form_rejected', { form: form.id });
          continue;
        }
        // The case has changed since the forms before this one went in.
        const plan = planForm(form, decision, i === 0 ? now : await situationOf(row.case_id, db));
        if ('refused' in plan) throw new HttpError(409, 'case_changed', 'The case has just changed. Look at the document again.');
        if ('request' in plan) await ports.recordForm(row.case_id, { ...plan.request, userId: p.userId, notAfter: soon() });
      }
      return null;
    });
    if (question) return reply.status(409).send(question);
    return detail((await store.get(row.id))!);
  });

  /** For the wrong file. The stored file is deleted; the record that it existed stays. */
  app.post('/documents/:id/reject', { preHandler: guard.user(['client', 'cpa']) }, async (req) => {
    const p = userPrincipal(req);
    const { row, c } = await loadDocument(p, IdParams.parse(req.params).id);
    assertOpen(p, c);
    const updated = await withDocument(row.id, row.case_id, async (db, locked) => {
      if (locked.status === 'rejected') throw new HttpError(409, 'already_rejected');
      // A fact must always lead back to its document. First a look, so that nothing is taken back in vain.
      const mine = (await ports.record(row.case_id)).forms.filter((f) => f.documentId === row.id);
      if (mine.some((f) => Object.values(f.boxes).includes('recorded'))) throw new HttpError(409, 'document_in_use');
      for (const form of await store.forms(row.id, db)) await takeBack(row.case_id, form.id, p.userId, 'document_in_use');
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
/** Less than the service client waits, so a write that starts after we gave up is refused. */
const WRITE_WITHIN_MS = 4_500;
const STUCK_AFTER_MS = 10 * 60_000;
const soon = () => new Date(Date.now() + WRITE_WITHIN_MS).toISOString();

