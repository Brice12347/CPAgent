import { fileURLToPath } from 'node:url';
import { baseConfigSchema, remoteAudit, runService } from '@cpagent/service-kit';
import { buildApp } from './app.ts';
import { remotePorts } from './ports.ts';
import { createStore } from './store.ts';

await runService({
  name: 'messaging',
  configSchema: baseConfigSchema,
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  build: (ctx) =>
    buildApp({
      store: createStore(ctx.pool),
      audit: remoteAudit(ctx.serviceClient),
      ports: remotePorts(ctx.serviceClient),
      verifyUserToken: ctx.verifyUserToken,
      verifyServiceToken: ctx.verifyServiceToken,
      resolvePrincipal: ctx.remoteResolvePrincipal,
      logLevel: ctx.config.LOG_LEVEL,
    }),
});
