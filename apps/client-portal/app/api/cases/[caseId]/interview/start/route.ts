import { z } from 'zod';
import { caseIdFrom, handlePost, json, relay } from '../../../../../../lib/api.ts';
import { demoView } from '../../../../../../lib/demo-data.ts';
import { callService } from '../../../../../../lib/services.ts';

/** Opens the interview, or returns it as it stands when it has already started (resume). */
export async function POST(req: Request, { params }: { params: Promise<{ caseId: string }> }) {
  const caseId = await caseIdFrom(params);
  if (!caseId) return json(404, { error: 'not_found' });
  return handlePost(req, z.object({}), async ({ demo }) => {
    if (demo) {
      const view = demoView('interview');
      return json(200, view.step === 'interview' ? view.interview : null);
    }
    return relay(await callService('interview', 'POST', `/cases/${caseId}/interview/start`));
  });
}
