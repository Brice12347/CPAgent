/**
 * Makes a stalled evaluation run diagnosable: records what the run is waiting on, and if nothing
 * finishes for a while, prints the pending operation and the kinds of handles keeping the process
 * waiting (a Timeout means a sleep such as a retry wait; a TCPSocketWrap means an open connection).
 */
const STALL_MS = 5 * 60_000;
const pending = new Map<number, { label: string; since: number }>();
let next = 0;
let lastProgress = Date.now();

export async function track<T>(label: string, work: () => Promise<T>): Promise<T> {
  const id = next++;
  pending.set(id, { label, since: Date.now() });
  try {
    return await work();
  } finally {
    pending.delete(id);
    lastProgress = Date.now();
  }
}

export function startWatchdog(log: (line: string) => void = (l) => console.error(l)) {
  const timer = setInterval(() => {
    const idle = Date.now() - lastProgress;
    if (idle < STALL_MS) return;
    const waits = [...pending.values()].map((p) => `${p.label} (${Math.round((Date.now() - p.since) / 1000)}s)`);
    const resources = process.getActiveResourcesInfo().reduce<Record<string, number>>((n, r) => ({ ...n, [r]: (n[r] ?? 0) + 1 }), {});
    log(`[watchdog ${new Date().toISOString()}] no progress for ${Math.round(idle / 1000)}s. Pending: ${waits.join('; ') || 'nothing'}. Active resources: ${JSON.stringify(resources)}`);
  }, 60_000);
  timer.unref();
}
