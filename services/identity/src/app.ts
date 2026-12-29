import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { identity } from '@cpagent/contracts';
import {
  HttpError,
  actorOf,
  createGuards,
  createServer,
  isUniqueViolation,
  notFound,
  userPrincipal,
  type AuditPort,
  type ResolvePrincipal,
  type VerifyServiceToken,
  type VerifyUserToken,
} from '@cpagent/service-kit';
import { toInvitation, toUser, type Store } from './store.ts';

export type IdentityDeps = {
  store: Store;
  audit: AuditPort;
  verifyUserToken: VerifyUserToken;
  verifyServiceToken: VerifyServiceToken;
  /** One-time code that lets the CPA create the practice. Unset turns bootstrap off. */
  bootstrapCode?: string;
  invitationTtlDays?: number;
  logLevel?: string | false;
};

const sha256 = (s: string) => createHash('sha256').update(s).digest();

/** Every service may resolve principals; only some need user details. */
const ALL_SERVICES = ['audit', 'case', 'vault', 'consent', 'interview', 'documents', 'tax-engine', 'forms', 'summary', 'messaging'];

export function buildApp(deps: IdentityDeps): FastifyInstance {
  const app = createServer({ logLevel: deps.logLevel ?? false });
  const resolvePrincipal: ResolvePrincipal = async (subject) => {
    const user = await deps.store.findUserBySubject(subject);
    return user ? { userId: user.id, tenantId: user.tenant_id, role: user.role } : null;
  };
  const guard = createGuards({ ...deps, resolvePrincipal });
  const ttlDays = deps.invitationTtlDays ?? 14;

  // ---- Signed-in user ----

  app.get('/me', { preHandler: guard.user() }, async (req) => {
    const p = userPrincipal(req);
    const user = await deps.store.findUserById(p.userId);
    if (!user) throw notFound();
    await deps.store.touch(user.id);
    return identity.Me.parse({ userId: user.id, tenantId: user.tenant_id, role: user.role, email: user.email, displayName: user.display_name });
  });

  /** The CPA creates the practice on first sign-in, using the one-time bootstrap code. */
  app.post('/bootstrap', { preHandler: guard.tokenOnly() }, async (req, reply) => {
    if (!deps.bootstrapCode) throw notFound();
    const body = identity.BootstrapRequest.parse(req.body);
    if (!timingSafeEqual(sha256(body.code), sha256(deps.bootstrapCode))) throw new HttpError(403, 'invalid_code');
    const subject = req.tokenSubject!;
    if (await deps.store.findUserBySubject(subject)) throw new HttpError(409, 'already_registered');
    const user = await deps.store.bootstrap({ subject, practiceName: body.practiceName, email: body.email, displayName: body.displayName });
    if (!user) throw new HttpError(409, 'already_bootstrapped');
    await deps.audit.record({
      tenantId: user.tenant_id,
      actor: { type: 'user', id: user.id },
      action: 'identity.practice_created',
      subject: { type: 'user', id: user.id },
      caseId: null,
    });
    return reply.status(201).send(toUser(user));
  });

  // ---- Invitations (the CPA invites clients) ----

  app.post('/invitations', { preHandler: guard.user(['cpa']) }, async (req, reply) => {
    const p = userPrincipal(req);
    const body = identity.CreateInvitationRequest.parse(req.body);
    const code = randomBytes(32).toString('base64url');
    const row = await deps.store.createInvitation({
      tenantId: p.tenantId,
      email: body.email,
      displayName: body.displayName,
      codeHash: sha256(code),
      invitedBy: p.userId,
      expiresAt: new Date(Date.now() + ttlDays * 86_400_000),
    });
    await deps.audit.record({
      tenantId: p.tenantId,
      actor: actorOf(p),
      action: 'identity.invitation_created',
      subject: { type: 'invitation', id: row.id },
      caseId: null,
    });
    return reply.status(201).send({ ...toInvitation(row), code });
  });

  app.get('/invitations', { preHandler: guard.user(['cpa']) }, async (req) => {
    const p = userPrincipal(req);
    return (await deps.store.listInvitations(p.tenantId)).map(toInvitation);
  });

  app.post('/invitations/:id/revoke', { preHandler: guard.user(['cpa']) }, async (req) => {
    const p = userPrincipal(req);
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const row = await deps.store.revokeInvitation(p.tenantId, id);
    if (!row) throw notFound('invitation_not_found');
    await deps.audit.record({
      tenantId: p.tenantId,
      actor: actorOf(p),
      action: 'identity.invitation_revoked',
      subject: { type: 'invitation', id },
      caseId: null,
    });
    return toInvitation(row);
  });

  /** A client who has signed up with Clerk turns their invitation into an account. */
  app.post('/invitations/accept', { preHandler: guard.tokenOnly() }, async (req, reply) => {
    const body = identity.AcceptInvitationRequest.parse(req.body);
    let result;
    try {
      result = await deps.store.acceptInvitation(sha256(body.code), req.tokenSubject!);
    } catch (err) {
      if (isUniqueViolation(err)) throw new HttpError(409, 'already_registered');
      throw err;
    }
    if (!result.ok) {
      throw new HttpError(result.error === 'already_registered' ? 409 : 400, result.error);
    }
    await deps.audit.record({
      tenantId: result.user.tenant_id,
      actor: { type: 'user', id: result.user.id },
      action: 'identity.invitation_accepted',
      subject: { type: 'invitation', id: result.invitationId },
      caseId: null,
    });
    return reply.status(201).send(toUser(result.user));
  });

  app.get('/clients', { preHandler: guard.user(['cpa']) }, async (req) => {
    const p = userPrincipal(req);
    return (await deps.store.listClients(p.tenantId)).map(toUser);
  });

  // ---- Internal ----

  app.post('/internal/principals/resolve', { preHandler: guard.service(ALL_SERVICES) }, async (req) => {
    const { subject } = identity.ResolvePrincipalRequest.parse(req.body);
    const principal = await resolvePrincipal(subject);
    if (!principal) throw notFound('principal_not_found');
    return principal;
  });

  app.get('/internal/users/:id', { preHandler: guard.service(['case', 'consent', 'messaging', 'summary']) }, async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const user = await deps.store.findUserById(id);
    if (!user) throw notFound('user_not_found');
    return toUser(user);
  });

  return app;
}
