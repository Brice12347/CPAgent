import { identity } from '@cpagent/contracts';
import { handlePost, relay } from '@cpagent/web-kit/api.ts';
import { callService } from '@cpagent/web-kit/services.ts';
import { demoInvite } from '../../../lib/demo-data.ts';

/** Invites a client. The answer holds the code, which is not stored anywhere and cannot be asked for again. */
export async function POST(req: Request) {
  return handlePost(req, identity.CreateInvitationRequest, async ({ body, demo }) => (demo ? demoInvite(body) : relay(await callService('identity', 'POST', '/invitations', body))));
}
