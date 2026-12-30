import { auth } from '@clerk/nextjs/server';

/**
 * Server-side calls from the web apps to the CPAgent services, which are internal-only in
 * production. The browser never calls them directly: it calls an app's route handlers, which call
 * these. The signed-in user's session token is added here, on the server.
 *
 * Request and response bodies carry client tax data, so nothing here logs them.
 */

export type ServiceName = 'identity' | 'case' | 'consent' | 'vault' | 'interview' | 'documents' | 'tax-engine' | 'forms' | 'summary' | 'messaging';

const URL_ENV: Record<ServiceName, string> = {
  identity: 'IDENTITY_URL',
  case: 'CASE_URL',
  consent: 'CONSENT_URL',
  vault: 'VAULT_URL',
  interview: 'INTERVIEW_URL',
  documents: 'DOCUMENTS_URL',
  'tax-engine': 'TAX_ENGINE_URL',
  forms: 'FORMS_URL',
  summary: 'SUMMARY_URL',
  messaging: 'MESSAGING_URL',
};

export type ServiceResult = { status: number; body: unknown };

/** An interview turn waits on the model, so it gets more time than an ordinary request. */
const TIMEOUT_MS = 120_000;

/** A file on its way to the documents service. Its name is not part of it. */
export type FileBody = { bytes: Uint8Array<ArrayBuffer>; type: string };
const isFile = (body: unknown): body is FileBody => typeof body === 'object' && body !== null && 'bytes' in body && body.bytes instanceof Uint8Array;

type Method = 'GET' | 'POST' | 'PUT';

/** Sends one request with the user's token and reads the whole answer with `read`. */
async function send<T>(service: ServiceName, method: Method, path: string, body: unknown, accept: string, read: (res: Response) => Promise<T>): Promise<{ res: Response; content: T } | ServiceResult> {
  const { getToken } = await auth();
  const token = await getToken();
  if (!token) return { status: 401, body: { error: 'unauthenticated' } };

  const base = process.env[URL_ENV[service]];
  // One missing address must not take down the parts of a page that come from other services.
  if (!base) {
    console.error(`${URL_ENV[service]} is not set`);
    return { status: 502, body: { error: 'service_unavailable' } };
  }

  const headers: Record<string, string> = { authorization: `Bearer ${token}`, accept };
  if (body !== undefined) headers['content-type'] = isFile(body) ? body.type : 'application/json';
  try {
    const res = await fetch(new URL(path, base), {
      method,
      headers,
      ...(body === undefined ? {} : { body: isFile(body) ? body.bytes : JSON.stringify(body) }),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { res, content: await read(res) };
  } catch (err) {
    // The service carries on after we stop waiting, so a timeout is told apart from a failure.
    if (err instanceof Error && err.name === 'TimeoutError') return { status: 504, body: { error: 'timeout' } };
    return { status: 502, body: { error: 'service_unavailable' } };
  }
}

function parse(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { error: 'bad_gateway' };
  }
}

export async function callService(service: ServiceName, method: Method, path: string, body?: unknown): Promise<ServiceResult> {
  const sent = await send(service, method, path, body, 'application/json', (res) => res.text());
  return 'res' in sent ? { status: sent.res.status, body: parse(sent.content) } : sent;
}

/** Fetches a file. Anything but a 200 comes back as an ordinary service answer. */
export async function fetchFile(service: ServiceName, path: string): Promise<FileBody | ServiceResult> {
  const sent = await send(service, 'GET', path, undefined, '*/*', (res) => res.arrayBuffer());
  if (!('res' in sent)) return sent;
  if (sent.res.status !== 200) return { status: sent.res.status, body: parse(new TextDecoder().decode(sent.content)) };
  return { bytes: new Uint8Array(sent.content), type: (sent.res.headers.get('content-type') ?? '').split(';')[0]!.trim() };
}

/** The error code from a service error body, for example identifier_in_message. */
export function errorCode(body: unknown): string | undefined {
  if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') return body.error;
  return undefined;
}
