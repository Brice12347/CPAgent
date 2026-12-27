import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { baseConfigSchema, remoteAudit, runService } from '@cpagent/service-kit';
import { buildApp } from './app.ts';
import { remotePorts } from './ports.ts';
import { createStore } from './store.ts';

const configSchema = baseConfigSchema.extend({
  PREPARER_NAME: z.string().trim().min(1).max(200),
  CONSENT_ALLOW_UNAPPROVED_TEXT: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
});

await runService({
  name: 'consent',
  configSchema,
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  build: (ctx) => {
    if (ctx.config.NODE_ENV === 'production' && ctx.config.CONSENT_ALLOW_UNAPPROVED_TEXT) {
      throw new Error('CONSENT_ALLOW_UNAPPROVED_TEXT must be false in production');
    }
    return buildApp({
      store: createStore(ctx.pool),
      audit: remoteAudit(ctx.serviceClient),
      ports: remotePorts(ctx.serviceClient),
      preparerName: ctx.config.PREPARER_NAME,
      allowUnapprovedText: ctx.config.CONSENT_ALLOW_UNAPPROVED_TEXT,
      verifyUserToken: ctx.verifyUserToken,
      verifyServiceToken: ctx.verifyServiceToken,
      resolvePrincipal: ctx.remoteResolvePrincipal,
      logLevel: ctx.config.LOG_LEVEL,
    });
  },
});
