import { auth } from '@clerk/nextjs/server';
import { Uuid } from '@cpagent/contracts';
import type { z } from 'zod';
import { isDemo } from './demo.ts';
import type { ServiceResult } from './services.ts';

/**
 * Shared checks for the route handlers of the web apps, which are a thin server-side proxy to the
 * services: the request comes from the app itself, someone is signed in, and ids and bodies have
 * the right shape. What that person may do is for the services to decide. Nothing here logs
 * request or response bodies.
 */

export function json(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** Passes a service answer through, hiding the details of server errors. */
export function relay(result: ServiceResult): Response {
  if (result.status >= 500) return result.status === 504 ? json(504, { error: 'timeout' }) : json(502, { error: 'service_unavailable' });
  return json(result.status, result.body);
}

/** The answer to a request that may not go on, or whether it runs on demo data. */
export async function checkRequest(req: Request): Promise<{ demo: boolean } | Response> {
  if (!sameOrigin(req)) return json(403, { error: 'forbidden' });
  if (isDemo()) return { demo: true };
  const { userId } = await auth();
  return userId ? { demo: false } : json(401, { error: 'unauthenticated' });
}

/** Runs a GET handler after checking that the request comes from this site and the user is signed in. */
export async function handleGet(req: Request, handler: (input: { demo: boolean }) => Promise<Response>): Promise<Response> {
  const checked = await checkRequest(req);
  return checked instanceof Response ? checked : handler(checked);
}

/**
 * Runs a POST handler after checking that the request comes from this site, that the user is
 * signed in (outside demo mode), and that the body matches the schema.
 */
export async function handlePost<S extends z.ZodType>(req: Request, schema: S, handler: (input: { body: z.infer<S>; demo: boolean }) => Promise<Response>): Promise<Response> {
  const checked = await checkRequest(req);
  if (checked instanceof Response) return checked;
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return json(400, { error: 'bad_request' });
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return json(400, { error: 'bad_request' });
  return handler({ body: parsed.data, demo: checked.demo });
}

/** An id from the URL, checked so it cannot change the path sent to a service. */
export async function idFrom<K extends string>(params: Promise<Record<K, string>>, name: K): Promise<string | null> {
  const id = (await params)[name];
  return Uuid.safeParse(id).success ? id : null;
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
