import { baseConfigSchema, remoteAudit, runService } from '@cpagent/service-kit';
import { buildApp } from './app.ts';
import { remotePorts } from './ports.ts';

await runService({
  name: 'tax-engine',
  configSchema: baseConfigSchema,
  build: (ctx) =>
    buildApp({
      audit: remoteAudit(ctx.serviceClient),
      ports: remotePorts(ctx.serviceClient),
      verifyUserToken: ctx.verifyUserToken,
      verifyServiceToken: ctx.verifyServiceToken,
      resolvePrincipal: ctx.remoteResolvePrincipal,
      logLevel: ctx.config.LOG_LEVEL,
    }),
});
