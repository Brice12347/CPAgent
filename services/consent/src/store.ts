import type { consent } from '@cpagent/contracts';
import { iso, type Pool, type Queryable } from '@cpagent/service-kit';

export type TextRow = {
  id: string;
  tenant_id: string;
  version: string;
  title: string;
  body: string;
  body_sha256: string;
  duration_days: number;
  approved_by_counsel: boolean;
  active: boolean;
  created_at: Date;
};

export type ConsentRow = {
  id: string;
  tenant_id: string;
  case_id: string;
  taxpayer_user_id: string;
  consent_text_id: string;
  preparer_name: string;
  taxpayer_name: string;
  signature_name: string;
  signed_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
  version: string;
};

export const toText = (r: TextRow): consent.ConsentText => ({
  id: r.id,
  version: r.version,
  title: r.title,
  body: r.body,
  bodySha256: r.body_sha256,
  durationDays: r.duration_days,
  approvedByCounsel: r.approved_by_counsel,
  active: r.active,
  createdAt: iso(r.created_at),
});

export const toConsent = (r: ConsentRow): consent.Consent => ({
  id: r.id,
  caseId: r.case_id,
  consentTextId: r.consent_text_id,
  consentTextVersion: r.version,
  preparerName: r.preparer_name,
  taxpayerName: r.taxpayer_name,
  signedAt: iso(r.signed_at),
  expiresAt: iso(r.expires_at),
  revokedAt: r.revoked_at ? iso(r.revoked_at) : null,
});

const CONSENT_SELECT = `SELECT c.*, t.version FROM consents c JOIN consent_texts t ON t.id = c.consent_text_id`;

export function createStore(pool: Pool) {
  return {
    pool,

    async createText(
      db: Queryable,
      t: { tenantId: string; version: string; title: string; body: string; bodySha256: string; durationDays: number; approvedByCounsel: boolean; createdBy: string },
    ) {
      await db.query('UPDATE consent_texts SET active = false WHERE tenant_id = $1 AND active', [t.tenantId]);
      const { rows } = await db.query<TextRow>(
        `INSERT INTO consent_texts (tenant_id, version, title, body, body_sha256, duration_days, approved_by_counsel, active, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8) RETURNING *`,
        [t.tenantId, t.version, t.title, t.body, t.bodySha256, t.durationDays, t.approvedByCounsel, t.createdBy],
      );
      return rows[0]!;
    },

    async activeText(tenantId: string) {
      const { rows } = await pool.query<TextRow>('SELECT * FROM consent_texts WHERE tenant_id = $1 AND active', [tenantId]);
      return rows[0] ?? null;
    },

    async getText(id: string) {
      const { rows } = await pool.query<TextRow>('SELECT * FROM consent_texts WHERE id = $1', [id]);
      return rows[0] ?? null;
    },

    async insertConsent(
      db: Queryable,
      c: {
        tenantId: string;
        caseId: string;
        taxpayerUserId: string;
        textId: string;
        preparerName: string;
        taxpayerName: string;
        signatureName: string;
        expiresAt: Date;
        ip: string | null;
        userAgent: string | null;
      },
    ) {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO consents (tenant_id, case_id, taxpayer_user_id, consent_text_id, preparer_name, taxpayer_name, signature_name, expires_at, ip_address, user_agent)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [c.tenantId, c.caseId, c.taxpayerUserId, c.textId, c.preparerName, c.taxpayerName, c.signatureName, c.expiresAt, c.ip, c.userAgent],
      );
      return (await this.getConsent(rows[0]!.id, db))!;
    },

    async getConsent(id: string, db: Queryable = pool) {
      const { rows } = await db.query<ConsentRow>(`${CONSENT_SELECT} WHERE c.id = $1`, [id]);
      return rows[0] ?? null;
    },

    async listForCase(caseId: string) {
      const { rows } = await pool.query<ConsentRow>(`${CONSENT_SELECT} WHERE c.case_id = $1 ORDER BY c.signed_at DESC`, [caseId]);
      return rows;
    },

    async revoke(db: Queryable, id: string) {
      await db.query('UPDATE consents SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL', [id]);
    },
  };
}

export type Store = ReturnType<typeof createStore>;
