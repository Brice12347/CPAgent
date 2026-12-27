import { fileURLToPath } from 'node:url';
import { baseConfigSchema, runService } from '@cpagent/service-kit';
import { buildApp } from './app.ts';
import { createStore } from './store.ts';

await runService({
  name: 'audit',
  configSchema: baseConfigSchema,
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  build: (ctx) =>
    buildApp({
      store: createStore(ctx.pool),
      verifyUserToken: ctx.verifyUserToken,
      verifyServiceToken: ctx.verifyServiceToken,
      resolvePrincipal: ctx.remoteResolvePrincipal,
      logLevel: ctx.config.LOG_LEVEL,
    }),
});
