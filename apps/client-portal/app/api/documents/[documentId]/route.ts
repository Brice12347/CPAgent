import { documentIdFrom, handleGet, json, relay } from '../../../../lib/api.ts';
import { demoDetail } from '../../../../lib/demo-documents.ts';
import { callService } from '../../../../lib/services.ts';

/** What was read from one document. The file itself is not offered here: it is for the CPA only. */
export async function GET(req: Request, { params }: { params: Promise<{ documentId: string }> }) {
  const id = await documentIdFrom(params);
  if (!id) return json(404, { error: 'document_not_found' });
  return handleGet(req, async ({ demo }) => (demo ? demoDetail(id) : relay(await callService('documents', 'GET', `/documents/${id}`))));
}
