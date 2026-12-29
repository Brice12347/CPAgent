import { handlePost, idFrom, json, relay } from '@cpagent/web-kit/api.ts';
import { callService } from '@cpagent/web-kit/services.ts';
import { z } from 'zod';
import { demoRetry } from '../../../../../lib/demo-data.ts';

/** Reads a file again after a failure. */
export async function POST(req: Request, { params }: { params: Promise<{ documentId: string }> }) {
  const id = await idFrom(params, 'documentId');
  if (!id) return json(404, { error: 'document_not_found' });
  return handlePost(req, z.strictObject({}), async ({ demo }) => (demo ? demoRetry(id) : relay(await callService('documents', 'POST', `/documents/${id}/retry`, {}))));
}
