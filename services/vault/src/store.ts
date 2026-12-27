import type { IdentifierKind } from '@cpagent/contracts';
import { iso, type Pool, type Queryable } from '@cpagent/service-kit';
import type { Sealed } from './crypto.ts';

export type IdentifierRow = {
  id: string;
  tenant_id: string;
  case_id: string;
  kind: IdentifierKind;
  subject: string;
  ciphertext: Buffer;
  iv: Buffer;
  auth_tag: Buffer;
  wrapped_key: Buffer;
  key_id: string;
  masked: string;
  created_at: Date;
};

export const sealedOf = (r: IdentifierRow): Sealed => ({
  ciphertext: r.ciphertext,
  iv: r.iv,
  authTag: r.auth_tag,
  wrappedKey: r.wrapped_key,
  keyId: r.key_id,
});

export function createStore(pool: Pool) {
  return {
    pool,

    async replaceActive(db: Queryable, caseId: string, kind: IdentifierKind, subject: string) {
      await db.query(
        `UPDATE identifiers SET status = 'replaced' WHERE case_id = $1 AND kind = $2 AND subject = $3 AND status = 'active'`,
        [caseId, kind, subject],
      );
    },

    async insert(
      db: Queryable,
      r: { id: string; tenantId: string; caseId: string; kind: IdentifierKind; subject: string; sealed: Sealed; masked: string; actor: { type: string; id: string } },
    ) {
      const { rows } = await db.query<IdentifierRow>(
        `INSERT INTO identifiers
           (id, tenant_id, case_id, kind, subject, ciphertext, iv, auth_tag, wrapped_key, key_id, masked, created_by_type, created_by_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *`,
        [r.id, r.tenantId, r.caseId, r.kind, r.subject, r.sealed.ciphertext, r.sealed.iv, r.sealed.authTag, r.sealed.wrappedKey, r.sealed.keyId, r.masked, r.actor.type, r.actor.id],
      );
      return rows[0]!;
    },

    async listActive(caseId: string) {
      const { rows } = await pool.query<IdentifierRow>(
        `SELECT * FROM identifiers WHERE case_id = $1 AND status = 'active' ORDER BY kind, subject`,
        [caseId],
      );
      return rows;
    },

    async getActive(id: string) {
      const { rows } = await pool.query<IdentifierRow>(`SELECT * FROM identifiers WHERE id = $1 AND status = 'active'`, [id]);
      return rows[0] ?? null;
    },
  };
}

export type Store = ReturnType<typeof createStore>;

export const createdAt = (r: IdentifierRow) => iso(r.created_at);
