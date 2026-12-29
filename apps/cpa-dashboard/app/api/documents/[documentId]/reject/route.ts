import { handlePost, idFrom, json, relay } from '@cpagent/web-kit/api.ts';
import { callService } from '@cpagent/web-kit/services.ts';
import { z } from 'zod';
import { demoRemove } from '../../../../../lib/demo-data.ts';

/** Removes a file. The service refuses while a value from it is in the return. */
export async function POST(req: Request, { params }: { params: Promise<{ documentId: string }> }) {
  const id = await idFrom(params, 'documentId');
  if (!id) return json(404, { error: 'document_not_found' });
  return handlePost(req, z.strictObject({}), async ({ demo }) => (demo ? demoRemove(id) : relay(await callService('documents', 'POST', `/documents/${id}/reject`, {}))));
}
