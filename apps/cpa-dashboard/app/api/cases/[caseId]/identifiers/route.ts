import { vault } from '@cpagent/contracts';
import { handlePost, idFrom, json, relay } from '@cpagent/web-kit/api.ts';
import { callService } from '@cpagent/web-kit/services.ts';
import { z } from 'zod';
import { demoEnter } from '../../../../../lib/demo-data.ts';
import { entryProblem } from '../../../../../lib/private.ts';

const Body = z.strictObject({ ...vault.PutIdentifierRequest.shape, /** The one on the CPA's page that this takes the place of, or null when none was there. */ replaces: z.uuid().nullable() });

/**
 * Enters a private detail as the CPA. The value goes on to the vault, which encrypts it, and
 * nowhere else: it is not logged, and only the masked form comes back.
 */
export async function POST(req: Request, { params }: { params: Promise<{ caseId: string }> }) {
  const id = await idFrom(params, 'caseId');
  if (!id) return json(404, { error: 'case_not_found' });
  return handlePost(req, Body, async ({ body: { replaces, ...entry }, demo }) => {
    if (demo) return demoEnter(id, entry, replaces);
    const now = await callService('vault', 'GET', `/cases/${id}/identifiers`);
    if (now.status !== 200) return relay(now);
    const have = z.array(vault.IdentifierSummary).safeParse(now.body).data;
    if (!have) return json(502, { error: 'service_unavailable' });
    const problem = entryProblem(have, { ...entry, replaces });
    if (problem) return json(problem === 'bad_request' ? 400 : 409, { error: problem });
    const stored = await callService('vault', 'PUT', `/cases/${id}/identifiers`, { ...entry, replaces });
    if (stored.status !== 200) return relay(stored);
    const saved = vault.IdentifierSummary.safeParse(stored.body).data;
    return saved ? json(200, { masked: saved.masked }) : json(502, { error: 'service_unavailable' });
  });
}
