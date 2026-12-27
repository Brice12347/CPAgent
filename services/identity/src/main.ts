import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { baseConfigSchema, remoteAudit, runService } from '@cpagent/service-kit';
import { buildApp } from './app.ts';
import { createStore } from './store.ts';

const configSchema = baseConfigSchema.extend({
  BOOTSTRAP_CODE: z.string().min(24).optional(),
  INVITATION_TTL_DAYS: z.coerce.number().int().min(1).max(60).default(14),
});

await runService({
  name: 'identity',
  configSchema,
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  build: (ctx) =>
    buildApp({
      store: createStore(ctx.pool),
      audit: remoteAudit(ctx.serviceClient),
      verifyUserToken: ctx.verifyUserToken,
      verifyServiceToken: ctx.verifyServiceToken,
      bootstrapCode: ctx.config.BOOTSTRAP_CODE,
      invitationTtlDays: ctx.config.INVITATION_TTL_DAYS,
      logLevel: ctx.config.LOG_LEVEL,
    }),
});
