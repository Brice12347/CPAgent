import { consent } from '@cpagent/contracts';
import { handlePost, relay } from '@cpagent/web-kit/api.ts';
import { callService } from '@cpagent/web-kit/services.ts';
import { demoPublish } from '../../../lib/demo-data.ts';

/** Publishes new consent wording. It becomes the active one at once, and everyone has to sign it. */
export async function POST(req: Request) {
  return handlePost(req, consent.CreateConsentTextRequest, async ({ body, demo }) => (demo ? demoPublish(body) : relay(await callService('consent', 'POST', '/consent-texts', body))));
}
