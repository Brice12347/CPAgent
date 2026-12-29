import { handleGet, json, relay } from '@cpagent/web-kit/api.ts';
import type { FileBody, ServiceResult } from '@cpagent/web-kit/services.ts';
import { problemText } from './wording.ts';

/**
 * A file with a client's private details in full, for a tab of its own. It is passed on and never
 * kept: not here, and not in the browser's cache. The service it comes from lets only the CPA have
 * it and records it first. It opens only from a link on this site, so its address alone shows
 * nothing: a browser that does not say where a request comes from gets no file.
 */
export async function privateFile(req: Request, extensions: Readonly<Record<string, string>>, name: string, missing: string | null, fetchIt: (demo: boolean) => Promise<FileBody | ServiceResult>): Promise<Response> {
  const fromHere = req.headers.get('sec-fetch-site') === 'same-origin';
  const res = missing ? json(404, { error: missing }) : !fromHere ? json(403, { error: 'forbidden' }) : await handleGet(req, async ({ demo }) => {
    const file = await fetchIt(demo);
    if ('status' in file) return relay(file);
    // Only the kinds of file that are expected are ever shown as what they are.
    if (!Object.hasOwn(extensions, file.type)) return json(502, { error: 'service_unavailable' });
    return new Response(file.bytes, {
      headers: {
        'content-type': file.type,
        // A neutral name, because the browser puts it in the tab and offers it when saving.
        'content-disposition': `inline; filename="${name}.${extensions[file.type]}"`,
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
