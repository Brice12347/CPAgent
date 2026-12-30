import type { Role, messaging } from '@cpagent/contracts';
import { iso, type Pool, type Queryable } from '@cpagent/service-kit';

type MessageRow = {
  id: string;
  case_id: string;
  seq: number;
  sender_role: Role;
  sender_user_id: string;
  body: string;
  created_at: Date;
};

export const toMessage = (r: MessageRow): messaging.Message => ({
  id: r.id,
  caseId: r.case_id,
  from: r.sender_role,
  text: r.body,
  sentAt: iso(r.created_at),
});

export function createStore(pool: Pool) {
  return {
    pool,

    /** Opens the thread of a return if there is none, and holds it until the transaction ends. */
    async lockThread(db: Queryable, t: { caseId: string; tenantId: string; clientUserId: string }) {
      await db.query('INSERT INTO threads (case_id, tenant_id, client_user_id) VALUES ($1, $2, $3) ON CONFLICT (case_id) DO NOTHING', [t.caseId, t.tenantId, t.clientUserId]);
      await db.query('SELECT 1 FROM threads WHERE case_id = $1 FOR UPDATE', [t.caseId]);
    },

    /** Adds a message at the end of a thread that is held by lockThread. */
    async insertMessage(db: Queryable, m: { id: string; caseId: string; role: Role; userId: string; text: string }) {
      const { rows } = await db.query<MessageRow>(
        `WITH next AS (UPDATE threads SET last_seq = last_seq + 1 WHERE case_id = $2 RETURNING last_seq)
         INSERT INTO messages (id, case_id, seq, sender_role, sender_user_id, body)
         SELECT $1::uuid, $2::uuid, last_seq, $3, $4::uuid, $5 FROM next RETURNING *`,
        [m.id, m.caseId, m.role, m.userId, m.text],
      );
      return rows[0]!;
    },

    async getMessage(id: string, db: Queryable = pool) {
      const { rows } = await db.query<MessageRow>('SELECT * FROM messages WHERE id = $1', [id]);
      return rows[0] ?? null;
    },

    async listMessages(caseId: string) {
      const { rows } = await pool.query<MessageRow>('SELECT * FROM messages WHERE case_id = $1 ORDER BY seq', [caseId]);
      return rows;
    },

    /** Moves the reader's mark forward, never back. Returns whether it moved. */
    async markRead(db: Queryable, r: { caseId: string; userId: string; seq: number }) {
      const { rowCount } = await db.query(
        `INSERT INTO reads (case_id, user_id, seq) VALUES ($1, $2, $3)
         ON CONFLICT (case_id, user_id) DO UPDATE SET seq = excluded.seq, read_at = now() WHERE reads.seq < excluded.seq`,
        [r.caseId, r.userId, r.seq],
      );
      return rowCount === 1;
    },

    /** Messages from the other side that this person has not read, by return. A client's own returns only. */
    async unread(p: { tenantId: string; userId: string; role: Role }): Promise<messaging.Unread[]> {
      const { rows } = await pool.query<{ case_id: string; count: number }>(
        `SELECT m.case_id, count(*)::int AS count
         FROM threads t
         JOIN messages m ON m.case_id = t.case_id AND m.sender_role <> $3
         LEFT JOIN reads r ON r.case_id = t.case_id AND r.user_id = $2
         WHERE t.tenant_id = $1 AND ($3 = 'cpa' OR t.client_user_id = $2) AND m.seq > coalesce(r.seq, 0)
         GROUP BY m.case_id`,
        [p.tenantId, p.userId, p.role],
      );
      return rows.map((r) => ({ caseId: r.case_id, count: r.count }));
    },
  };
}

export type Store = ReturnType<typeof createStore>;
