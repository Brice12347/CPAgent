import { documents } from '@cpagent/contracts';
import { handlePost, idFrom, json, relay } from '@cpagent/web-kit/api.ts';
import { callService } from '@cpagent/web-kit/services.ts';
import { demoReview } from '../../../../../lib/demo-data.ts';

/** The CPA's decision on the forms of a file. A 409 may come back with a question to answer. */
export async function POST(req: Request, { params }: { params: Promise<{ documentId: string }> }) {
  const id = await idFrom(params, 'documentId');
  if (!id) return json(404, { error: 'document_not_found' });
  return handlePost(req, documents.ReviewRequest, async ({ body, demo }) => (demo ? demoReview(id, body) : relay(await callService('documents', 'POST', `/documents/${id}/review`, body))));
}
