import type { FastifyInstance } from 'fastify';
import { llm } from '@cpagent/contracts';
import { HttpError, actorOf, createGuards, createServer, principalOf, redactIdentifiers, type AuditPort, type AuthDeps } from '@cpagent/service-kit';
import { RateLimitedError, type LlmProvider } from './provider.ts';

export type GatewayDeps = AuthDeps & {
  provider: LlmProvider;
  audit: AuditPort;
  logLevel?: string | false;
};

/** Removes identifier-like strings from every message before it leaves CPAgent. */
export function redactMessages(messages: llm.LlmMessage[]): { messages: llm.LlmMessage[]; count: number } {
  let count = 0;
  const clean = (s: string) => {
    const r = redactIdentifiers(s, { freeText: true });
    count += r.count;
    return r.text;
  };
  const out = messages.map((m): llm.LlmMessage => {
    switch (m.role) {
      case 'assistant':
        return {
          role: 'assistant',
          content: m.content === null ? null : clean(m.content),
          ...(m.reasoning !== undefined ? { reasoning: clean(m.reasoning) } : {}),
          ...(m.tool_calls ? { tool_calls: m.tool_calls.map((t) => ({ ...t, function: { ...t.function, arguments: clean(t.function.arguments) } })) } : {}),
        };
      case 'tool':
        return { ...m, content: clean(m.content) };
      default:
        return { ...m, content: clean(m.content) };
    }
  });
  return { messages: out, count };
}

/**
 * The only path from CPAgent to the AI model. It redacts identifiers, calls the model, and audits
 * each call without its content.
 */
export function buildApp(deps: GatewayDeps): FastifyInstance {
  const app = createServer({ logLevel: deps.logLevel ?? false });
  const guard = createGuards(deps);

  app.post('/internal/chat', { preHandler: guard.service(['interview']) }, async (req) => {
    const p = principalOf(req);
    const body = llm.ChatRequest.parse(req.body);
    const { messages, count } = redactMessages(body.messages);

    let completion;
    try {
      completion = await deps.provider.complete({ messages, tools: body.tools });
    } catch (err) {
      req.log.warn({ err: { name: (err as Error).name } }, 'model call failed');
      if (err instanceof RateLimitedError) throw new HttpError(503, 'model_rate_limited');
      throw new HttpError(502, 'model_unavailable');
    }
    // The model never saw identifiers, but scrub its output in case it invents one.
    const content = completion.content === null ? null : redactIdentifiers(completion.content, { freeText: true }).text;
    const reasoning = completion.reasoning === null ? null : redactIdentifiers(completion.reasoning, { freeText: true }).text;

    await deps.audit.record({
      tenantId: body.tenantId,
      actor: actorOf(p),
      action: 'llm.completion',
      subject: null,
      caseId: body.caseId,
      metadata: {
        purpose: body.purpose,
        model: completion.model,
        promptTokens: completion.usage.promptTokens,
        completionTokens: completion.usage.completionTokens,
        toolCalls: completion.toolCalls.length,
        redactions: count,
      },
    });

    return llm.ChatResponse.parse({
      message: { content, tool_calls: completion.toolCalls, reasoning },
      model: completion.model,
      usage: completion.usage,
      redactions: count,
    });
  });

  return app;
}
