/**
 * Browser-side calls to an app's own API routes. Nothing here stores data in localStorage,
 * sessionStorage or cookies, and nothing puts values in URLs.
 */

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
    ...(typeof err.message === 'string' ? { message: err.message } : {}),
    body: data,
  };
}
