import type { documents } from '@cpagent/contracts';
import { iso, type Pool, type Queryable } from '@cpagent/service-kit';
import type { Reading } from './mapping.ts';

export type DocumentRow = {
  id: string;
  tenant_id: string;
  case_id: string;
  media_type: documents.MediaType;
  size_bytes: number;
  status: documents.DocumentStatus;
  reason: string | null;
  scanned_at: Date | null;
  attempts: number;
  lease_token: string | null;
  created_at: Date;
  updated_at: Date;
};
export type FormRow = {
  id: string;
  document_id: string;
  position: number;
  case_id: string;
  kind: documents.FormKind;
  flags: documents.FormFlag[];
  rejected: boolean;
  identifiers_seen: documents.DocumentForm['identifiersSeen'];
};
export type ItemRow = {
  id: string;
  form_id: string;
  position: number;
  field: string;
  box: string;
  page: number | null;
  value: string | number | null;
  confidence: number | null;
  flags: documents.ItemFlag[];
};
export type FormWithItems = FormRow & { items: ItemRow[] };

const LEASE_SECONDS = 5 * 60;
const WAITING = `('uploaded', 'scanning', 'reading')`;

export const toDocument = (r: DocumentRow): documents.Document => ({
  id: r.id,
  caseId: r.case_id,
  mediaType: r.media_type,
  sizeBytes: r.size_bytes,
  status: r.status,
  reason: r.reason,
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

async function withItems(db: Queryable, forms: FormRow[]): Promise<FormWithItems[]> {
  const { rows } = await db.query<ItemRow>(`SELECT * FROM document_items WHERE form_id = ANY($1) ORDER BY position`, [forms.map((f) => f.id)]);
  return forms.map((f) => ({ ...f, items: rows.filter((i) => i.form_id === f.id) }));
}

export function createStore(pool: Pool) {
  return {
    pool,

    async insert(db: Queryable, d: { id: string; tenantId: string; caseId: string; mediaType: documents.MediaType; sizeBytes: number; sha256: Buffer; uploadedBy: string }) {
      const { rows } = await db.query<DocumentRow>(
        `INSERT INTO documents (id, tenant_id, case_id, media_type, size_bytes, sha256, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [d.id, d.tenantId, d.caseId, d.mediaType, d.sizeBytes, d.sha256, d.uploadedBy],
      );
      return rows[0]!;
    },

    async get(id: string, db: Queryable = pool, lock = false) {
      const { rows } = await db.query<DocumentRow>(`SELECT * FROM documents WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]);
      return rows[0] ?? null;
    },

    async list(caseId: string) {
      const { rows } = await pool.query<DocumentRow>(`SELECT * FROM documents WHERE case_id = $1 ORDER BY created_at`, [caseId]);
      return rows;
    },

    async count(caseId: string) {
      const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM documents WHERE case_id = $1 AND status <> 'rejected'`, [caseId]);
      return rows[0]!.n;
    },

    /** Takes the next document that nobody is working on, including one a stopped worker left behind. */
    async claim() {
      const { rows } = await pool.query<DocumentRow & { lease_token: string }>(
        `UPDATE documents SET lease_token = gen_random_uuid(), lease_expires_at = now() + make_interval(secs => $1), attempts = attempts + 1
         WHERE id = (
           SELECT id FROM documents WHERE status IN ${WAITING} AND (lease_expires_at IS NULL OR lease_expires_at < now())
           ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED
         ) RETURNING *`,
        [LEASE_SECONDS],
      );
      return rows[0] ?? null;
    },

    /** Moves a claimed document on. Returns null if the claim was lost, so a slow worker changes nothing. */
    async advance(db: Queryable, id: string, leaseToken: string, to: documents.DocumentStatus, o: { reason?: string; scanned?: boolean } = {}) {
      const done = to !== 'scanning' && to !== 'reading';
      const { rows } = await db.query<DocumentRow>(
        `UPDATE documents SET status = $3, reason = $4, scanned_at = CASE WHEN $5 THEN now() ELSE scanned_at END,
           lease_token = CASE WHEN $6 THEN NULL ELSE lease_token END,
           lease_expires_at = CASE WHEN $6 THEN NULL ELSE now() + make_interval(secs => $7) END, updated_at = now()
         WHERE id = $1 AND lease_token = $2 RETURNING *`,
        [id, leaseToken, to, o.reason ?? null, o.scanned ?? false, done, LEASE_SECONDS],
      );
      return rows[0] ?? null;
    },

    /** A change made by a person. It also takes the document away from any worker. */
    async setStatus(db: Queryable, id: string, to: documents.DocumentStatus, reason: string | null = null) {
      const { rows } = await db.query<DocumentRow>(
        `UPDATE documents SET status = $2, reason = $3, attempts = 0, lease_token = NULL, lease_expires_at = NULL, updated_at = now() WHERE id = $1 RETURNING *`,
        [id, to, reason],
      );
      return rows[0]!;
    },

    /** Lets one transaction at a time place forms in a case. Held until it ends. */
    async lockCase(db: Queryable, caseId: string) {
      await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [caseId]);
    },

    /** Replaces what an earlier, interrupted reading of the document left. */
    async saveReading(db: Queryable, doc: { id: string; caseId: string }, { forms, notRead }: Reading) {
      await db.query(`DELETE FROM document_forms WHERE document_id = $1`, [doc.id]);
      await db.query(`DELETE FROM document_not_read WHERE document_id = $1`, [doc.id]);
      for (const [i, n] of notRead.entries()) {
        await db.query(`INSERT INTO document_not_read (document_id, position, form, box, page, amount) VALUES ($1, $2, $3, $4, $5, $6)`, [doc.id, i, n.form, n.box, n.page, n.amount]);
      }
      for (const [position, f] of forms.entries()) {
        const { rows } = await db.query<{ id: string }>(
          `INSERT INTO document_forms (document_id, case_id, position, kind, flags, identifiers_seen) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [doc.id, doc.caseId, position, f.kind, f.flags, f.identifiersSeen],
        );
        for (const [i, item] of f.items.entries()) {
          await db.query(
            `INSERT INTO document_items (form_id, position, field, box, page, value, confidence, flags) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [rows[0]!.id, i, item.field, item.box, item.page, item.value === null ? null : JSON.stringify(item.value), item.confidence, item.flags],
          );
        }
      }
    },

    async rejectForm(db: Queryable, formId: string) {
      await db.query(`UPDATE document_forms SET rejected = true WHERE id = $1`, [formId]);
    },

    /** Rejected documents whose file is still stored. */
    async filesToDelete() {
      const { rows } = await pool.query<DocumentRow>(`SELECT * FROM documents WHERE status = 'rejected' AND file_deleted_at IS NULL ORDER BY updated_at LIMIT 50`);
      return rows;
    },

    async markFileDeleted(db: Queryable, id: string) {
      const { rowCount } = await db.query(`UPDATE documents SET file_deleted_at = now() WHERE id = $1 AND file_deleted_at IS NULL`, [id]);
      return rowCount === 1;
    },

    async forms(documentId: string, db: Queryable = pool): Promise<FormWithItems[]> {
      const forms = await db.query<FormRow>(`SELECT * FROM document_forms WHERE document_id = $1 ORDER BY position`, [documentId]);
      return withItems(db, forms.rows);
    },

    async formsById(ids: string[], db: Queryable = pool): Promise<FormWithItems[]> {
      const forms = await db.query<FormRow>(`SELECT * FROM document_forms WHERE id = ANY($1)`, [ids]);
      return withItems(db, forms.rows);
    },

    async formsOfCase(caseId: string) {
      const { rows } = await pool.query<FormRow>(`SELECT * FROM document_forms WHERE case_id = $1`, [caseId]);
      return rows;
    },

    async notRead(documentId: string) {
      const { rows } = await pool.query<documents.NotRead>(`SELECT form, box, page, amount FROM document_not_read WHERE document_id = $1 ORDER BY position`, [documentId]);
      return rows;
    },
  };
}

export type Store = ReturnType<typeof createStore>;
