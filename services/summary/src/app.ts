import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { cases, type summary } from '@cpagent/contracts';
import { HttpError, actorOf, assertCaseAccess, createGuards, createServer, userPrincipal, type AuditPort, type AuthDeps } from '@cpagent/service-kit';
import { buildSummary } from './build.ts';
import type { SummaryPorts } from './ports.ts';

export type SummaryDeps = AuthDeps & {
  audit: AuditPort;
  ports: SummaryPorts;
  logLevel?: string | false;
};

const CaseParams = z.object({ caseId: z.uuid() });
/** The CPA gets the summary once the interview is over, and not while the client is still answering. */
const FINISHED: readonly cases.CaseStatus[] = ['submitted', 'in_review', 'closed'];

export function buildApp(deps: SummaryDeps): FastifyInstance {
  const app = createServer({ logLevel: deps.logLevel ?? false });
  const guard = createGuards(deps);
  const { audit, ports } = deps;

  /** Everything the summary is made from, as of one moment. */
  async function gather(caseId: string) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const facts = await ports.facts(caseId);
      const [computed, notes, documents, identifiers] = await Promise.all([ports.computed(caseId), ports.notes(caseId), ports.documents(caseId), ports.identifiers(caseId)]);
      // The sources come from the facts and the amounts from the tax engine: nothing may have changed in between.
      if (cases.sameFacts(facts, await ports.facts(caseId))) return { facts, notes, documents, identifiers, computed };
    }
    throw new HttpError(409, 'case_changed', 'The answers have just changed');
  }

  /**
   * The detailed summary, for the CPA only: it holds suggestions and what the client owes, which a
   * client is never told. It is made when it is asked for, and not stored.
   */
  app.get('/cases/:caseId/summary', { preHandler: guard.user(['cpa']) }, async (req): Promise<summary.CaseSummary> => {
    const p = userPrincipal(req);
    const { caseId } = CaseParams.parse(req.params);
    const c = await ports.getCase(caseId);
    if (!c) throw new HttpError(404, 'case_not_found');
    assertCaseAccess(p, c);
    if (!FINISHED.includes(c.status)) throw new HttpError(409, 'interview_not_finished');
    const made = buildSummary({ ...(await gather(caseId)), status: c.status, now: new Date() });
    // Counts only. Recorded before the summary is sent, so an unaudited read fails.
    await audit.record({
      tenantId: c.tenantId,
      actor: actorOf(p),
      action: 'summary.viewed',
      subject: { type: 'case', id: caseId },
      caseId,
      metadata: { taxYear: c.taxYear, flagged: made.flagged.length, missingDocuments: made.missingDocuments.length, openQuestions: made.openQuestions.length, suggestions: made.suggestions.length },
    });
    return made;
  });

  return app;
}
