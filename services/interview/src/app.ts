import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { interview, vault, type cases } from '@cpagent/contracts';
import {
  HttpError,
  actorOf,
  assertCaseAccess,
  containsIdentifier,
  createGuards,
  createServer,
  userPrincipal,
  withTransaction,
  type AuditPort,
  type AuthDeps,
  type UserPrincipal,
} from '@cpagent/service-kit';
import { runAgent, type AuditedWrite } from './agent.ts';
import { asksForPrivateDetails, loadChecklist } from './checklist.ts';
import { collectedItems, savedDetails } from './collected.ts';
import type { InterviewPorts } from './ports.ts';
import type { Store } from './store.ts';

export type InterviewDeps = AuthDeps & {
  store: Store;
  audit: AuditPort;
  ports: InterviewPorts;
  logLevel?: string | false;
};

const CaseParams = z.object({ caseId: z.uuid() });
const FormDecided = z.object({ accepted: z.boolean() });
const IdentifierSaved = vault.PutIdentifierRequest.pick({ kind: true, subject: true });

export function buildApp(deps: InterviewDeps): FastifyInstance {
  const app = createServer({ logLevel: deps.logLevel ?? false });
  const guard = createGuards(deps);
  const { store, ports, audit } = deps;

  /** A write and its audit event commit together, or not at all. */
  const writeFor =
    (c: cases.CaseAccess): AuditedWrite =>
    (actor, action, metadata, fn) =>
      withTransaction(store.pool, async (db) => {
        const result = await fn(db);
        await audit.record({ tenantId: c.tenantId, actor, action, subject: { type: 'case', id: c.id }, caseId: c.id, metadata });
        return result;
      });

  const auditRead = (p: UserPrincipal, c: cases.CaseAccess, action: string) =>
    audit.record({ tenantId: c.tenantId, actor: actorOf(p), action, subject: { type: 'case', id: c.id }, caseId: c.id });

  async function loadCase(p: UserPrincipal, caseId: string) {
    const c = await ports.getCase(caseId);
    if (!c) throw new HttpError(404, 'case_not_found');
    assertCaseAccess(p, c);
    return c;
  }

  async function state(c: cases.CaseAccess): Promise<interview.InterviewState> {
    const { facts, deferred, identifiers, remaining } = await loadChecklist(ports, store, c.id);
    // A submitted interview asks for nothing more, even if the checklist has grown since.
    const finished = c.status === 'submitted' || c.status === 'in_review' || c.status === 'closed';
    // A private detail to fill in for every identifier still needed, decided by the checklist, not the model.
    const actions: interview.UiAction[] = finished
      ? [{ type: 'finished' }]
      : remaining.missingIdentifiers.map((r) => ({ type: 'secure_identifier', kind: r.kind, subject: r.subject, label: r.label }));
    return interview.InterviewState.parse({
      caseId: c.id,
      messages: await store.visibleMessages(c.id),
      actions,
      progress: finished ? { remaining: 0, identifiersRemaining: 0 } : { remaining: remaining.missingFacts.length, identifiersRemaining: remaining.missingIdentifiers.length },
      collected: collectedItems(facts, deferred),
      savedDetails: savedDetails(facts, identifiers),
    });
  }

  /** True if the agent's last message asks for a fact that is still missing: neither the client nor a document has given it since. */
  async function questionWaiting(caseId: string): Promise<boolean> {
    const last = await store.lastVisible(caseId);
    if (last?.role !== 'assistant' || asksForPrivateDetails(last.content!)) return false;
    const { missingFacts } = (await loadChecklist(ports, store, caseId)).remaining;
    return last.asks === null ? missingFacts.length > 0 : missingFacts.some((m) => m.key === last.asks);
  }

  /**
   * Runs one agent turn under the case lock. The interview may run only while the case is
   * interviewing and its Section 7216 consent is valid.
   */
  async function turn(p: UserPrincipal, caseId: string, clientText: string | null, eventText: string | null) {
    const c = await loadCase(p, caseId);
    if (p.role !== 'client') throw new HttpError(403, 'forbidden');
    const release = await store.tryLock(caseId);
    if (!release) throw new HttpError(409, 'turn_in_progress');
    try {
      const consent = await ports.consentStatus(caseId);
      if (!consent.valid) throw new HttpError(409, 'consent_required');
      let current = c;
      if (current.status === 'open') {
        await ports.setStatus(caseId, 'interviewing');
        current = { ...current, status: 'interviewing' };
      }
      if (current.status !== 'interviewing') throw new HttpError(409, 'interview_closed');

      // Saving a private detail does not answer the question on screen, so leave that question
      // standing: a new agent turn would only ask it again. A tax form may have answered it.
      if (eventText !== null && (await questionWaiting(caseId))) {
        await auditRead(p, current, 'interview.viewed');
        return state(current);
      }

      const write = writeFor(current);
      const text = clientText ?? eventText;
      if (text !== null) {
        await write(actorOf(p), 'interview.message_added', { role: 'user', visible: clientText !== null }, (db) =>
          store.addMessage(db, { caseId, tenantId: c.tenantId, role: 'user', content: text, visible: clientText !== null }),
        );
      } else if ((await store.history(caseId)).length > 0) {
        // Resuming: nothing new to say, so show the interview as it stands.
        await auditRead(p, current, 'interview.viewed');
        return state(current);
      }
      const { finished } = await runAgent({ store, ports, caseAccess: current, write });
      return state(finished ? { ...current, status: 'submitted' } : current);
    } finally {
      await release();
    }
  }

  /** Opens the interview, or returns it as it stands if it has started: this is also resume. */
  app.post('/cases/:caseId/interview/start', { preHandler: guard.user(['client']) }, async (req) => {
    return turn(userPrincipal(req), CaseParams.parse(req.params).caseId, null, null);
  });

  app.post('/cases/:caseId/interview/messages', { preHandler: guard.user(['client']) }, async (req) => {
    const { text } = interview.SendMessageRequest.parse(req.body);
    // Identifiers and dates of birth belong in the private details, never in the chat.
    if (containsIdentifier(text, { freeText: true })) {
      throw new HttpError(
        400,
        'identifier_in_message',
        'Please do not type SSNs, account numbers or full dates in the chat. Use the private details at the top of the page for those, and write other dates like "April 15".',
      );
    }
    return turn(userPrincipal(req), CaseParams.parse(req.params).caseId, text, null);
  });

  /** The client's screen calls this after saving an identifier as a private detail. */
  app.post('/cases/:caseId/interview/identifier-saved', { preHandler: guard.user(['client']) }, async (req) => {
    const { kind, subject } = IdentifierSaved.parse(req.body);
    const label = interview.IDENTIFIER_REQUIREMENTS.find((r) => r.subject === subject && (r.kind === kind || (kind === 'itin' && r.kind === 'ssn')))?.label ?? `${kind} for ${subject}`;
    const note = `(Private details: the client has saved the ${label}. You never see the value. Do not ask for it again; continue with the next item.)`;
    return turn(userPrincipal(req), CaseParams.parse(req.params).caseId, null, note);
  });

  /** The client's screen calls this when the client is done with a tax form, so the interview goes on. */
  app.post('/cases/:caseId/interview/document-confirmed', { preHandler: guard.user(['client']) }, async (req) => {
    const { accepted } = FormDecided.parse(req.body);
    const turnedDown = '(The client chose not to use a tax form they had uploaded. Nothing from it is recorded. Go on with the next item still needed.)';
    const confirmed =
      '(The client has confirmed the values of a tax form they uploaded. They are listed under Recorded so far. Do not record them or ask for them. Thank the client in a few words and ask for the next item still needed.)';
    return turn(userPrincipal(req), CaseParams.parse(req.params).caseId, null, accepted ? confirmed : turnedDown);
  });

  app.get('/cases/:caseId/interview', { preHandler: guard.user(['client', 'cpa']) }, async (req) => {
    const p = userPrincipal(req);
    const { caseId } = CaseParams.parse(req.params);
    // Read first: once it is false, the case and messages read next include all of the last turn.
    const replying = await store.turnRunning(caseId);
    const c = await loadCase(p, caseId);
    await auditRead(p, c, 'interview.viewed');
    return { ...(await state(c)), replying };
  });

  /** Open questions, flags and missing documents: for the CPA only. */
  app.get('/cases/:caseId/interview/notes', { preHandler: guard.user(['cpa']) }, async (req) => {
    const p = userPrincipal(req);
    const c = await loadCase(p, CaseParams.parse(req.params).caseId);
    await auditRead(p, c, 'interview.notes_viewed');
    return (await loadChecklist(ports, store, c.id)).notes;
  });

  /** The same for the summary service, which records who reads the summary. */
  app.get('/internal/cases/:caseId/notes', { preHandler: guard.service(['summary']) }, async (req): Promise<interview.InterviewNote[]> => (await loadChecklist(ports, store, CaseParams.parse(req.params).caseId)).notes);

  return app;
}
