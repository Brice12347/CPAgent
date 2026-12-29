import type { cases } from '@cpagent/contracts';
import { iso, type Pool, type Queryable } from '@cpagent/service-kit';

type CaseRow = {
  id: string;
  tenant_id: string;
  client_user_id: string;
  tax_year: number;
  status: cases.CaseStatus;
  created_at: Date;
  updated_at: Date;
};

type FactRow = {
  id: string;
  case_id: string;
  key: string;
  value: cases.Fact['value'];
  source: cases.FactSource;
  status: 'active' | 'superseded';
  supersedes: string | null;
  recorded_by_type: 'user' | 'service';
  recorded_by_id: string;
  created_at: Date;
};

type FormRow = {
  form_id: string;
  document_id: string;
  place: string;
  boxes: cases.RecordedForm['boxes'];
  answer: cases.RecordedForm['answer'];
  recorded_by: string;
  created_at: Date;
};

export const toForm = (r: FormRow): cases.RecordedForm => ({
  formId: r.form_id,
  documentId: r.document_id,
  place: r.place,
  boxes: r.boxes,
  answer: r.answer,
  recordedBy: r.recorded_by,
  createdAt: iso(r.created_at),
});

export const toCase = (r: CaseRow): cases.Case => ({
  id: r.id,
  tenantId: r.tenant_id,
  clientUserId: r.client_user_id,
  taxYear: r.tax_year,
  status: r.status,
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

export const toFact = (r: FactRow): cases.Fact => ({
  id: r.id,
  caseId: r.case_id,
  key: r.key,
  value: r.value,
  source: r.source,
  status: r.status,
  supersedes: r.supersedes,
  recordedBy: { type: r.recorded_by_type, id: r.recorded_by_id },
  createdAt: iso(r.created_at),
});

export function createStore(pool: Pool) {
  return {
    pool,

    async createCase(db: Queryable, input: { tenantId: string; clientUserId: string; taxYear: number; createdBy: string }) {
      const { rows } = await db.query<CaseRow>(
        `INSERT INTO cases (tenant_id, client_user_id, tax_year, created_by) VALUES ($1, $2, $3, $4) RETURNING *`,
        [input.tenantId, input.clientUserId, input.taxYear, input.createdBy],
      );
      return rows[0]!;
    },

    async getCase(id: string, db: Queryable = pool, forUpdate = false) {
      const { rows } = await db.query<CaseRow>(`SELECT * FROM cases WHERE id = $1${forUpdate ? ' FOR UPDATE' : ''}`, [id]);
      return rows[0] ?? null;
    },

    async listCases(q: { tenantId: string; clientUserId?: string }) {
      const { rows } = await pool.query<CaseRow>(
        `SELECT * FROM cases WHERE tenant_id = $1 AND ($2::uuid IS NULL OR client_user_id = $2)
         ORDER BY created_at DESC LIMIT 1000`,
        [q.tenantId, q.clientUserId ?? null],
      );
      return rows;
    },

    async setStatus(db: Queryable, id: string, status: cases.CaseStatus) {
      const { rows } = await db.query<CaseRow>(
        'UPDATE cases SET status = $2, updated_at = now() WHERE id = $1 RETURNING *',
        [id, status],
      );
      return rows[0]!;
    },

    async activeFact(db: Queryable, caseId: string, key: string) {
      const { rows } = await db.query<FactRow>(
        `SELECT * FROM facts WHERE case_id = $1 AND key = $2 AND status = 'active' FOR UPDATE`,
        [caseId, key],
      );
      return rows[0] ?? null;
    },

    async supersede(db: Queryable, factId: string) {
      await db.query(`UPDATE facts SET status = 'superseded' WHERE id = $1`, [factId]);
    },

    async insertFact(
      db: Queryable,
      input: { caseId: string; key: string; value: unknown; source: cases.FactSource; supersedes: string | null; actor: { type: 'user' | 'service'; id: string } },
    ) {
      const { rows } = await db.query<FactRow>(
        `INSERT INTO facts (case_id, key, value, source, supersedes, recorded_by_type, recorded_by_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [input.caseId, input.key, JSON.stringify(input.value), JSON.stringify(input.source), input.supersedes, input.actor.type, input.actor.id],
      );
      return rows[0]!;
    },

    async listFacts(caseId: string, includeSuperseded: boolean, db: Queryable = pool) {
      const { rows } = await db.query<FactRow>(
        `SELECT * FROM facts WHERE case_id = $1 AND ($2 OR status = 'active') ORDER BY created_at, id`,
        [caseId, includeSuperseded],
      );
      return rows;
    },

    async listForms(db: Queryable, caseId: string) {
      const { rows } = await db.query<FormRow>(`SELECT * FROM recorded_forms WHERE case_id = $1 AND withdrawn_at IS NULL ORDER BY created_at, id`, [caseId]);
      return rows;
    },

    async insertForm(db: Queryable, caseId: string, f: Pick<cases.RecordFormRequest, 'formId' | 'documentId' | 'place' | 'answer' | 'separateFrom' | 'userId'> & { boxes: cases.RecordedForm['boxes'] }) {
      const { rows } = await db.query<FormRow>(
        `INSERT INTO recorded_forms (case_id, form_id, document_id, place, boxes, answer, separate_from, recorded_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [caseId, f.formId, f.documentId, f.place, JSON.stringify(f.boxes), f.answer, f.separateFrom, f.userId],
      );
      return rows[0]!;
    },

    async withdrawForm(db: Queryable, formId: string, userId: string) {
      await db.query(`UPDATE recorded_forms SET withdrawn_at = now(), withdrawn_by = $2 WHERE form_id = $1 AND withdrawn_at IS NULL`, [formId, userId]);
    },
  };
}

export type Store = ReturnType<typeof createStore>;
