import { auth } from '@clerk/nextjs/server';

/**
 * Server-side calls to the CPAgent services, which are internal-only in production. The browser
 * never calls them directly: it calls the route handlers under app/api, which call these.
 *
 * Request and response bodies carry client tax data, so nothing here logs them.
 */

type ServiceName = 'identity' | 'case' | 'consent' | 'vault' | 'interview' | 'documents';

const URL_ENV: Record<ServiceName, string> = {
  identity: 'IDENTITY_URL',
  case: 'CASE_URL',
  consent: 'CONSENT_URL',
  vault: 'VAULT_URL',
  interview: 'INTERVIEW_URL',
  documents: 'DOCUMENTS_URL',
};

export type ServiceResult = { status: number; body: unknown };

/** An interview turn waits on the model, so it gets more time than an ordinary request. */
const TIMEOUT_MS = 120_000;

/** A file on its way to the documents service. Its name is not part of it. */
export type FileBody = { bytes: Uint8Array<ArrayBuffer>; type: string };
const isFile = (body: unknown): body is FileBody => typeof body === 'object' && body !== null && 'bytes' in body && body.bytes instanceof Uint8Array;

export async function callService(
  service: ServiceName,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: unknown,
): Promise<ServiceResult> {
  const { getToken } = await auth();
  const token = await getToken();
  if (!token) return { status: 401, body: { error: 'unauthenticated' } };

  const base = process.env[URL_ENV[service]];
  if (!base) throw new Error(`${URL_ENV[service]} is not set`);

  const headers: Record<string, string> = { authorization: `Bearer ${token}`, accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = isFile(body) ? body.type : 'application/json';

  let res: Response;
  let text: string;
  try {
    res = await fetch(new URL(path, base), {
      method,
      headers,
      body: body === undefined ? undefined : isFile(body) ? body.bytes : JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    text = await res.text();
  } catch (err) {
    // The service carries on after we stop waiting, so a timeout is told apart from a failure.
    if (err instanceof Error && err.name === 'TimeoutError') return { status: 504, body: { error: 'timeout' } };
    return { status: 502, body: { error: 'service_unavailable' } };
  }

  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { error: 'bad_gateway' };
    }
  }
  return { status: res.status, body: parsed };
}

/** The error code from a service error body, for example identifier_in_message. */
export function errorCode(body: unknown): string | undefined {
  if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') return body.error;
  return undefined;
}
