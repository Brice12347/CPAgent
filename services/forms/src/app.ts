import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { cases, tax, type forms } from '@cpagent/contracts';
import { HttpError, actorOf, assertCaseAccess, createGuards, createServer, userPrincipal, type AuditPort, type AuthDeps } from '@cpagent/service-kit';
import { planForms, type Plan } from './plan.ts';
import type { FormsPorts } from './ports.ts';
import { loadTemplates } from './template.ts';
import { FORMS_2026 } from './years/2026.ts';

export type FormsDeps = AuthDeps & {
  audit: AuditPort;
  ports: FormsPorts;
  logLevel?: string | false;
};

const CaseParams = z.object({ caseId: z.uuid() });
const FormParams = CaseParams.extend({ form: tax.TaxForm });
/** The CPA gets the forms once the interview is over, and not while the client is still answering. */
const FINISHED: readonly cases.CaseStatus[] = ['submitted', 'in_review', 'closed'];

const templates = await loadTemplates(FORMS_2026);

export function buildApp(deps: FormsDeps): FastifyInstance {
  const app = createServer({ logLevel: deps.logLevel ?? false });
  const guard = createGuards(deps);
  const { audit, ports } = deps;

  /** Everything about a return that goes on its forms, as of one moment. Private details are still masked. */
  async function prepare(c: cases.CaseAccess): Promise<{ plans: Plan[]; computed: tax.CaseReturn }> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const facts = await ports.facts(c.id);
      const [computed, identifiers] = await Promise.all([ports.computed(c.id), ports.identifiers(c.id)]);
      // The names come from the facts and the amounts from the tax engine: nothing may have changed in between.
      if (cases.sameFacts(facts, await ports.facts(c.id))) return { plans: planForms({ year: FORMS_2026, templates, facts, computed, identifiers }), computed };
    }
    throw new HttpError(409, 'case_changed', 'The answers have just changed');
  }

  async function loadCase(p: ReturnType<typeof userPrincipal>, caseId: string): Promise<cases.CaseAccess> {
    const c = await ports.getCase(caseId);
    if (!c) throw new HttpError(404, 'case_not_found');
    assertCaseAccess(p, c);
    if (c.taxYear !== FORMS_2026.taxYear) throw new HttpError(409, 'tax_year_not_supported', `There are no forms for ${c.taxYear}`);
    if (!FINISHED.includes(c.status)) throw new HttpError(409, 'interview_not_finished');
    return c;
  }

  /** Which forms the return has, and what stays blank on each. It holds no private detail. */
  app.get('/cases/:caseId/forms', { preHandler: guard.user(['cpa']) }, async (req): Promise<forms.CaseForms> => {
    const p = userPrincipal(req);
    const c = await loadCase(p, CaseParams.parse(req.params).caseId);
    const { plans, computed } = await prepare(c);
    await audit.record({ tenantId: c.tenantId, actor: actorOf(p), action: 'forms.list_viewed', subject: { type: 'case', id: c.id }, caseId: c.id, metadata: { taxYear: c.taxYear, forms: plans.map((x) => x.form).join(', ') } });
    return { caseId: c.id, taxYear: c.taxYear, computed: computed.status, forms: plans.map((x) => x.info) };
  });

  /**
   * One official form, filled in, for the CPA only: it shows the client's SSN and bank account. The
   * audit event is saved before the vault is asked for them, and the vault records each one too.
   * The file is made in memory and kept nowhere.
   */
  app.get('/cases/:caseId/forms/:form', { preHandler: guard.user(['cpa']) }, async (req, reply) => {
    const p = userPrincipal(req);
    const { caseId, form } = FormParams.parse(req.params);
    const c = await loadCase(p, caseId);
    const { plans, computed } = await prepare(c);
    const plan = plans.find((x) => x.form === form);
    if (!plan) throw new HttpError(404, 'form_not_needed');
    const title = plan.info.title;
    await audit.record({
      tenantId: c.tenantId,
      actor: actorOf(p),
      action: 'forms.form_opened',
      subject: { type: 'case', id: c.id },
      caseId: c.id,
      metadata: { taxYear: c.taxYear, form, computed: computed.status, privateDetails: plan.secrets.length },
    });
    const revealed = await Promise.all(
      plan.secrets.map(async ({ id, into }) => {
        const value = await ports.reveal(id, `Fill in ${title}`);
        if (value === null) throw new HttpError(409, 'case_changed', 'A private detail has just been replaced');
        return into(value);
      }),
    );
    const file = await templates[form].fill({
      texts: [...plan.marks.texts, ...revealed.flatMap((m) => m.texts ?? [])],
      checks: [...plan.marks.checks, ...revealed.flatMap((m) => m.checks ?? [])],
    });
    return reply.header('content-type', 'application/pdf').header('content-disposition', 'attachment').header('cache-control', 'no-store').send(Buffer.from(file));
  });

  return app;
}
