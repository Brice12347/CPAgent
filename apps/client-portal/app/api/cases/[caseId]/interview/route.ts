import { caseIdFrom, handleGet, json, relay } from '../../../../../lib/api.ts';
import { demoStateOf } from '../../../../../lib/demo-documents.ts';
import { callService } from '../../../../../lib/services.ts';

/** Reads the interview as it stands. The page uses it to wait for a late reply. */
export async function GET(req: Request, { params }: { params: Promise<{ caseId: string }> }) {
  const caseId = await caseIdFrom(params);
  if (!caseId) return json(404, { error: 'not_found' });
  return handleGet(req, async ({ demo }) => {
    if (demo) {
      const state = demoStateOf(caseId);
      return state ? json(200, state) : json(404, { error: 'not_found' });
    }
    return relay(await callService('interview', 'GET', `/cases/${caseId}/interview`));
  });
}
