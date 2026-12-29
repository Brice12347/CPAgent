import { documents } from '@cpagent/contracts';
import { documentIdFrom, handlePost, json, relay } from '../../../../../lib/api.ts';
import { demoReview } from '../../../../../lib/demo-documents.ts';
import { callService } from '../../../../../lib/services.ts';

/** The client's decision on the forms of a document. A 409 may come back with a question to answer. */
export async function POST(req: Request, { params }: { params: Promise<{ documentId: string }> }) {
  const id = await documentIdFrom(params);
  if (!id) return json(404, { error: 'document_not_found' });
  return handlePost(req, documents.ReviewRequest, async ({ body, demo }) => (demo ? demoReview(id, body) : relay(await callService('documents', 'POST', `/documents/${id}/review`, body))));
}
