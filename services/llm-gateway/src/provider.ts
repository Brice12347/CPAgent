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

export function cerebrasProvider(opts: { apiKey: string; model: string; timeoutMs?: number; maxRetries?: number }): LlmProvider {
  const client = new Cerebras({ apiKey: opts.apiKey, timeout: opts.timeoutMs ?? 60_000, maxRetries: opts.maxRetries ?? 1 });
  return {
    async complete({ messages, tools }) {
      const res = await client.chat.completions.create({
        model: opts.model,
        // The contract types match Cerebras's OpenAI-style message shapes.
        messages: messages as Parameters<typeof client.chat.completions.create>[0]['messages'],
        ...(tools.length > 0 ? { tools: tools as never, tool_choice: 'auto' as const, parallel_tool_calls: true } : {}),
        stream: false,
      });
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
