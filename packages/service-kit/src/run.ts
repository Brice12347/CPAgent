import type { FastifyInstance } from 'fastify';
import { createLocalJWKSet, createRemoteJWKSet, type JSONWebKeySet } from 'jose';
import type { z } from 'zod';
import {
  cachedResolver,
  createServiceTokenSigner,
  createServiceTokenVerifier,
  createUserTokenVerifier,
  importUserTokenPublicKey,
  type ResolvePrincipal,
  type VerifyServiceToken,
  type VerifyUserToken,
} from './auth.ts';
import { decodeB64, loadConfig, type BaseConfig } from './config.ts';
import { createPool, type Pool } from './db.ts';
import { runMigrations } from './migrate.ts';
import { remotePrincipalResolver } from './ports.ts';
import { createServiceClient, type ServiceClient } from './service-client.ts';

export type ServiceContext<C extends BaseConfig> = {
  config: C;
  pool: Pool;
  serviceClient: ServiceClient;
  verifyUserToken: VerifyUserToken;
  verifyServiceToken: VerifyServiceToken;
  /** Resolves users through the identity service. The identity service supplies its own. */
  remoteResolvePrincipal: ResolvePrincipal;
};

/** Starts a service: loads its config, connects to its database, migrates, builds and listens. */
export async function runService<S extends z.ZodType<BaseConfig>>(opts: {
  name: string;
  configSchema: S;
  /** Omit for a service without a database. */
  migrationsDir?: string;
  build: (ctx: ServiceContext<z.infer<S>>) => Promise<FastifyInstance> | FastifyInstance;
}): Promise<void> {
  const config = loadConfig(opts.configSchema);
  let pool: Pool | null = null;
  if (opts.migrationsDir) {
    if (!config.DATABASE_URL) throw new Error('DATABASE_URL is required');
    pool = createPool(config.DATABASE_URL);
    if (config.RUN_MIGRATIONS_ON_START) await runMigrations(pool, opts.migrationsDir);
  }
  const db = pool;

  const keys = config.AUTH_JWT_PUBLIC_KEY_B64
    ? await importUserTokenPublicKey(decodeB64(config.AUTH_JWT_PUBLIC_KEY_B64))
    : config.AUTH_JWKS_URI
      ? createRemoteJWKSet(new URL(config.AUTH_JWKS_URI))
      : createLocalJWKSet(JSON.parse(config.AUTH_DEV_JWKS ?? '{}') as JSONWebKeySet);
  const verifyUserToken = createUserTokenVerifier({
    issuer: config.AUTH_ISSUER,
    keys,
    audience: config.AUTH_AUDIENCE,
    authorizedParties: config.AUTH_AUTHORIZED_PARTIES,
    mfaClaim: config.AUTH_MFA_CLAIM,
  });
  const sign = await createServiceTokenSigner(opts.name, decodeB64(config.SERVICE_PRIVATE_KEY_B64));
  const publicKeys = Object.fromEntries(Object.entries(config.SERVICE_PUBLIC_KEYS_JSON).map(([k, v]) => [k, decodeB64(v)]));
  const verifyServiceToken = await createServiceTokenVerifier(opts.name, publicKeys);
  const serviceClient = createServiceClient({ sign, urls: config.SERVICE_URLS_JSON });

  const app = await opts.build({
    config,
    get pool(): Pool {
      if (!db) throw new Error(`${opts.name} has no database`);
      return db;
    },
    serviceClient,
    verifyUserToken,
    verifyServiceToken,
    remoteResolvePrincipal: cachedResolver(remotePrincipalResolver(serviceClient)),
  });

  app.get('/healthz', async () => ({ ok: true }));
  app.get('/readyz', async (_req, reply) => {
    try {
      if (db) await db.query('SELECT 1');
      return { ok: true };
    } catch {
      return reply.status(503).send({ ok: false });
    }
  });

  const shutdown = async () => {
    await app.close();
    await db?.end();
    process.exit(0);
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  await app.listen({ host: config.HOST, port: config.PORT });
}

