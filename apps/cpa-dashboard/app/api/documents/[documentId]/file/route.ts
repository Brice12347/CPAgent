import { documents } from '@cpagent/contracts';
import { handleGet, idFrom, json, relay } from '@cpagent/web-kit/api.ts';
import { fetchFile } from '@cpagent/web-kit/services.ts';
import { demoFile } from '../../../../../lib/demo-data.ts';
import { problemText } from '../../../../../lib/wording.ts';

const EXTENSION: Record<documents.MediaType, string> = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg' };

/**
 * The original file, SSN included, for its own tab. It is passed on and never kept: not here, and
 * not in the browser's cache. The documents service lets only the CPA have it and records it first.
 * It opens only from a link on this site, so its address alone shows nothing: a browser that does
 * not say where a request comes from gets no file.
 */
export async function GET(req: Request, { params }: { params: Promise<{ documentId: string }> }) {
  const id = await idFrom(params, 'documentId');
  const fromHere = req.headers.get('sec-fetch-site') === 'same-origin';
  const res = !id ? json(404, { error: 'document_not_found' }) : !fromHere ? json(403, { error: 'forbidden' }) : await handleGet(req, async ({ demo }) => {
    const file = demo ? demoFile(id) : await fetchFile('documents', `/documents/${id}/file`);
    if ('status' in file) return relay(file);
    // Only the kinds of file that can be uploaded are ever shown as what they are.
    const type = documents.MediaType.safeParse(file.type).data;
    if (!type) return json(502, { error: 'service_unavailable' });
    return new Response(file.bytes, {
      headers: {
        'content-type': type,
        // A neutral name, because the browser puts it in the tab and offers it when saving.
        'content-disposition': `inline; filename="tax-form.${EXTENSION[type]}"`,
        'cache-control': 'no-store',
        'cross-origin-resource-policy': 'same-origin',
      },
    });
  });
  if (res.ok) return res;
  // It has a tab of its own, so a refusal is written for a person.
  const { error } = (await res.json()) as { error?: string };
  const text = error === 'forbidden' ? 'Open this file from the return itself. If you just did, close this tab and open it once more.' : error === 'service_unavailable' || !error ? 'The file could not be opened. Close this tab and try again in a minute.' : problemText(error);
  return new Response(text, { status: res.status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}
