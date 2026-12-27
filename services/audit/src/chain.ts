import { createHash } from 'node:crypto';

export const GENESIS_HASH = '0'.repeat(64);

export type ChainFields = {
  id: string;
  occurredAt: string;
  tenantId: string | null;
  actorType: string;
  actorId: string;
  action: string;
  subjectType: string | null;
  subjectId: string | null;
  caseId: string | null;
  metadata: Record<string, unknown>;
};

const sortKeys = (m: Record<string, unknown>) =>
  Object.fromEntries(Object.keys(m).sort().map((k) => [k, m[k]]));

/** SHA-256 over the previous hash and the event's fields in a fixed order. */
export function eventHash(prevHash: string, e: ChainFields): string {
  const canonical = JSON.stringify([
    e.id,
    e.occurredAt,
    e.tenantId,
    e.actorType,
    e.actorId,
    e.action,
    e.subjectType,
    e.subjectId,
    e.caseId,
    sortKeys(e.metadata),
  ]);
  return createHash('sha256').update(prevHash).update('\n').update(canonical).digest('hex');
}
