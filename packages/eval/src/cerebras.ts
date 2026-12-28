import { readFileSync } from 'node:fs';
import Cerebras from '@cerebras/cerebras_cloud_sdk';
import { withCerebrasRetry } from '@cpagent/llm-gateway/provider';

/** The development key: CEREBRAS_API_KEY in the environment, or the gitignored .dev/cerebras.env. */
export function cerebrasKey(): string {
  if (process.env['CEREBRAS_API_KEY']) return process.env['CEREBRAS_API_KEY'];
  try {
    const text = readFileSync(new URL('../../../.dev/cerebras.env', import.meta.url), 'utf8');
    const key = /^CEREBRAS_API_KEY=(\S+)$/m.exec(text)?.[1];
    if (key) return key;
  } catch {
    // fall through
  }
  throw new Error('No Cerebras key: set CEREBRAS_API_KEY or fill in .dev/cerebras.env');
}

/** SDK retries are off: retries go through withCerebrasRetry, which waits visibly. */
export const cerebrasClient = (apiKey: string) => new Cerebras({ apiKey, timeout: 90_000, maxRetries: 0 });

/**
 * The evaluation sits out even the hourly rate limit, since a run is unattended, but says so
 * instead of appearing to hang.
 */
export const EVAL_RETRY = {
  maxRetries: 6,
  maxRateLimitWaitMs: 65 * 60_000,
  onRateLimitWait: (ms: number) => console.error(`[rate limit ${new Date().toISOString()}] Cerebras asked to wait ${Math.round(ms / 1000)}s; waiting.`),
};

export type CerebrasClient = ReturnType<typeof cerebrasClient>;

/** One plain completion; returns the text. */
export async function complete(
  client: CerebrasClient,
  model: string,
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  extra: Record<string, unknown> = {},
): Promise<{ text: string; promptTokens: number; completionTokens: number }> {
  const res = await withCerebrasRetry(() => client.chat.completions.create({ model, messages, stream: false, ...extra } as never), EVAL_RETRY);
  const r = res as unknown as { choices?: Array<{ message?: { content?: string | null } }>; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  return {
    text: r.choices?.[0]?.message?.content?.trim() ?? '',
    promptTokens: r.usage?.prompt_tokens ?? 0,
    completionTokens: r.usage?.completion_tokens ?? 0,
  };
}
