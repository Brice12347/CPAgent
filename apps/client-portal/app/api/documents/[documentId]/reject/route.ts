import { z } from 'zod';
import { documentIdFrom, handlePost, json, relay } from '../../../../../lib/api.ts';
import { demoReject } from '../../../../../lib/demo-documents.ts';
import { callService } from '../../../../../lib/services.ts';

/** Removes a document added by mistake. The service refuses while anything from it is in the return. */
export async function POST(req: Request, { params }: { params: Promise<{ documentId: string }> }) {
  const id = await documentIdFrom(params);
  if (!id) return json(404, { error: 'document_not_found' });
  return handlePost(req, z.strictObject({}), async ({ demo }) => (demo ? demoReject(id) : relay(await callService('documents', 'POST', `/documents/${id}/reject`, {}))));
}
