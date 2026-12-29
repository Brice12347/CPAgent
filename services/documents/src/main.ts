import { fileURLToPath } from 'node:url';
import { remoteAudit, runService } from '@cpagent/service-kit';
import { configSchema, createAdapters } from './adapters.ts';
import { buildApp } from './app.ts';
import { remotePorts } from './ports.ts';
import { createStore } from './store.ts';
import { createWorker } from './worker.ts';

/** How often to look for documents left behind by a restart. New uploads are picked up at once. */
const SWEEP_MS = 15_000;

await runService({
  name: 'documents',
  configSchema,
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  build: (ctx) => {
    const adapters = createAdapters(ctx.config, () => app.log.warn({ code: 'result_not_deleted' }, 'a result stays at the document reader for up to 24 hours'));
    const store = createStore(ctx.pool);
    const audit = remoteAudit(ctx.serviceClient);
    const ports = remotePorts(ctx.serviceClient);
    const worker = createWorker({ ...adapters, store, audit, ports, onError: (code) => app.log.warn({ code }, 'document not read') });
    const app = buildApp({
      store,
      audit,
      ports,
      storage: adapters.storage,
      onWaiting: () => void worker.drain(),
      verifyUserToken: ctx.verifyUserToken,
      verifyServiceToken: ctx.verifyServiceToken,
      resolvePrincipal: ctx.remoteResolvePrincipal,
      logLevel: ctx.config.LOG_LEVEL,
    });
    const timer = setInterval(() => void worker.drain(), SWEEP_MS);
    app.addHook('onClose', async () => {
      clearInterval(timer);
      await worker.stop();
    });
    return app;
  },
});
