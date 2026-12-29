import { handlePost, idFrom, json, relay } from '@cpagent/web-kit/api.ts';
import { callService } from '@cpagent/web-kit/services.ts';
import { z } from 'zod';
import { demoRevoke } from '../../../../../lib/demo-data.ts';

/** Withdraws an invitation: its code stops working. */
export async function POST(req: Request, { params }: { params: Promise<{ invitationId: string }> }) {
  const id = await idFrom(params, 'invitationId');
  if (!id) return json(404, { error: 'invitation_not_found' });
  return handlePost(req, z.strictObject({}), async ({ demo }) => (demo ? demoRevoke(id) : relay(await callService('identity', 'POST', `/invitations/${id}/revoke`, {}))));
}
