import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { tax } from '@cpagent/contracts';
import { HttpError, actorOf, assertCaseAccess, createGuards, createServer, principalOf, type AuditPort, type AuthDeps } from '@cpagent/service-kit';
import type { TaxEnginePorts } from './ports.ts';
import { computeReturn } from './return.ts';
import { YEAR_2026 } from './years/2026.ts';

export type TaxEngineDeps = AuthDeps & {
  audit: AuditPort;
  ports: TaxEnginePorts;
  logLevel?: string | false;
};

const CaseParams = z.object({ caseId: z.uuid() });
const YEARS = [YEAR_2026];

export function buildApp(deps: TaxEngineDeps): FastifyInstance {
  const app = createServer({ logLevel: deps.logLevel ?? false });
  const guard = createGuards(deps);

  /**
   * The return computed from the facts recorded now. Nothing is stored. It is for the CPA and for
   * the services that write for the CPA: a client is never told what they owe.
   */
  app.get('/cases/:caseId/return', { preHandler: guard.userOrService({ roles: ['cpa'], services: ['forms', 'summary'] }) }, async (req): Promise<tax.CaseReturn> => {
    const p = principalOf(req);
    const { caseId } = CaseParams.parse(req.params);
    const access = await deps.ports.getCase(caseId);
    if (!access) throw new HttpError(404, 'case_not_found');
    assertCaseAccess(p, access);
    const year = YEARS.find((y) => y.taxYear === access.taxYear);
    if (!year) throw new HttpError(409, 'tax_year_not_supported', `The tax engine has no rules for ${access.taxYear}`);

    const computed = computeReturn(year, await deps.ports.record(caseId));
    // Ids and counts only. Recorded before the return is sent, so an unaudited read fails.
    await deps.audit.record({
      tenantId: access.tenantId,
      actor: actorOf(p),
      action: 'tax.return_viewed',
      subject: { type: 'case', id: caseId },
      caseId,
      metadata: {
        taxYear: year.taxYear,
        rules: year.version,
        facts: computed.factsUsed.length,
        lines: computed.lines.length,
        withoutValue: computed.lines.filter((l) => l.value === null).length,
        needs: computed.needs.length,
        toConfirm: computed.toConfirm.length,
      },
    });
    return { ...computed, caseId, caseStatus: access.status, computedAt: new Date().toISOString() };
  });

  return app;
}
