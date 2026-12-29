import { z } from 'zod';
import { documentIdFrom, handlePost, json, relay } from '../../../../../lib/api.ts';
import { demoRetry } from '../../../../../lib/demo-documents.ts';
import { callService } from '../../../../../lib/services.ts';

/** Reads a document again after a failure. */
export async function POST(req: Request, { params }: { params: Promise<{ documentId: string }> }) {
  const id = await documentIdFrom(params);
  if (!id) return json(404, { error: 'document_not_found' });
  return handlePost(req, z.strictObject({}), async ({ demo }) => (demo ? demoRetry(id) : relay(await callService('documents', 'POST', `/documents/${id}/retry`, {}))));
}
