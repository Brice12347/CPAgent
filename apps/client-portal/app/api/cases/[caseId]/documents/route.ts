import { caseIdFrom, handleGet, handleUpload, json, relay } from '../../../../../lib/api.ts';
import { demoList, demoUpload } from '../../../../../lib/demo-documents.ts';
import { callService } from '../../../../../lib/services.ts';

type Context = { params: Promise<{ caseId: string }> };

/** The client's documents and how far each has got. The page looks here while a file is being read. */
export async function GET(req: Request, { params }: Context) {
  const caseId = await caseIdFrom(params);
  if (!caseId) return json(404, { error: 'not_found' });
  return handleGet(req, async ({ demo }) => (demo ? json(200, demoList(caseId)) : relay(await callService('documents', 'GET', `/cases/${caseId}/documents`))));
}

/** Passes on a file. Only its bytes and type go along, never its name. */
export async function POST(req: Request, { params }: Context) {
  const caseId = await caseIdFrom(params);
  if (!caseId) return json(404, { error: 'not_found' });
  return handleUpload(req, async ({ file, demo }) => (demo ? demoUpload(caseId, file) : relay(await callService('documents', 'POST', `/cases/${caseId}/documents`, file))));
}
