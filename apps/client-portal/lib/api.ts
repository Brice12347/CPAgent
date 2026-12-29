import { auth } from '@clerk/nextjs/server';
import { Uuid } from '@cpagent/contracts';
import type { z } from 'zod';
import { isDemo } from './demo.ts';
import { MAX_BYTES, isFileType } from './documents.ts';
import type { FileBody, ServiceResult } from './services.ts';

/**
 * Shared checks for the route handlers under app/api, which are a thin server-side proxy to the
 * services. They never log request or response bodies.
 */

export function json(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** Passes a service answer through, hiding the details of server errors. */
export function relay(result: ServiceResult): Response {
  if (result.status >= 500) return result.status === 504 ? json(504, { error: 'timeout' }) : json(502, { error: 'service_unavailable' });
  return json(result.status, result.body);
}

type Handler<T> = (input: { body: T; demo: boolean }) => Promise<Response>;

/** Runs a GET handler after checking that the request comes from this site and the user is signed in. */
export async function handleGet(req: Request, handler: (input: { demo: boolean }) => Promise<Response>): Promise<Response> {
  if (!sameOrigin(req)) return json(403, { error: 'forbidden' });
  if (isDemo()) return handler({ demo: true });
  const { userId } = await auth();
  if (!userId) return json(401, { error: 'unauthenticated' });
  return handler({ demo: false });
}

/**
 * Runs a POST handler after checking that the request comes from this site, that the user is
 * signed in (outside demo mode), and that the body matches the schema.
 */
export async function handlePost<S extends z.ZodType>(req: Request, schema: S, handler: Handler<z.infer<S>>): Promise<Response> {
  if (!sameOrigin(req)) return json(403, { error: 'forbidden' });
  const demo = isDemo();
  if (!demo) {
    const { userId } = await auth();
    if (!userId) return json(401, { error: 'unauthenticated' });
  }
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return json(400, { error: 'bad_request' });
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return json(400, { error: 'bad_request' });
  return handler({ body: parsed.data, demo });
}

/**
 * Runs an upload handler after the same checks, and after checking the declared type and size. The
 * file is read with a limit, never logged, and its name is not asked for. The documents service
 * decides the real type from the bytes.
 */
export async function handleUpload(req: Request, handler: (input: { file: FileBody; demo: boolean }) => Promise<Response>): Promise<Response> {
  if (!sameOrigin(req)) return json(403, { error: 'forbidden' });
  const demo = isDemo();
  if (!demo) {
    const { userId } = await auth();
    if (!userId) return json(401, { error: 'unauthenticated' });
  }
  const type = (req.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (!isFileType(type)) return json(415, { error: 'unsupported_file' });
  // Browsers always say how large a file is. Without it, a cut-off file could not be told from a whole one.
  const size = Number(req.headers.get('content-length') ?? NaN);
  if (!Number.isInteger(size) || size <= 0) return json(400, { error: 'file_required' });
  if (size > MAX_BYTES) return json(413, { error: 'file_too_large' });
  const bytes = await readBytes(req, size);
  if (!bytes) return json(400, { error: 'file_required' });
  return handler({ file: { bytes, type }, demo });
}

/** Exactly `size` bytes, or null: it stops as soon as more arrive than were announced. */
async function readBytes(req: Request, size: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!req.body) return null;
  const bytes = new Uint8Array(size);
  let at = 0;
  const reader = req.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return at === size ? bytes : null;
      if (at + value.length > size) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, at);
      at += value.length;
    }
  } catch {
    return null;
  }
}

/** A document id from the URL, checked in the same way as a case id. */
export async function documentIdFrom(params: Promise<{ documentId: string }>): Promise<string | null> {
  const { documentId } = await params;
  return Uuid.safeParse(documentId).success ? documentId : null;
}

/** A case id from the URL, checked so it cannot change the path sent to a service. */
export async function caseIdFrom(params: Promise<{ caseId: string }>): Promise<string | null> {
  const { caseId } = await params;
  return Uuid.safeParse(caseId).success ? caseId : null;
}

/** Refuses requests sent from other sites. Browsers send Origin on every POST. */
function sameOrigin(req: Request): boolean {
  const site = req.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return false;
  const origin = req.headers.get('origin');
  if (!origin) return true;
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
