import { identity } from '@cpagent/contracts';
import { handlePost, json, relay } from '../../../lib/api.ts';
import { callService } from '../../../lib/services.ts';

/** Turns the signed-in Clerk user into a CPAgent client account, using the CPA's invitation code. */
export async function POST(req: Request) {
  return handlePost(req, identity.AcceptInvitationRequest, async ({ body, demo }) => {
    if (demo) return json(201, { ok: true });
    return relay(await callService('identity', 'POST', '/invitations/accept', body));
  });
}
