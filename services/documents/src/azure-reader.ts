import type { AnalyzeResult } from './mapping.ts';
import type { DocumentReader } from './ports.ts';

/** Reads W-2s, 1099s and more, also several forms in one file. */
const MODEL = 'documentintelligence/documentModels/prebuilt-tax.us';
const VERSION = '?api-version=2024-11-30';
/** All the time one file may take, deleting included. The document's lease in this service lasts five minutes. */
const TIME_MS = 200_000;
/** Kept back from that to delete the result. */
const DELETE_MS = 50_000;
const POLL_MS = 1_500;
const REQUEST_MS = 30_000;

type Options = {
  endpoint: string;
  key: string;
  /** Told when a result could not be deleted at Azure. It then goes by itself within 24 hours. */
  onNotDeleted?: () => void;
  /** For tests. */
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

/** Only a code: what Azure writes about a file could repeat what is in it. */
const failure = (code: string) => new Error(`azure_${code}`);

/**
 * Azure AI Document Intelligence, over its REST API. The result holds the SSN and everything else
 * on the paper, so only the forms' fields are passed on, to mapAnalyzeResult, and the file and the
 * result are deleted at Azure as soon as they have been read, instead of after its 24 hours.
 */
export function azureReader({ endpoint, key, onNotDeleted, fetch: send = fetch, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now }: Options): DocumentReader {
  const base = new URL(endpoint);

  /** One request. When Azure is too busy to take it, it is sent again, for as long as there is time. */
  async function request(url: string, until: number, init: RequestInit = {}): Promise<Response> {
    for (let pause = POLL_MS; ; pause *= 2) {
      const left = until - now();
      if (left <= 0) throw failure('timeout');
      const res = await send(url, { ...init, headers: { ...init.headers, 'ocp-apim-subscription-key': key }, redirect: 'error', signal: AbortSignal.timeout(Math.min(REQUEST_MS, left)) }).catch(() => {
        throw failure('no_answer');
      });
      if (res.status !== 429) return res;
      const wait = Number(res.headers.get('retry-after')) * 1000 || pause;
      if (now() + wait >= until) return res;
      await sleep(wait);
    }
  }

  async function resultOf(address: string, until: number): Promise<AnalyzeResult> {
    for (let stumbles = 0; ; ) {
      if (now() + POLL_MS >= until) throw failure('timeout');
      await sleep(POLL_MS);
      // Asking again changes nothing at Azure, so a few lost connections and server errors are sat out.
      const res = await request(address, until).catch((err: Error) => {
        if (err.message !== 'azure_no_answer' || ++stumbles >= 4) throw err;
        return null;
      });
      if (!res) continue;
      if (res.status !== 200) {
        if (res.status >= 500 && ++stumbles < 4) continue;
        throw failure(String(res.status));
      }
      const { status, analyzeResult } = (await res.json()) as { status?: string; analyzeResult?: AnalyzeResult };
      if (status === 'succeeded') return { documents: (analyzeResult?.documents ?? []).map(({ docType, confidence, fields }) => ({ docType, confidence, fields })) };
      if (status === 'failed') throw failure('failed');
    }
  }

  return {
    async read({ bytes, mediaType }) {
      const end = now() + TIME_MS;
      const until = end - DELETE_MS;
      const url = new URL(`${MODEL}:analyze${VERSION}`, base).href;
      const sent = await request(url, until, { method: 'POST', headers: { 'content-type': mediaType }, body: new Uint8Array(bytes) }).catch((err: unknown) => {
        // It may have arrived all the same, and then its result is there without an address.
        onNotDeleted?.();
        throw err;
      });
      const address = sent.headers.get('operation-location') ?? '';
      // The key goes along with every request, so only to our own endpoint.
      const ours = URL.canParse(address) && new URL(address).origin === base.origin;
      if (sent.status !== 202 || !ours) {
        // Not sent again: after a server error, Azure may have taken the file.
        if (sent.status >= 500 || sent.status === 202) onNotDeleted?.();
        throw failure(sent.status === 202 ? 'bad_answer' : String(sent.status));
      }
      try {
        return await resultOf(address, until);
      } finally {
        const deleted = await request(address, end, { method: 'DELETE' }).catch(() => null);
        if (!deleted?.ok) onNotDeleted?.();
      }
    },
  };
}
