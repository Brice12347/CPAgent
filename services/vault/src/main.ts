import { fileURLToPath } from 'node:url';
import { DefaultAzureCredential } from '@azure/identity';
import { z } from 'zod';
import { baseConfigSchema, remoteAudit, runService } from '@cpagent/service-kit';
import { buildApp } from './app.ts';
import { azureKeyWrapper, localKeyWrapper, type KeyWrapper } from './crypto.ts';
import { remotePorts } from './ports.ts';
import { createStore } from './store.ts';

const configSchema = baseConfigSchema.extend({
  VAULT_KEY_PROVIDER: z.enum(['azure', 'local']).default('azure'),
  /** Azure Key Vault key URL, for example https://<vault>.vault.azure.net/keys/vault-master */
  VAULT_KEY_ID: z.url().optional(),
  /** Development only: 32-byte master key, base64. */
  VAULT_LOCAL_MASTER_KEY_B64: z.string().optional(),
});

await runService({
  name: 'vault',
  configSchema,
  migrationsDir: fileURLToPath(new URL('../migrations', import.meta.url)),
  build: (ctx) => {
    const c = ctx.config;
    let keys: KeyWrapper;
    if (c.VAULT_KEY_PROVIDER === 'azure') {
      if (!c.VAULT_KEY_ID) throw new Error('VAULT_KEY_ID is required with the azure key provider');
      keys = azureKeyWrapper(c.VAULT_KEY_ID, new DefaultAzureCredential());
    } else {
      if (c.NODE_ENV === 'production') throw new Error('The local key provider is not allowed in production');
      if (!c.VAULT_LOCAL_MASTER_KEY_B64) throw new Error('VAULT_LOCAL_MASTER_KEY_B64 is required with the local key provider');
      keys = localKeyWrapper(Buffer.from(c.VAULT_LOCAL_MASTER_KEY_B64, 'base64'));
    }
    return buildApp({
      store: createStore(ctx.pool),
      audit: remoteAudit(ctx.serviceClient),
      ports: remotePorts(ctx.serviceClient),
      keys,
      verifyUserToken: ctx.verifyUserToken,
      verifyServiceToken: ctx.verifyServiceToken,
      resolvePrincipal: ctx.remoteResolvePrincipal,
      logLevel: c.LOG_LEVEL,
    });
  },
});
