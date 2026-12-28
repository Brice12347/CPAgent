import Cerebras from '@cerebras/cerebras_cloud_sdk';
import type { llm } from '@cpagent/contracts';

export type Completion = {
  content: string | null;
  reasoning: string | null;
  toolCalls: llm.ToolCall[];
  model: string;
  usage: { promptTokens: number; completionTokens: number };
};

/** The model behind the gateway. Tests and keyless development use a fake. */
export type LlmProvider = {
  complete(req: { messages: llm.LlmMessage[]; tools: llm.ToolDefinition[] }): Promise<Completion>;
};

export type ReasoningEffort = 'low' | 'medium' | 'high';

/** Cerebras asked us to wait longer than we are willing to. */
export class RateLimitedError extends Error {
  override name = 'RateLimitedError';
  retryAfterSeconds: number;
  constructor(retryAfterSeconds: number) {
    super(`Cerebras rate limit: retry after ${retryAfterSeconds} seconds`);
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

type RetryOptions = {
  /** Retries after a rate limit, server error or dropped connection. */
  maxRetries?: number;
  /**
   * The longest rate-limit wait to sit out. Longer waits fail at once with RateLimitedError, so a
   * client's turn never hangs for the hour an exhausted hourly limit asks for.
   */
  maxRateLimitWaitMs?: number;
  onRateLimitWait?: (ms: number) => void;
};

function retryAfterMs(headers: unknown): number | undefined {
  const get = (name: string): string | null | undefined => {
    if (!headers) return undefined;
    if (typeof (headers as Headers).get === 'function') return (headers as Headers).get(name);
    return (headers as Record<string, string | undefined>)[name];
  };
  const ms = Number(get('retry-after-ms'));
  if (Number.isFinite(ms) && ms > 0) return ms;
  const raw = get('retry-after');
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(raw);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

/**
 * Retries a Cerebras call on rate limits, server errors and dropped connections, with waits we
 * control. The SDK's own retries are turned off: it sleeps for whatever retry-after says, which
 * after the hourly limit is close to an hour.
 */
export async function withCerebrasRetry<T>(call: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const maxRetries = opts.maxRetries ?? 2;
  const maxWait = opts.maxRateLimitWaitMs ?? 60_000;
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (err) {
      if (!(err instanceof Cerebras.APIError)) throw err;
      const status = err.status;
      const retryable = status === undefined || status === 429 || status >= 500;
      if (!retryable) throw err;
      const wait = retryAfterMs(err.headers) ?? Math.min(8_000, 500 * 2 ** attempt);
      if (status === 429 && (wait > maxWait || attempt >= maxRetries)) throw new RateLimitedError(Math.ceil(wait / 1000));
      if (attempt >= maxRetries || wait > maxWait) throw err;
      if (status === 429) opts.onRateLimitWait?.(wait);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

export function cerebrasProvider(opts: RetryOptions & {
  apiKey: string;
  model: string;
  timeoutMs?: number;
  /** For tests: a stand-in for the Cerebras API. */
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  /** Lower is steadier. Left to the model's default when unset. */
  temperature?: number;
  /** How much the model reasons before replying (gpt-oss). Left to the model's default when unset. */
  reasoningEffort?: ReasoningEffort;
}): LlmProvider {
  const client = new Cerebras({ apiKey: opts.apiKey, timeout: opts.timeoutMs ?? 60_000, maxRetries: 0, ...(opts.fetch ? { fetch: opts.fetch as never, warmTCPConnection: false } : {}) });
  return {
    async complete({ messages, tools }) {
      const res = await withCerebrasRetry(() => client.chat.completions.create({
        model: opts.model,
        // The contract types match Cerebras's OpenAI-style message shapes.
        messages: messages as Parameters<typeof client.chat.completions.create>[0]['messages'],
        ...(tools.length > 0 ? { tools: tools as never, tool_choice: 'auto' as const, parallel_tool_calls: true } : {}),
        stream: false,
        ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
        ...(opts.reasoningEffort ? { reasoning_effort: opts.reasoningEffort } : {}),
      }), opts);
      if (!('choices' in res) || !Array.isArray(res.choices)) throw new Error('Unexpected response from Cerebras');
      const choice = res.choices[0];
      const message = choice && 'message' in choice ? choice.message : undefined;
      return {
        content: message?.content ?? null,
        reasoning: typeof message?.reasoning === 'string' ? message.reasoning : null,
        // Drop malformed tool calls rather than pass them on.
        toolCalls: (message?.tool_calls ?? []).flatMap((t) =>
          t.id && t.function?.name
            ? [{ id: t.id, type: 'function' as const, function: { name: t.function.name, arguments: t.function.arguments ?? '{}' } }]
            : [],
        ),
        model: opts.model,
        usage: {
          promptTokens: res.usage?.prompt_tokens ?? 0,
          completionTokens: res.usage?.completion_tokens ?? 0,
        },
      };
    },
  };
}

/**
 * Development without an API key: replies with a fixed message so the rest of the system can be
 * exercised. Never used in production.
 */
export function fakeProvider(): LlmProvider {
  return {
    async complete() {
      return {
        content: 'This is the development stand-in for the AI model. Add a Cerebras API key to talk to the real interviewer.',
        reasoning: null,
        toolCalls: [],
        model: 'fake',
        usage: { promptTokens: 0, completionTokens: 0 },
      };
    },
  };
}
