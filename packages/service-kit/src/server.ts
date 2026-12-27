import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { HttpError } from './errors.ts';

export type ServerOptions = {
  /** false turns logging off, for tests. */
  logLevel: string | false;
};

/**
 * A Fastify server with CPAgent's defaults: no request bodies or auth headers in logs, error
 * responses that never echo client data, and no caching of responses.
 */
export function createServer(opts: ServerOptions): FastifyInstance {
  const app = Fastify({
    logger:
      opts.logLevel === false
        ? false
        : {
            level: opts.logLevel,
            redact: {
              paths: ['req.headers.authorization', 'req.headers["x-service-authorization"]', 'req.headers.cookie'],
              remove: true,
            },
          },
    genReqId: () => randomUUID(),
    requestIdHeader: 'x-request-id',
    bodyLimit: 1_048_576,
    trustProxy: true,
  });

  app.addHook('onSend', async (_req, reply) => {
    reply.header('cache-control', 'no-store');
    reply.header('x-content-type-options', 'nosniff');
  });

  app.setErrorHandler((err: FastifyError | Error, req, reply) => {
    if (err instanceof HttpError) {
      const body: { error: string; message?: string } = { error: err.code };
      if (err.message !== err.code) body.message = err.message;
      return reply.status(err.statusCode).send(body);
    }
    if (err instanceof ZodError) {
      // Zod messages describe the problem, not the input, so they are safe to return.
      return reply.status(400).send({
        error: 'invalid_request',
        issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    const status = 'statusCode' in err && typeof err.statusCode === 'number' ? err.statusCode : 500;
    if (status < 500) return reply.status(status).send({ error: 'bad_request' });
    // Log only the name, code and message. Database errors can carry row values in other fields.
    const code = 'code' in err ? err.code : undefined;
    req.log.error({ err: { name: err.name, code, message: err.message } }, 'unhandled error');
    return reply.status(500).send({ error: 'internal_error' });
  });

  return app;
}
