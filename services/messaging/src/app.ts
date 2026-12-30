import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { messaging } from '@cpagent/contracts';
import {
  HttpError,
  actorOf,
  assertCaseAccess,
  containsAccountOrTaxpayerNumber,
  createGuards,
  createServer,
  isUniqueViolation,
  userPrincipal,
  withTransaction,
  type AuditPort,
  type AuthDeps,
  type UserPrincipal,
} from '@cpagent/service-kit';
import type { MessagingPorts } from './ports.ts';
import { toMessage, type Store } from './store.ts';

export type MessagingDeps = AuthDeps & {
  store: Store;
  audit: AuditPort;
  ports: MessagingPorts;
  logLevel?: string | false;
};

const CaseParams = z.object({ caseId: z.uuid() });

/**
 * Messages between the CPA and a client about one return. They are client tax data like the rest of
 * the case. No other service may read them, so they never reach the AI model.
 */
export function buildApp(deps: MessagingDeps): FastifyInstance {
  const app = createServer({ logLevel: deps.logLevel ?? false });
  const guard = createGuards(deps);
  const { store, audit, ports } = deps;

  async function loadCase(p: UserPrincipal, caseId: string) {
    const c = await ports.getCase(caseId);
    if (!c) throw new HttpError(404, 'case_not_found');
    assertCaseAccess(p, c);
    return c;
  }

  app.get('/cases/:caseId/messages', { preHandler: guard.user(['cpa', 'client']) }, async (req): Promise<messaging.Message[]> => {
    const p = userPrincipal(req);
    const c = await loadCase(p, CaseParams.parse(req.params).caseId);
    const rows = await store.listMessages(c.id);
    await audit.record({ tenantId: c.tenantId, actor: actorOf(p), action: 'messaging.thread_viewed', subject: { type: 'case', id: c.id }, caseId: c.id, metadata: { count: rows.length } });
    return rows.map(toMessage);
  });

  /** Sending the same message again, with the same id, changes nothing and succeeds. */
  app.post('/cases/:caseId/messages', { preHandler: guard.user(['cpa', 'client']) }, async (req, reply) => {
    const p = userPrincipal(req);
    const { caseId } = CaseParams.parse(req.params);
    const { id, text } = messaging.SendMessageRequest.parse(req.body);
    const c = await loadCase(p, caseId);
    // Dates are allowed here, unlike in the interview: no AI model reads this, and people arrange things by date.
    if (containsAccountOrTaxpayerNumber(text)) throw new HttpError(400, 'identifier_in_message', 'Social Security and account numbers belong in the private details, not in a message');

    try {
      const { row, isNew } = await withTransaction(store.pool, async (db) => {
        await store.lockThread(db, { caseId, tenantId: c.tenantId, clientUserId: c.clientUserId });
        const already = await store.getMessage(id, db);
        if (already) {
          if (already.case_id !== caseId || already.sender_user_id !== p.userId || already.body !== text) throw new HttpError(409, 'message_id_used');
          return { row: already, isNew: false };
        }
        // After the check above: a message that went in before the return was closed was sent.
        if (c.status === 'closed') throw new HttpError(409, 'case_closed');
        const created = await store.insertMessage(db, { id, caseId, role: p.role, userId: p.userId, text });
        await audit.record({ tenantId: c.tenantId, actor: actorOf(p), action: 'messaging.message_sent', subject: { type: 'message', id }, caseId, metadata: { from: p.role } });
        return { row: created, isNew: true };
      });
      return reply.status(isNew ? 201 : 200).send(toMessage(row));
    } catch (err) {
      // The same id at the same moment in another thread.
      if (isUniqueViolation(err)) throw new HttpError(409, 'message_id_used');
      throw err;
    }
  });

  app.post('/cases/:caseId/messages/read', { preHandler: guard.user(['cpa', 'client']) }, async (req, reply) => {
    const p = userPrincipal(req);
    const { upTo } = messaging.MarkReadRequest.parse(req.body);
    const c = await loadCase(p, CaseParams.parse(req.params).caseId);
    const message = await store.getMessage(upTo);
    if (!message || message.case_id !== c.id) throw new HttpError(404, 'message_not_found');
    await withTransaction(store.pool, async (db) => {
      if (!(await store.markRead(db, { caseId: c.id, userId: p.userId, seq: message.seq }))) return;
      await audit.record({ tenantId: c.tenantId, actor: actorOf(p), action: 'messaging.marked_read', subject: { type: 'message', id: upTo }, caseId: c.id });
    });
    return reply.status(200).send({ ok: true });
  });

  /**
   * How many messages wait for this person. The pages ask every little while, so it is not audited,
   * like the list of returns: it holds counts and ids. Reading a message always is.
   */
  app.get('/messages/unread', { preHandler: guard.user(['cpa', 'client']) }, async (req): Promise<messaging.Unread[]> => store.unread(userPrincipal(req)));

  return app;
}
