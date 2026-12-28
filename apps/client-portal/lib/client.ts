/**
 * Browser-side calls to this app's own API routes. Nothing here stores data in localStorage,
 * sessionStorage or cookies, and nothing puts values in URLs.
 */

export type ApiResult<T> = { ok: true; status: number; data: T } | { ok: false; status: number; error: string; message?: string };

export async function post<T>(path: string, body: unknown): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      credentials: 'same-origin',
    });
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
  };
}
