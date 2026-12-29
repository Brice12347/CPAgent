import { describe, expect, it } from 'vitest';
import { createAdapters } from '../src/adapters.ts';
import { azureReader } from '../src/azure-reader.ts';

const ENDPOINT = 'https://made-up.cognitiveservices.azure.com/';
const RESULT = `${ENDPOINT}documentintelligence/documentModels/prebuilt-tax.us/analyzeResults/abc`;
type Reply = { status: number; headers?: Record<string, string>; body?: unknown };
const accepted: Reply = { status: 202, headers: { 'operation-location': `${RESULT}?api-version=2024-11-30` } };
const done: Reply = { status: 200, body: { status: 'succeeded', analyzeResult: { content: 'SSN 123-45-6789', pages: [{}], documents: [{ docType: 'tax.us.w2', confidence: 0.9, fields: { TaxYear: { valueString: '2026' } } }] } } };
const deleted: Reply = { status: 204 };

/** Azure with its answers in order. A repeated last answer stands for "still running". */
function azure(replies: Reply[], over: object = {}) {
  const calls: Array<{ method: string; url: string; key: string | null; type: string | null }> = [];
  const waits: number[] = [];
  let clock = 0;
  const reader = azureReader({
    endpoint: ENDPOINT,
    key: 'made-up-key',
    now: () => clock,
    fetch: async (url, init) => {
      clock += 2_000;
      const h = new Headers(init?.headers);
      calls.push({ method: init?.method ?? 'GET', url: String(url), key: h.get('ocp-apim-subscription-key'), type: h.get('content-type') });
      const r = replies.length > 1 ? replies.shift()! : replies[0]!;
      if (r.status === 0) throw new TypeError('fetch failed');
      return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: r.headers });
    },
    sleep: async (ms) => {
      clock += ms;
      waits.push(ms);
    },
    ...over,
  });
  return { calls, waits, took: () => clock, read: () => reader.read({ bytes: Buffer.from('%PDF-'), mediaType: 'application/pdf' }) };
}

describe('azureReader', () => {
  it('sends the file, waits for the result, keeps only the forms, and deletes the rest at Azure', async () => {
    const a = azure([accepted, { status: 200, body: { status: 'running' } }, done, deleted]);
    expect(await a.read()).toEqual({ documents: [{ docType: 'tax.us.w2', confidence: 0.9, fields: { TaxYear: { valueString: '2026' } } }] });
    expect(a.calls.map((c) => c.method)).toEqual(['POST', 'GET', 'GET', 'DELETE']);
    expect(a.calls[0]).toMatchObject({ url: `${ENDPOINT}documentintelligence/documentModels/prebuilt-tax.us:analyze?api-version=2024-11-30`, key: 'made-up-key', type: 'application/pdf' });
    expect(a.calls[3]!.url).toBe(`${RESULT}?api-version=2024-11-30`);
  });

  it('waits as long as Azure asks when there are too many requests, and gives up in the end', async () => {
    const busy: Reply = { status: 429, headers: { 'retry-after': '22' } };
    const a = azure([busy, accepted, busy, done, deleted]);
    await a.read();
    expect(a.waits).toContain(22_000);
    const b = azure([busy]);
    await expect(b.read()).rejects.toThrow('azure_429');
    expect(b.calls.length).toBeLessThan(8);
  });

  it('asks again when the connection drops while waiting, but not for ever', async () => {
    const dropped: Reply = { status: 0 };
    const a = azure([accepted, dropped, dropped, done, deleted]);
    expect((await a.read()).documents).toHaveLength(1);
    expect(a.calls.map((c) => c.method)).toEqual(['POST', 'GET', 'GET', 'GET', 'DELETE']);
    const b = azure([accepted, dropped]);
    await expect(b.read()).rejects.toThrow('azure_no_answer');
    expect(b.calls.filter((c) => c.method === 'GET')).toHaveLength(4);
  });

  it('deletes the result also when reading failed or took too long', async () => {
    const failed = azure([accepted, { status: 200, body: { status: 'failed', error: { message: 'about 123-45-6789' } } }, deleted]);
    await expect(failed.read()).rejects.toThrow(/^azure_failed$/);
    expect(failed.calls.at(-1)!.method).toBe('DELETE');
    const slow = azure([accepted, { status: 200, body: { status: 'running' } }]);
    await expect(slow.read()).rejects.toThrow('azure_timeout');
    expect(slow.calls.at(-1)!.method).toBe('DELETE');
  });

  it('says when a result could not be deleted, and still gives it', async () => {
    const left: string[] = [];
    const a = azure([accepted, done, { status: 500 }], { onNotDeleted: () => left.push('left') });
    expect((await a.read()).documents).toHaveLength(1);
    expect(left).toEqual(['left']);
  });

  it('never follows an address outside its own endpoint, and says that a result may be left', async () => {
    const left: string[] = [];
    const a = azure([{ status: 202, headers: { 'operation-location': 'https://elsewhere.example/results/1' } }], { onNotDeleted: () => left.push('left') });
    await expect(a.read()).rejects.toThrow('azure_bad_answer');
    expect([a.calls.length, left.length]).toEqual([1, 1]);
  });

  it('does not send a file twice when Azure may have taken it, and says so', async () => {
    const left: string[] = [];
    const a = azure([{ status: 504 }, accepted, done, deleted], { onNotDeleted: () => left.push('left') });
    await expect(a.read()).rejects.toThrow('azure_504');
    expect([a.calls.length, left.length]).toEqual([1, 1]);
    const lost = azure([accepted], { onNotDeleted: () => left.push('left'), fetch: async () => Promise.reject(new Error('connection reset by 10.0.0.1')) });
    await expect(lost.read()).rejects.toThrow('azure_no_answer');
    expect(left).toHaveLength(2);
    // A plain refusal is no such case.
    await expect(azure([{ status: 400 }], { onNotDeleted: () => left.push('left') }).read()).rejects.toThrow('azure_400');
    expect(left).toHaveLength(2);
  });

  it('is done well before the lease on the document runs out, whatever Azure does', async () => {
    const running: Reply = { status: 200, body: { status: 'running' } };
    const busy: Reply = { status: 429, headers: { 'retry-after': '55' } };
    for (const replies of [[accepted, running], [busy, accepted, ...Array.from({ length: 60 }, (_, i) => (i % 3 ? running : busy)), running], [accepted, busy]]) {
      const a = azure(replies);
      await expect(a.read()).rejects.toThrow(/^azure_/);
      expect(a.took()).toBeLessThan(270_000);
    }
  });

  it('is used only when it is set up in full, with an Azure address', () => {
    const config = { NODE_ENV: 'development' as const, DOCUMENTS_LOCAL_DIR: '/tmp/none', DOCUMENTS_LOCAL_KEY_B64: Buffer.alloc(32).toString('base64'), DOCUMENTS_READER: 'azure' as const };
    expect(() => createAdapters(config)).toThrow(/AZURE_DOCUMENT/);
    expect(() => createAdapters({ ...config, AZURE_DOCUMENT_ENDPOINT: 'https://evil.example/', AZURE_DOCUMENT_KEY: 'k' })).toThrow(/AZURE_DOCUMENT_ENDPOINT/);
    expect(createAdapters({ ...config, AZURE_DOCUMENT_ENDPOINT: ENDPOINT, AZURE_DOCUMENT_KEY: 'k' }).reader).toBeDefined();
    expect(() => createAdapters({ ...config, NODE_ENV: 'production', AZURE_DOCUMENT_ENDPOINT: ENDPOINT, AZURE_DOCUMENT_KEY: 'k' })).toThrow(/not allowed in production/);
  });
});
