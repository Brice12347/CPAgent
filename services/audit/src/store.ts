import { randomUUID } from 'node:crypto';
import type { audit } from '@cpagent/contracts';
import { iso, withTransaction, type Pool } from '@cpagent/service-kit';
import { GENESIS_HASH, eventHash, type ChainFields } from './chain.ts';

type Row = {
  seq: string;
  id: string;
  occurred_at: Date;
  tenant_id: string | null;
  actor_type: 'user' | 'service';
  actor_id: string;
  action: string;
  subject_type: string | null;
  subject_id: string | null;
  case_id: string | null;
  metadata: Record<string, unknown>;
  prev_hash: string;
  hash: string;
};

const APPEND_LOCK_ID = 7_216_200;

const chainFields = (r: Row): ChainFields => ({
  id: r.id,
  occurredAt: iso(r.occurred_at),
  tenantId: r.tenant_id,
  actorType: r.actor_type,
  actorId: r.actor_id,
  action: r.action,
  subjectType: r.subject_type,
  subjectId: r.subject_id,
  caseId: r.case_id,
  metadata: r.metadata,
});

const toEvent = (r: Row): audit.AuditEvent => ({
  id: r.id,
  seq: Number(r.seq),
  occurredAt: iso(r.occurred_at),
  tenantId: r.tenant_id,
  actor: { type: r.actor_type, id: r.actor_id },
  action: r.action,
  subject: r.subject_type && r.subject_id ? { type: r.subject_type, id: r.subject_id } : null,
  caseId: r.case_id,
  metadata: r.metadata,
  hash: r.hash,
});

export function createStore(pool: Pool) {
  return {
    async append(input: {
      tenantId: string | null;
      actor: { type: 'user' | 'service'; id: string };
      action: string;
      subject: { type: string; id: string } | null;
      caseId: string | null;
      metadata: Record<string, string | number | boolean | null>;
    }) {
      return withTransaction(pool, async (db) => {
        // One writer at a time, so each event links to the one before it.
        await db.query('SELECT pg_advisory_xact_lock($1)', [APPEND_LOCK_ID]);
        const last = await db.query<{ hash: string }>('SELECT hash FROM audit_events ORDER BY seq DESC LIMIT 1');
        const prevHash = last.rows[0]?.hash ?? GENESIS_HASH;
        const fields: ChainFields = {
          id: randomUUID(),
          occurredAt: new Date().toISOString(),
          tenantId: input.tenantId,
          actorType: input.actor.type,
          actorId: input.actor.id,
          action: input.action,
          subjectType: input.subject?.type ?? null,
          subjectId: input.subject?.id ?? null,
          caseId: input.caseId,
          metadata: input.metadata,
        };
        const hash = eventHash(prevHash, fields);
        const { rows } = await db.query<{ seq: string }>(
          `INSERT INTO audit_events
             (id, occurred_at, tenant_id, actor_type, actor_id, action, subject_type, subject_id, case_id, metadata, prev_hash, hash)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING seq`,
          [
            fields.id,
            fields.occurredAt,
            fields.tenantId,
            fields.actorType,
            fields.actorId,
            fields.action,
            fields.subjectType,
            fields.subjectId,
            fields.caseId,
            JSON.stringify(fields.metadata),
            prevHash,
            hash,
          ],
        );
        return { id: fields.id, seq: Number(rows[0]!.seq) };
      });
    },

    async list(q: { tenantId: string; caseId?: string; beforeSeq?: number; limit: number }) {
      const { rows } = await pool.query<Row>(
        `SELECT * FROM audit_events
         WHERE tenant_id = $1
           AND ($2::uuid IS NULL OR case_id = $2)
           AND ($3::bigint IS NULL OR seq < $3)
         ORDER BY seq DESC LIMIT $4`,
        [q.tenantId, q.caseId ?? null, q.beforeSeq ?? null, q.limit],
      );
      return rows.map(toEvent);
    },

    /** Recomputes the whole chain. Reports the first event whose hash does not match. */
    async verify() {
      let prev = GENESIS_HASH;
      let checked = 0;
      let afterSeq = 0;
      for (;;) {
        const { rows } = await pool.query<Row>('SELECT * FROM audit_events WHERE seq > $1 ORDER BY seq LIMIT 1000', [afterSeq]);
        if (rows.length === 0) break;
        for (const row of rows) {
          if (row.prev_hash !== prev || eventHash(prev, chainFields(row)) !== row.hash) {
            return { valid: false, checked, firstInvalidSeq: Number(row.seq) };
          }
          prev = row.hash;
          checked++;
          afterSeq = Number(row.seq);
        }
      }
      return { valid: true, checked, firstInvalidSeq: null };
    },
  };
}

export type Store = ReturnType<typeof createStore>;
