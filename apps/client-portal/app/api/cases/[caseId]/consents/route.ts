import { consent } from '@cpagent/contracts';
import { caseIdFrom, handlePost, json, relay } from '../../../../../lib/api.ts';
import { DEMO_CONSENT_TEXT } from '../../../../../lib/demo-data.ts';
import { callService } from '../../../../../lib/services.ts';

/** Signs the Section 7216 consent for the case. The response carries a copy for the client to keep. */
export async function POST(req: Request, { params }: { params: Promise<{ caseId: string }> }) {
  const caseId = await caseIdFrom(params);
  if (!caseId) return json(404, { error: 'not_found' });
  return handlePost(req, consent.SignConsentRequest, async ({ body, demo }) => {
    if (demo) {
      const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
      if (norm(body.signatureName) !== norm(body.taxpayerName)) return json(400, { error: 'signature_mismatch' });
      const text = `${DEMO_CONSENT_TEXT.title}\n\n${DEMO_CONSENT_TEXT.body}\n\n---\nTaxpayer: ${body.taxpayerName}\nSigned electronically by typing the name: ${body.signatureName}\n`;
      return json(201, { consent: { id: '00000000-0000-4000-8000-000000000003' }, copy: { consentId: '00000000-0000-4000-8000-000000000003', text } });
    }
    return relay(await callService('consent', 'POST', `/cases/${caseId}/consents`, body));
  });
}
