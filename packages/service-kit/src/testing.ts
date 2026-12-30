import { randomBytes } from 'node:crypto';
import { SignJWT, createLocalJWKSet, exportJWK, exportPKCS8, exportSPKI, generateKeyPair } from 'jose';
import pg from 'pg';
import type { audit } from '@cpagent/contracts';
import {
  SERVICE_AUTH_HEADER,
  createServiceTokenSigner,
  createServiceTokenVerifier,
  createUserTokenVerifier,
  type AuthDeps,
  type ResolvePrincipal,
} from './auth.ts';
import { runMigrations } from './migrate.ts';
import type { AuditPort } from './ports.ts';

const ADMIN_URL = process.env['TEST_DATABASE_ADMIN_URL'] ?? 'postgres://cpagent:cpagent-dev-only@localhost:5433/postgres';

/** Creates an empty, migrated database for one test file. Call drop() in afterAll. */
export async function createTestDatabase(migrationsDir: string) {
  const name = `test_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  const pool = new pg.Pool({ connectionString: url.toString(), max: 5 });
  await runMigrations(pool, migrationsDir);
  return {
    pool,
    async drop() {
      await pool.end();
      const a = new pg.Client({ connectionString: ADMIN_URL });
      await a.connect();
      await a.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await a.end();
    },
  };
}

const ISSUER = 'https://test-clerk.example';
export const TEST_ORIGIN = 'http://localhost:3000';

/**
 * Real token signing and verification with throwaway keys, so tests exercise the same auth code
 * as production. Users are registered with addUser; unregistered subjects resolve to null.
 */
export async function createTestAuth(selfService: string, opts: { mfaClaim?: string } = {}) {
  const userKeys = await generateKeyPair('RS256', { extractable: true });
  const jwk = { ...(await exportJWK(userKeys.publicKey)), kid: 'test', alg: 'RS256' };
  const verifyUserToken = createUserTokenVerifier({
    issuer: ISSUER,
    keys: createLocalJWKSet({ keys: [jwk] }),
    authorizedParties: [TEST_ORIGIN],
    mfaClaim: opts.mfaClaim,
  });

  const servicePrivate = new Map<string, string>();
  const servicePublic: Record<string, string> = {};
  for (const name of ['identity', 'audit', 'case', 'vault', 'consent', 'interview', 'documents', 'tax-engine', 'forms', 'summary', 'messaging']) {
    const kp = await generateKeyPair('EdDSA', { extractable: true });
    servicePrivate.set(name, await exportPKCS8(kp.privateKey));
    servicePublic[name] = await exportSPKI(kp.publicKey);
  }
  const verifyServiceToken = await createServiceTokenVerifier(selfService, servicePublic);

  const users = new Map<string, Awaited<ReturnType<ResolvePrincipal>>>();
  const resolvePrincipal: ResolvePrincipal = async (subject) => users.get(subject) ?? null;

  /** A token shaped like a Clerk session token: sub is the user, azp the requesting origin. */
  async function userToken(subject: string, claims: Record<string, unknown> = {}) {
    return new SignJWT({ azp: TEST_ORIGIN, sid: `sess_${subject}`, ...claims })
      .setProtectedHeader({ alg: 'RS256', kid: 'test' })
      .setIssuer(ISSUER)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(userKeys.privateKey);
  }

  return {
    deps: { verifyUserToken, resolvePrincipal, verifyServiceToken } satisfies AuthDeps,
    verifyUserToken,
    verifyServiceToken,
    addUser(subject: string, principal: NonNullable<Awaited<ReturnType<ResolvePrincipal>>>) {
      users.set(subject, principal);
    },
    userToken,
    /** Headers for a request from a signed-in user. */
    async asUser(subject: string) {
      return { authorization: `Bearer ${await userToken(subject)}` };
    },
    /** Headers for a request from another service. */
    async asService(name: string) {
      const pem = servicePrivate.get(name);
      if (!pem) throw new Error(`unknown test service ${name}`);
      const sign = await createServiceTokenSigner(name, pem);
      return { [SERVICE_AUTH_HEADER]: `Bearer ${await sign(selfService)}` };
    },
  };
}

/** An audit port that keeps events in memory, for assertions. */
export function memoryAudit(): AuditPort & { events: audit.AuditEventInput[]; failNext: boolean } {
  const port = {
    events: [] as audit.AuditEventInput[],
    failNext: false,
    async record(event: audit.AuditEventInput) {
      if (port.failNext) {
        port.failNext = false;
        throw new Error('audit unavailable');
      }
      port.events.push(event);
    },
  };
  return port;
}
