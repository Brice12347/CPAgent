import { cases } from '@cpagent/contracts';
import { handlePost, idFrom, json, relay } from '@cpagent/web-kit/api.ts';
import { callService } from '@cpagent/web-kit/services.ts';
import { z } from 'zod';
import { demoMove } from '../../../../../lib/demo-data.ts';

const Body = z.strictObject({ status: cases.CaseStatus, /** Where the return stood on the CPA's page. */ from: cases.CaseStatus });

/**
 * Moves the return on, if it still stands where the CPA saw it: from an old page, closing a return
 * could end an interview that has started since, for good. The case service decides whether the
 * step is allowed.
 */
export async function POST(req: Request, { params }: { params: Promise<{ caseId: string }> }) {
  const id = await idFrom(params, 'caseId');
  if (!id) return json(404, { error: 'case_not_found' });
  return handlePost(req, Body, async ({ body: { status, from }, demo }) => {
    if (demo) return demoMove(id, status, from);
    const now = await callService('case', 'GET', `/cases/${id}`);
    if (now.status !== 200) return relay(now);
    const kase = cases.Case.safeParse(now.body).data;
    if (!kase) return json(502, { error: 'service_unavailable' });
    if (kase.status !== from) return json(409, { error: 'status_changed' });
    return relay(await callService('case', 'POST', `/cases/${id}/status`, { status }));
  });
}
