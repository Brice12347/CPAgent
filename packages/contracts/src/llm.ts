import { z } from 'zod';
import { Uuid } from './common.ts';

/** The longest reasoning kept from a model reply and passed back to the model. */
export const MAX_REASONING = 50_000;

/** OpenAI-style chat messages, as Cerebras accepts them. */
export const ToolCall = z.object({
  id: z.string().min(1).max(200),
  type: z.literal('function'),
  function: z.object({ name: z.string().min(1).max(64), arguments: z.string().max(20_000) }),
});
export type ToolCall = z.infer<typeof ToolCall>;

export const LlmMessage = z.discriminatedUnion('role', [
  z.object({ role: z.literal('system'), content: z.string().max(100_000) }),
  z.object({ role: z.literal('user'), content: z.string().max(20_000) }),
  z.object({
    role: z.literal('assistant'),
    content: z.string().max(20_000).nullable(),
    tool_calls: z.array(ToolCall).max(20).optional(),
    /** The model's own reasoning from a tool-call step, passed back within the same client turn. */
    reasoning: z.string().max(MAX_REASONING).optional(),
  }),
  z.object({ role: z.literal('tool'), tool_call_id: z.string().min(1).max(200), content: z.string().max(20_000) }),
]);
export type LlmMessage = z.infer<typeof LlmMessage>;

export const ToolDefinition = z.object({
  type: z.literal('function'),
  function: z.object({
    name: z.string().regex(/^[a-z_]{1,64}$/),
    description: z.string().max(2000),
    parameters: z.record(z.string(), z.unknown()),
    strict: z.boolean().optional(),
  }),
});
export type ToolDefinition = z.infer<typeof ToolDefinition>;

export const ChatRequest = z.object({
  caseId: Uuid,
  tenantId: Uuid,
  /** Why the model is being called, for the audit log, for example interview.turn. */
  purpose: z.string().regex(/^[a-z][a-z_.]{1,60}$/),
  messages: z.array(LlmMessage).min(1).max(400),
  tools: z.array(ToolDefinition).max(20).default([]),
});
export type ChatRequest = z.input<typeof ChatRequest>;

export const ChatResponse = z.object({
  message: z.object({
    content: z.string().nullable(),
    tool_calls: z.array(ToolCall).default([]),
    reasoning: z.string().nullable().default(null),
  }),
  model: z.string(),
  usage: z.object({ promptTokens: z.number(), completionTokens: z.number() }),
  /** How many identifier-like strings the gateway removed before sending. */
  redactions: z.number(),
});
export type ChatResponse = z.infer<typeof ChatResponse>;
