import type { z } from 'zod';
import { SERVICE_AUTH_HEADER, type SignServiceToken } from './auth.ts';
import { HttpError } from './errors.ts';

export type ServiceRequest<T> = {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  schema: z.ZodType<T>;
  /** Overrides the client's default timeout, for slow calls such as the AI model. */
  timeoutMs?: number;
};

export type ServiceClient = {
  request<T>(service: string, req: ServiceRequest<T>): Promise<T>;
};

/**
 * Calls other CPAgent services with a signed service token. A failed call throws an HttpError with
 * status 502 and the other service's status in upstreamStatus, so callers can handle 404 and 409.
 */
export function createServiceClient(opts: {
  sign: SignServiceToken;
  urls: Record<string, string>;
  timeoutMs?: number;
}): ServiceClient {
  return {
    async request(service, req) {
      const base = opts.urls[service];
      if (!base) throw new Error(`No URL configured for service "${service}"`);
      const headers: Record<string, string> = {
        [SERVICE_AUTH_HEADER]: `Bearer ${await opts.sign(service)}`,
      };
      if (req.body !== undefined) headers['content-type'] = 'application/json';
      let res: Response;
      try {
        res = await fetch(new URL(req.path, base), {
          method: req.method,
          headers,
          body: req.body === undefined ? undefined : JSON.stringify(req.body),
          signal: AbortSignal.timeout(req.timeoutMs ?? opts.timeoutMs ?? 5_000),
        });
      } catch {
        throw new HttpError(502, 'upstream_unavailable', `${service} is unavailable`);
      }
      if (!res.ok) {
        let code = 'upstream_error';
        try {
          const body = (await res.json()) as { error?: unknown };
          if (typeof body.error === 'string') code = body.error;
        } catch {
          // Not JSON; keep the generic code.
        }
        throw new HttpError(502, code, `${service} returned ${res.status}`, res.status);
      }
      return req.schema.parse(res.status === 204 ? undefined : await res.json());
    },
  };
}
