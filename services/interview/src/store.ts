import type { interview, llm } from '@cpagent/contracts';
import { iso, type Pool, type Queryable } from '@cpagent/service-kit';

type MessageRow = {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls: llm.ToolCall[] | null;
  tool_call_id: string | null;
  reasoning: string | null;
  visible: boolean;
  asks: string | null;
  created_at: Date;
};

type NoteRow = { id: string; kind: interview.NoteKind; text: string; fact_key: string | null; deferred: boolean; created_at: Date };

export const toNote = (r: NoteRow): interview.InterviewNote => ({
  id: r.id,
  kind: r.kind,
  text: r.text,
  factKey: r.fact_key,
  deferred: r.deferred,
  createdAt: iso(r.created_at),
});

const HISTORY_LIMIT = 300;
/** Longer than the longest possible turn: 8 model calls of up to 90 seconds each. */
const LEASE_SECONDS = 20 * 60;

export function createStore(pool: Pool) {
  return {
    pool,

    async addMessage(db: Queryable, m: {
      caseId: string;
      tenantId: string;
      role: 'user' | 'assistant' | 'tool';
      content: string | null;
      toolCalls?: llm.ToolCall[];
      toolCallId?: string;
      reasoning?: string | null;
      visible: boolean;
      /** The fact an agent message asks for. */
      asks?: string;
    }) {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO interview_messages (case_id, tenant_id, role, content, tool_calls, tool_call_id, reasoning, visible, asks)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [m.caseId, m.tenantId, m.role, m.content, m.toolCalls ? JSON.stringify(m.toolCalls) : null, m.toolCallId ?? null, m.reasoning ?? null, m.visible, m.asks ?? null],
      );
      return rows[0]!.id;
    },

    async history(caseId: string) {
      const { rows } = await pool.query<MessageRow>(
        `SELECT * FROM (SELECT * FROM interview_messages WHERE case_id = $1 ORDER BY seq DESC LIMIT $2) t ORDER BY seq`,
        [caseId, HISTORY_LIMIT],
      );
      return rows;
    },

    async visibleMessages(caseId: string): Promise<interview.ChatMessage[]> {
      const { rows } = await pool.query<MessageRow>(
        `SELECT * FROM interview_messages WHERE case_id = $1 AND visible AND content IS NOT NULL AND content <> '' ORDER BY seq`,
        [caseId],
      );
      return rows.map((r) => ({ id: r.id, role: r.role === 'user' ? 'client' : 'agent', text: r.content!, createdAt: iso(r.created_at) }));
    },

    /** The newest message on the client's screen. */
    async lastVisible(caseId: string) {
      const { rows } = await pool.query<MessageRow>(`SELECT * FROM interview_messages WHERE case_id = $1 AND visible AND content IS NOT NULL AND content <> '' ORDER BY seq DESC LIMIT 1`, [caseId]);
      return rows[0];
    },

    /** What the client actually typed, newest first. Hidden event messages are excluded. */
    async clientMessages(caseId: string) {
      const { rows } = await pool.query<{ id: string; content: string }>(
        `SELECT id, content FROM interview_messages
         WHERE case_id = $1 AND role = 'user' AND visible AND content IS NOT NULL
         ORDER BY seq DESC LIMIT 500`,
        [caseId],
      );
      return rows;
    },

    async addNote(db: Queryable, n: { caseId: string; tenantId: string; kind: interview.NoteKind; text: string; factKey: string | null; deferred: boolean }) {
      await db.query(`INSERT INTO interview_notes (case_id, tenant_id, kind, text, fact_key, deferred) VALUES ($1, $2, $3, $4, $5, $6)`, [
        n.caseId,
        n.tenantId,
        n.kind,
        n.text,
        n.factKey,
        n.deferred,
      ]);
    },

    async notes(caseId: string) {
      const { rows } = await pool.query<NoteRow>(`SELECT * FROM interview_notes WHERE case_id = $1 ORDER BY created_at`, [caseId]);
      return rows.map(toNote);
    },

    /** True while a turn is running for the case. */
    async turnRunning(caseId: string): Promise<boolean> {
      const { rows } = await pool.query(`SELECT 1 FROM interview_turn_leases WHERE case_id = $1 AND expires_at > now()`, [caseId]);
      return rows.length > 0;
    },

    /** Takes the case's turn lease. Returns a release function, or null if a turn is running. */
    async tryLock(caseId: string) {
      const { rows } = await pool.query<{ token: string }>(
        `INSERT INTO interview_turn_leases (case_id, token, expires_at)
         VALUES ($1, gen_random_uuid(), now() + make_interval(secs => $2))
         ON CONFLICT (case_id) DO UPDATE SET token = EXCLUDED.token, expires_at = EXCLUDED.expires_at
           WHERE interview_turn_leases.expires_at < now()
         RETURNING token`,
        [caseId, LEASE_SECONDS],
      );
      const token = rows[0]?.token;
      if (!token) return null;
      return async () => {
        await pool.query(`DELETE FROM interview_turn_leases WHERE case_id = $1 AND token = $2`, [caseId, token]);
      };
    },
  };
}

export type Store = ReturnType<typeof createStore>;
