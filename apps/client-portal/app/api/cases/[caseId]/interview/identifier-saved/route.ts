import { vault } from '@cpagent/contracts';
import { caseIdFrom, handlePost, json, relay } from '../../../../../../lib/api.ts';
import { demoRead, demoView } from '../../../../../../lib/demo-data.ts';
import { callService } from '../../../../../../lib/services.ts';

const Saved = vault.PutIdentifierRequest.pick({ kind: true, subject: true });

/**
 * Tells the interview again that a private detail is in the vault, when a running turn refused the
 * first notice. It carries the kind and subject only: the value is never sent twice.
 */
export async function POST(req: Request, { params }: { params: Promise<{ caseId: string }> }) {
  const caseId = await caseIdFrom(params);
  if (!caseId) return json(404, { error: 'not_found' });
  return handlePost(req, Saved, async ({ body, demo }) => {
    if (demo) {
      const view = demoView('interview');
      return json(200, demoRead(caseId) ?? (view.step === 'interview' ? view.interview : null));
    }
    return relay(await callService('interview', 'POST', `/cases/${caseId}/interview/identifier-saved`, body));
  });
}
