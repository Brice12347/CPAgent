import { handleGet, idFrom, json, relay } from '@cpagent/web-kit/api.ts';
import { callService } from '@cpagent/web-kit/services.ts';
import { demoConsentCopy } from '../../../../../lib/demo-data.ts';

/** The consent as the client signed it, with the wording of that version. */
export async function GET(req: Request, { params }: { params: Promise<{ consentId: string }> }) {
  const id = await idFrom(params, 'consentId');
  if (!id) return json(404, { error: 'consent_not_found' });
  return handleGet(req, async ({ demo }) => (demo ? demoConsentCopy(id) : relay(await callService('consent', 'GET', `/consents/${id}/copy`))));
}
