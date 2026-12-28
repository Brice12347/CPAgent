import { describe, expect, it } from 'vitest';
import { cerebrasProvider } from '../src/provider.ts';

/** A stand-in for the Cerebras API: each call takes the next scripted response. */
function fakeCerebras(responses: Array<{ status: number; headers?: Record<string, string>; body?: unknown }>) {
  let calls = 0;
  const fetch = async () => {
    const r = responses[Math.min(calls, responses.length - 1)]!;
    calls++;
    return new Response(JSON.stringify(r.body ?? { error: { message: 'rate limited' } }), {
      status: r.status,
      headers: { 'content-type': 'application/json', ...(r.headers ?? {}) },
    });
  };
  return { fetch, calls: () => calls };
}

const ok = {
  status: 200,
  body: { id: 'x', object: 'chat.completion', created: 0, model: 'gpt-oss-120b', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Hello.' } }], usage: { prompt_tokens: 3, completion_tokens: 1 } },
};
const request = { messages: [{ role: 'user' as const, content: 'hi' }], tools: [] };

describe('cerebrasProvider rate limits', () => {
  it('fails at once when Cerebras asks to wait longer than the limit, instead of sleeping for an hour', async () => {
    const api = fakeCerebras([{ status: 429, headers: { 'retry-after': '3600' } }]);
    const provider = cerebrasProvider({ apiKey: 'test', model: 'gpt-oss-120b', fetch: api.fetch });
    const started = Date.now();
    await expect(provider.complete(request)).rejects.toMatchObject({ name: 'RateLimitedError', retryAfterSeconds: 3600 });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(api.calls()).toBe(1);
  });

  it('waits out a short rate limit and retries', async () => {
    const api = fakeCerebras([{ status: 429, headers: { 'retry-after': '0.05' } }, ok]);
    const provider = cerebrasProvider({ apiKey: 'test', model: 'gpt-oss-120b', fetch: api.fetch });
    await expect(provider.complete(request)).resolves.toMatchObject({ content: 'Hello.' });
    expect(api.calls()).toBe(2);
  });

  it('lets a caller choose to wait longer, and reports each wait', async () => {
    const api = fakeCerebras([{ status: 429, headers: { 'retry-after': '0.1' } }, ok]);
    const waits: number[] = [];
    const provider = cerebrasProvider({ apiKey: 'test', model: 'gpt-oss-120b', fetch: api.fetch, maxRateLimitWaitMs: 0.05 * 1000 * 10, onRateLimitWait: (ms) => waits.push(ms) });
    await expect(provider.complete(request)).resolves.toMatchObject({ content: 'Hello.' });
    expect(waits).toEqual([100]);
  });
});
