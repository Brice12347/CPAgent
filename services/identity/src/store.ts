import type { Pool, Queryable } from '@cpagent/service-kit';
import { iso, withTransaction } from '@cpagent/service-kit';
import type { identity } from '@cpagent/contracts';

type UserRow = {
  id: string;
  tenant_id: string;
  role: 'client' | 'cpa';
  email: string;
  display_name: string;
  created_at: Date;
};

type InvitationRow = {
  id: string;
  email: string;
  display_name: string;
  status: 'pending' | 'accepted' | 'revoked';
  expires_at: Date;
  created_at: Date;
};

export const toUser = (r: UserRow): identity.UserSummary => ({
  id: r.id,
  tenantId: r.tenant_id,
  role: r.role,
  email: r.email,
  displayName: r.display_name,
  createdAt: iso(r.created_at),
});

export const toInvitation = (r: InvitationRow): identity.Invitation => ({
  id: r.id,
  email: r.email,
  displayName: r.display_name,
  status: r.status,
  expiresAt: iso(r.expires_at),
  createdAt: iso(r.created_at),
});

const BOOTSTRAP_LOCK_ID = 7_216_100;

export function createStore(pool: Pool) {
  return {
    pool,

    async findUserBySubject(subject: string, db: Queryable = pool) {
      const { rows } = await db.query<UserRow>('SELECT * FROM users WHERE subject = $1', [subject]);
      return rows[0] ?? null;
    },

    async findUserById(id: string) {
      const { rows } = await pool.query<UserRow>('SELECT * FROM users WHERE id = $1', [id]);
      return rows[0] ?? null;
    },

    async touch(userId: string) {
      await pool.query('UPDATE users SET last_seen_at = now() WHERE id = $1', [userId]);
    },

    /** Creates the first tenant and its CPA. Returns null if a tenant already exists. */
    async bootstrap(input: { subject: string; practiceName: string; email: string; displayName: string }) {
      return withTransaction(pool, async (db) => {
        await db.query('SELECT pg_advisory_xact_lock($1)', [BOOTSTRAP_LOCK_ID]);
        const existing = await db.query('SELECT 1 FROM tenants LIMIT 1');
        if (existing.rowCount) return null;
        const tenant = await db.query<{ id: string }>('INSERT INTO tenants (name) VALUES ($1) RETURNING id', [input.practiceName]);
        const { rows } = await db.query<UserRow>(
          `INSERT INTO users (tenant_id, subject, role, email, display_name)
           VALUES ($1, $2, 'cpa', $3, $4) RETURNING *`,
          [tenant.rows[0]!.id, input.subject, input.email, input.displayName],
        );
        return rows[0]!;
      });
    },

    async createInvitation(input: {
      tenantId: string;
      email: string;
      displayName: string;
      codeHash: Buffer;
      invitedBy: string;
      expiresAt: Date;
    }) {
      const { rows } = await pool.query<InvitationRow>(
        `INSERT INTO invitations (tenant_id, email, display_name, code_hash, invited_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [input.tenantId, input.email, input.displayName, input.codeHash, input.invitedBy, input.expiresAt],
      );
      return rows[0]!;
    },

    async listInvitations(tenantId: string) {
      const { rows } = await pool.query<InvitationRow>(
        'SELECT * FROM invitations WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 500',
        [tenantId],
      );
      return rows;
    },

    async revokeInvitation(tenantId: string, id: string) {
      const { rows } = await pool.query<InvitationRow>(
        `UPDATE invitations SET status = 'revoked'
         WHERE tenant_id = $1 AND id = $2 AND status = 'pending' RETURNING *`,
        [tenantId, id],
      );
      return rows[0] ?? null;
    },

    /**
     * Turns a pending, unexpired invitation into a client account for the signed-in user.
     * Returns the reason when it cannot.
     */
    async acceptInvitation(codeHash: Buffer, subject: string) {
      return withTransaction(pool, async (db) => {
        const inv = await db.query<InvitationRow & { tenant_id: string }>(
          'SELECT * FROM invitations WHERE code_hash = $1 FOR UPDATE',
          [codeHash],
        );
        const invitation = inv.rows[0];
        if (!invitation || invitation.status !== 'pending' || invitation.expires_at.getTime() <= Date.now()) {
          return { ok: false as const, error: 'invitation_invalid' as const };
        }
        if (await this.findUserBySubject(subject, db)) return { ok: false as const, error: 'already_registered' as const };
        const { rows } = await db.query<UserRow>(
          `INSERT INTO users (tenant_id, subject, role, email, display_name)
           VALUES ($1, $2, 'client', $3, $4) RETURNING *`,
          [invitation.tenant_id, subject, invitation.email, invitation.display_name],
        );
        const user = rows[0]!;
        await db.query(`UPDATE invitations SET status = 'accepted', accepted_user_id = $2 WHERE id = $1`, [
          invitation.id,
          user.id,
        ]);
        return { ok: true as const, user, invitationId: invitation.id };
      });
    },

    async listClients(tenantId: string) {
      const { rows } = await pool.query<UserRow>(
        `SELECT * FROM users WHERE tenant_id = $1 AND role = 'client' ORDER BY created_at DESC LIMIT 1000`,
        [tenantId],
      );
      return rows;
    },
  };
}

export type Store = ReturnType<typeof createStore>;
