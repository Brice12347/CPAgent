import type { documents } from '@cpagent/contracts';
import { findIdentifiers, withTransaction, type AuditPort, type Queryable } from '@cpagent/service-kit';
import type { Adapters } from './adapters.ts';
import { mapAnalyzeResult } from './mapping.ts';
import type { DocumentsPorts, FileRef } from './ports.ts';
import type { DocumentRow, Store } from './store.ts';

export type WorkerDeps = Adapters & {
  store: Store;
  audit: AuditPort;
  ports: DocumentsPorts;
  /** Gets a short code for the log, never text from a document. */
  onError?: (code: string) => void;
};

/** A document that keeps stopping its worker is given up on after this many starts. */
const MAX_ATTEMPTS = 3;

export const refOf = (r: Pick<DocumentRow, 'id' | 'tenant_id' | 'case_id'>): FileRef => ({ id: r.id, tenantId: r.tenant_id, caseId: r.case_id });

/** Another worker, or a person, has taken the document over: stop without changing anything. */
class ClaimLost extends Error {}
class ReadingFailed extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

/**
 * Deletes the files of rejected documents (malware, or the wrong file). Runs right after a
 * rejection and again with every sweep, so a file whose deletion failed does not stay.
 */
export async function deleteRejectedFiles({ store, storage, audit, onError }: Pick<WorkerDeps, 'store' | 'storage' | 'audit' | 'onError'>): Promise<void> {
  for (const doc of await store.filesToDelete()) {
    try {
      await storage.delete(refOf(doc));
      await withTransaction(store.pool, async (db) => {
        if (!(await store.markFileDeleted(db, doc.id))) return;
        await audit.record({ tenantId: doc.tenant_id, actor: { type: 'service', id: 'documents' }, action: 'documents.file_deleted', subject: { type: 'document', id: doc.id }, caseId: doc.case_id });
      });
    } catch {
      onError?.('file_not_deleted');
    }
  }
}

/**
 * Takes uploaded documents through scanning and reading, one at a time. Every step is saved with a
 * lease, so after a restart the next worker carries on where the last one stopped.
 */
export function createWorker(deps: WorkerDeps) {
  const { store, audit, ports } = deps;

  async function move(doc: DocumentRow, lease: string, to: documents.DocumentStatus, o: { reason?: string; scanned?: boolean; also?: (db: Queryable) => Promise<void> } = {}) {
    return withTransaction(store.pool, async (db) => {
      await o.also?.(db);
      const row = await store.advance(db, doc.id, lease, to, o);
      if (!row) throw new ClaimLost();
      await audit.record({
        tenantId: doc.tenant_id,
        actor: { type: 'service', id: 'documents' },
        action: 'documents.status_changed',
        subject: { type: 'document', id: doc.id },
        caseId: doc.case_id,
        metadata: { from: doc.status, to, reason: o.reason ?? null },
      });
      return row;
    });
  }

  async function read(start: DocumentRow, lease: string) {
    let doc = start;
    if (doc.attempts > MAX_ATTEMPTS) throw new ReadingFailed('interrupted');
    const c = await ports.getCase(doc.case_id);
    if (!c || c.status === 'closed') throw new ReadingFailed('case_closed');

    if (doc.status !== 'scanning' && !doc.scanned_at) doc = await move(doc, lease, 'scanning');
    const bytes = await deps.storage.get(refOf(doc));
    if (!bytes) throw new ReadingFailed('file_missing');
    if (!doc.scanned_at) {
      const { clean } = await deps.scanner.scan(bytes).catch(() => {
        throw new ReadingFailed('scan_failed');
      });
      if (!clean) {
        await move(doc, lease, 'rejected', { reason: 'malware' });
        await deleteRejectedFiles(deps);
        return;
      }
    }
    doc = await move(doc, lease, 'reading', { scanned: !doc.scanned_at });

    // The reader is another company: the client's consent must still stand when the file is sent.
    if (!(await ports.consentStatus(doc.case_id)).valid) throw new ReadingFailed('consent_required');
    const result = await deps.reader.read({ bytes, mediaType: doc.media_type }).catch(() => {
      throw new ReadingFailed('read_failed');
    });
    // From here on only the mapped values are used: the raw result holds SSNs.
    const reading = mapAnalyzeResult(result, c.taxYear);
    // A second check of everything about to be stored. The mapping has already dropped identifiers.
    if (findIdentifiers([reading.forms.map((f) => f.items.map((i) => String(i.value))), reading.notRead.map((n) => [n.form, n.box, String(n.amount)])]).length > 0) throw new ReadingFailed('identifier_found');
    const save = { also: (db: Queryable) => store.saveReading(db, { id: doc.id, caseId: doc.case_id }, reading) };
    // With none of our forms on it there is nothing to decide, but the CPA still sees what it was.
    if (reading.forms.length === 0) await move(doc, lease, 'failed', { reason: 'no_known_form', ...save });
    else await move(doc, lease, 'needs_review', save);
  }

  /** Works on one document. Returns false when none is waiting. */
  async function runOne(): Promise<boolean> {
    const doc = await store.claim();
    if (!doc) return false;
    try {
      await read(doc, doc.lease_token);
    } catch (err) {
      if (err instanceof ClaimLost) return true;
      const code = err instanceof ReadingFailed ? err.code : 'service_unavailable';
      deps.onError?.(code);
      const now = await store.get(doc.id);
      // If this fails too, the lease runs out and the document is picked up again.
      if (now) {
        await move(now, doc.lease_token, 'failed', { reason: code }).catch((e: unknown) => {
          if (!(e instanceof ClaimLost)) deps.onError?.('status_not_saved');
        });
      }
    }
    return true;
  }

  let running: Promise<void> | null = null;
  let stopped = false;
  return {
    /** Works until nothing is waiting. Calls made meanwhile join the one that is running. */
    drain(): Promise<void> {
      running ??= (async () => {
        try {
          await deleteRejectedFiles(deps);
          while (!stopped && (await runOne()));
        } catch {
          // The database could not be reached. The timer in main.ts tries again.
          deps.onError?.('worker_stopped');
        } finally {
          running = null;
        }
      })();
      return running;
    },
    async stop() {
      stopped = true;
      await running;
    },
  };
}

export type Worker = ReturnType<typeof createWorker>;
