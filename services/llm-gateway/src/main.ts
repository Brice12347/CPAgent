import { z } from 'zod';
import { baseConfigSchema, remoteAudit, runService } from '@cpagent/service-kit';
import { buildApp } from './app.ts';
import { cerebrasProvider, fakeProvider } from './provider.ts';

const configSchema = baseConfigSchema.extend({
  LLM_PROVIDER: z.enum(['cerebras', 'fake']).default('cerebras'),
  CEREBRAS_API_KEY: z.string().min(1).optional(),
  /** Production model: gpt-oss-120b (see docs/PLAN.md, Cerebras specifics). */
  CEREBRAS_MODEL: z.string().min(1).default('gpt-oss-120b'),
  CEREBRAS_TEMPERATURE: z.coerce.number().min(0).max(2).optional(),
  CEREBRAS_REASONING_EFFORT: z.enum(['low', 'medium', 'high']).optional(),
});

await runService({
  name: 'llm-gateway',
  configSchema,
  build: (ctx) => {
    const c = ctx.config;
    if (c.LLM_PROVIDER === 'fake' && c.NODE_ENV === 'production') throw new Error('The fake model is not allowed in production');
    if (c.LLM_PROVIDER === 'cerebras' && !c.CEREBRAS_API_KEY) throw new Error('CEREBRAS_API_KEY is required');
    return buildApp({
      provider:
        c.LLM_PROVIDER === 'cerebras'
          ? cerebrasProvider({
              apiKey: c.CEREBRAS_API_KEY!,
              model: c.CEREBRAS_MODEL,
              temperature: c.CEREBRAS_TEMPERATURE,
              reasoningEffort: c.CEREBRAS_REASONING_EFFORT,
            })
          : fakeProvider(),
      audit: remoteAudit(ctx.serviceClient),
      verifyUserToken: ctx.verifyUserToken,
      verifyServiceToken: ctx.verifyServiceToken,
      resolvePrincipal: ctx.remoteResolvePrincipal,
      logLevel: c.LOG_LEVEL,
    });
  },
});
