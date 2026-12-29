import { vault } from '@cpagent/contracts';
import { handlePost, idFrom, json, relay } from '@cpagent/web-kit/api.ts';
import { callService } from '@cpagent/web-kit/services.ts';
import { demoReveal } from '../../../../../lib/demo-data.ts';

/**
 * Shows one private detail. The vault records who asked and why in the audit log before it answers.
 * The value passes through here once, is not logged, and the answer may not be stored.
 */
export async function POST(req: Request, { params }: { params: Promise<{ identifierId: string }> }) {
  const id = await idFrom(params, 'identifierId');
  if (!id) return json(404, { error: 'identifier_not_found' });
  return handlePost(req, vault.RevealIdentifierRequest, async ({ body, demo }) => (demo ? demoReveal(id) : relay(await callService('vault', 'POST', `/identifiers/${id}/reveal`, body))));
}
