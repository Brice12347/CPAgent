import { idFrom } from '@cpagent/web-kit/api.ts';
import { fetchFile } from '@cpagent/web-kit/services.ts';
import { demoFile } from '../../../../../lib/demo-data.ts';
import { privateFile } from '../../../../../lib/private-file.ts';

/** The original file as the client added it, SSN included. */
export async function GET(req: Request, { params }: { params: Promise<{ documentId: string }> }) {
  const id = await idFrom(params, 'documentId');
  return privateFile(req, { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg' }, 'tax-form', id ? null : 'document_not_found', async (demo) => (demo ? demoFile(id!) : fetchFile('documents', `/documents/${id}/file`)));
}
