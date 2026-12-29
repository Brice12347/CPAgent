import { checkRequest, idFrom, json } from '@cpagent/web-kit/api.ts';
import { MAX_BYTES, isFileType } from './documents.ts';
import type { FileBody } from './services.ts';

/** What this app's route handlers use: the checks both web apps share, and uploads, which only clients make. */
export { handleGet, handlePost, json, relay } from '@cpagent/web-kit/api.ts';

/**
 * Runs an upload handler after the same checks, and after checking the declared type and size. The
 * file is read with a limit, never logged, and its name is not asked for. The documents service
 * decides the real type from the bytes.
 */
export async function handleUpload(req: Request, handler: (input: { file: FileBody; demo: boolean }) => Promise<Response>): Promise<Response> {
  const checked = await checkRequest(req);
  if (checked instanceof Response) return checked;
  const type = (req.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (!isFileType(type)) return json(415, { error: 'unsupported_file' });
  // Browsers always say how large a file is. Without it, a cut-off file could not be told from a whole one.
  const size = Number(req.headers.get('content-length') ?? NaN);
  if (!Number.isInteger(size) || size <= 0) return json(400, { error: 'file_required' });
  if (size > MAX_BYTES) return json(413, { error: 'file_too_large' });
  const bytes = await readBytes(req, size);
  if (!bytes) return json(400, { error: 'file_required' });
  return handler({ file: { bytes, type }, demo: checked.demo });
}

/** Exactly `size` bytes, or null: it stops as soon as more arrive than were announced. */
async function readBytes(req: Request, size: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!req.body) return null;
  const bytes = new Uint8Array(size);
  let at = 0;
  const reader = req.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return at === size ? bytes : null;
      if (at + value.length > size) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, at);
      at += value.length;
    }
  } catch {
    return null;
  }
}

export const documentIdFrom = (params: Promise<{ documentId: string }>) => idFrom(params, 'documentId');
export const caseIdFrom = (params: Promise<{ caseId: string }>) => idFrom(params, 'caseId');
