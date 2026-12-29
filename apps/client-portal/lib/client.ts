/**
 * Browser-side calls to this app's own API routes. Nothing here stores data in localStorage,
 * sessionStorage or cookies, and nothing puts values in URLs.
 */

import type { InterviewState } from './types.ts';

export type ApiResult<T> = { ok: true; status: number; data: T } | { ok: false; status: number; error: string; message?: string; /** The whole answer, for errors that carry more than a code. */ body?: unknown };

export const post = <T>(path: string, body: unknown): Promise<ApiResult<T>> =>
  request<T>(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** Sends a file as it is, without its name: names often hold personal details. */
export const upload = <T>(path: string, file: Blob): Promise<ApiResult<T>> => request<T>(path, { method: 'POST', headers: { 'content-type': file.type }, body: file });

export const get = <T>(path: string): Promise<ApiResult<T>> => request<T>(path, { method: 'GET' });

async function request<T>(path: string, init: RequestInit): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, cache: 'no-store', credentials: 'same-origin' });
  } catch {
    return { ok: false, status: 0, error: 'network' };
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (res.ok) return { ok: true, status: res.status, data: data as T };
  const err = data && typeof data === 'object' ? (data as { error?: unknown; message?: unknown }) : {};
  return {
    ok: false,
    status: res.status,
    error: typeof err.error === 'string' ? err.error : 'request_failed',
    message: typeof err.message === 'string' ? err.message : undefined,
    body: data,
  };
}

// ---- Late replies ----

/** Errors after which the message may be saved and the agent may still be writing. */
const MAYBE_RUNNING = new Set(['timeout', 'service_unavailable', 'turn_in_progress', 'network', 'request_failed']);
export const mayStillBeRunning = (error: string): boolean => MAYBE_RUNNING.has(error);

/** Seconds between reads while waiting, about 5 minutes in all. Every read is audited, so they are few. */
const WAITS = [5, 10, ...Array<number>(19).fill(15)];
/** Reads that may fail in a row, over about half a minute, before the interview counts as unreadable. */
const MAX_FAILED = 4;
const sleep = (seconds: number) => new Promise<void>((resolve) => setTimeout(resolve, seconds * 1000));

/**
 * Reads the interview until no turn is running or the waits run out, passing each state on.
 * Returns the last state, or null if the interview could not be read at all: then nobody knows
 * whether the message was saved.
 */
export async function waitForReply(read: () => Promise<ApiResult<InterviewState>>, onState: (state: InterviewState) => void, pause = sleep): Promise<InterviewState | null> {
  let latest: InterviewState | null = null;
  let failed = 0;
  for (const seconds of [0, ...WAITS]) {
    if (seconds > 0) await pause(seconds);
    const res = await read();
    if (res.ok) {
      latest = res.data;
      onState(latest);
      if (!latest.replying) return latest;
    } else if (!mayStillBeRunning(res.error) || (!latest && ++failed >= MAX_FAILED)) {
      return latest;
    }
  }
  return latest;
}

/**
 * Seconds between reads while an answer is on its way. Facts are recorded in the first seconds of a
 * turn and the wait comes after, so one early read shows them. Few follow: every read is audited.
 */
const EARLY_READS = [2, 10, 15, 20, 30, 30];

/**
 * Makes a call that runs a turn and reads the interview while it runs, passing each state on. A read
 * that comes back after the call is dropped, because the call's own answer is newer.
 */
export async function withEarlyReads<T>(call: () => Promise<T>, read: () => Promise<ApiResult<InterviewState>>, onState: (state: InterviewState) => void, pause = sleep): Promise<T> {
  let over = false;
  void (async () => {
    for (const seconds of EARLY_READS) {
      await pause(seconds);
      if (over) return;
      const res = await read();
      if (over || (!res.ok && !mayStillBeRunning(res.error))) return;
      if (res.ok) onState(res.data);
    }
  })();
  try {
    return await call();
  } finally {
    over = true;
  }
}

/** True if the message is in the interview, after the `before` messages that were there when it was sent. */
export const isSaved = (before: number, now: InterviewState, text: string): boolean => now.messages.slice(before).some((m) => m.role === 'client' && m.text === text);

/**
 * How a late turn stands once the waiting is over. `text` is the message that was sent, or null for
 * a turn without one (opening the interview, or a saved private detail).
 */
export function outcomeOf(before: number, now: InterviewState, text: string | null): 'replied' | 'still_writing' | 'no_reply' | 'not_saved' {
  if (text !== null && !isSaved(before, now, text)) return 'not_saved';
  if (now.replying) return 'still_writing';
  return now.messages.length > before && now.messages.at(-1)?.role === 'agent' ? 'replied' : 'no_reply';
}
