import { randomUUID } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { SignJWT, decodeJwt, importPKCS8, importSPKI, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import type { Role } from '@cpagent/contracts';
import { HttpError } from './errors.ts';

export type UserPrincipal = {
  kind: 'user';
  userId: string;
  tenantId: string;
  role: Role;
  subject: string;
};

export type ServicePrincipal = {
  kind: 'service';
  service: string;
};

export type Principal = UserPrincipal | ServicePrincipal;

declare module 'fastify' {
  interface FastifyRequest {
    principal?: Principal;
    /** Set by the tokenOnly guard: the signed-in user's subject, before they have an account. */
    tokenSubject?: string;
  }
}

// ---- User tokens (Clerk session tokens) ----

export type VerifyUserToken = (token: string) => Promise<{ subject: string; claims: JWTPayload }>;

export type UserTokenKeys = JWTVerifyGetKey | Awaited<ReturnType<typeof importSPKI>>;

/**
 * Verifies a sign-in token: signature, issuer, expiry, and either the audience or the origin that
 * requested it (Clerk's azp claim). The user is identified by sub.
 */
export function createUserTokenVerifier(opts: {
  issuer: string;
  keys: UserTokenKeys;
  audience?: string;
  authorizedParties?: string[];
  mfaClaim?: string;
}): VerifyUserToken {
  const parties = opts.authorizedParties ?? [];
  return async (token) => {
    let payload: JWTPayload;
    try {
      const options = { issuer: opts.issuer, audience: opts.audience, algorithms: ['RS256'], clockTolerance: 5 };
      ({ payload } =
        typeof opts.keys === 'function' ? await jwtVerify(token, opts.keys, options) : await jwtVerify(token, opts.keys, options));
    } catch {
      throw new HttpError(401, 'unauthenticated');
    }
    if (parties.length > 0) {
      const azp = payload['azp'];
      if (typeof azp !== 'string' || !parties.includes(azp)) throw new HttpError(401, 'unauthenticated');
    }
    const subject = payload.sub;
    if (!subject) throw new HttpError(401, 'unauthenticated');
    if (opts.mfaClaim && payload[opts.mfaClaim] !== true) throw new HttpError(401, 'mfa_required');
    return { subject, claims: payload };
  };
}

export async function importUserTokenPublicKey(pem: string) {
  return importSPKI(pem, 'RS256');
}

// ---- Service tokens (service-to-service calls) ----

export type SignServiceToken = (audience: string) => Promise<string>;
export type VerifyServiceToken = (token: string) => Promise<{ service: string }>;

/** Each service signs short-lived tokens with its own Ed25519 key. */
export async function createServiceTokenSigner(serviceName: string, privateKeyPem: string): Promise<SignServiceToken> {
  const key = await importPKCS8(privateKeyPem, 'EdDSA');
  return (audience) =>
    new SignJWT({})
      .setProtectedHeader({ alg: 'EdDSA' })
      .setIssuer(serviceName)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime('60s')
      .setJti(randomUUID())
      .sign(key);
}

/** Accepts tokens only from services whose public keys this service was given. */
export async function createServiceTokenVerifier(
  selfName: string,
  publicKeysPem: Record<string, string>,
): Promise<VerifyServiceToken> {
  const keys = new Map<string, Awaited<ReturnType<typeof importSPKI>>>();
  for (const [name, pem] of Object.entries(publicKeysPem)) keys.set(name, await importSPKI(pem, 'EdDSA'));
  return async (token) => {
    let issuer: string | undefined;
    try {
      issuer = decodeJwt(token).iss;
    } catch {
      throw new HttpError(401, 'unauthenticated');
    }
    const key = issuer ? keys.get(issuer) : undefined;
    if (!issuer || !key) throw new HttpError(401, 'unauthenticated');
    try {
      await jwtVerify(token, key, { issuer, audience: selfName, algorithms: ['EdDSA'], maxTokenAge: '120s' });
    } catch {
      throw new HttpError(401, 'unauthenticated');
    }
    return { service: issuer };
  };
}

// ---- Route guards ----

export type ResolvePrincipal = (subject: string) => Promise<Omit<UserPrincipal, 'kind' | 'subject'> | null>;

export type AuthDeps = {
  verifyUserToken: VerifyUserToken;
  resolvePrincipal: ResolvePrincipal;
  verifyServiceToken: VerifyServiceToken;
};

export const SERVICE_AUTH_HEADER = 'x-service-authorization';

function bearer(value: string | string[] | undefined): string | null {
  if (typeof value !== 'string') return null;
  const match = /^Bearer\s+(\S+)$/i.exec(value);
  return match?.[1] ?? null;
}

type Guard = (req: FastifyRequest, reply: FastifyReply) => Promise<void>;

export function createGuards(deps: AuthDeps) {
  async function authenticateUser(req: FastifyRequest, roles?: Role[]): Promise<void> {
    const token = bearer(req.headers.authorization);
    if (!token) throw new HttpError(401, 'unauthenticated');
    const { subject } = await deps.verifyUserToken(token);
    const resolved = await deps.resolvePrincipal(subject);
    if (!resolved) throw new HttpError(403, 'not_registered');
    if (roles && !roles.includes(resolved.role)) throw new HttpError(403, 'forbidden');
    req.principal = { kind: 'user', subject, ...resolved };
  }

  async function authenticateService(req: FastifyRequest, services?: string[]): Promise<void> {
    const token = bearer(req.headers[SERVICE_AUTH_HEADER]);
    if (!token) throw new HttpError(401, 'unauthenticated');
    const { service } = await deps.verifyServiceToken(token);
    if (services && !services.includes(service)) throw new HttpError(403, 'forbidden');
    req.principal = { kind: 'service', service };
  }

  return {
    /** A signed-in, registered user, optionally limited to some roles. */
    user(roles?: Role[]): Guard {
      return async (req) => authenticateUser(req, roles);
    },
    /** A valid sign-in token from someone who may not have an account yet. */
    tokenOnly(): Guard {
      return async (req) => {
        const token = bearer(req.headers.authorization);
        if (!token) throw new HttpError(401, 'unauthenticated');
        req.tokenSubject = (await deps.verifyUserToken(token)).subject;
      };
    },
    /** Another CPAgent service, optionally limited to some services. */
    service(services?: string[]): Guard {
      return async (req) => authenticateService(req, services);
    },
    /** Either a user with one of the roles, or one of the services. */
    userOrService(opts: { roles?: Role[]; services?: string[] }): Guard {
      return async (req) => {
        if (req.headers[SERVICE_AUTH_HEADER]) return authenticateService(req, opts.services ?? []);
        return authenticateUser(req, opts.roles ?? []);
      };
    },
  };
}

export type Guards = ReturnType<typeof createGuards>;

export function userPrincipal(req: FastifyRequest): UserPrincipal {
  if (req.principal?.kind !== 'user') throw new HttpError(401, 'unauthenticated');
  return req.principal;
}

export function principalOf(req: FastifyRequest): Principal {
  if (!req.principal) throw new HttpError(401, 'unauthenticated');
  return req.principal;
}

/** The audit actor for whoever made this request. */
export function actorOf(principal: Principal) {
  return principal.kind === 'user'
    ? { type: 'user' as const, id: principal.userId }
    : { type: 'service' as const, id: principal.service };
}

/** Caches principal lookups briefly so each request does not call the identity service. */
export function cachedResolver(resolve: ResolvePrincipal, ttlMs = 30_000): ResolvePrincipal {
  const cache = new Map<string, { at: number; value: Awaited<ReturnType<ResolvePrincipal>> }>();
  return async (subject) => {
    const hit = cache.get(subject);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    const value = await resolve(subject);
    if (value) cache.set(subject, { at: Date.now(), value });
    if (cache.size > 10_000) cache.clear();
    return value;
  };
}
