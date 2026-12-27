import { z } from 'zod';

const booleanString = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true');

const jsonRecord = z
  .string()
  .transform((s, ctx) => {
    try {
      return JSON.parse(s) as unknown;
    } catch {
      ctx.addIssue({ code: 'custom', message: 'must be JSON' });
      return z.NEVER;
    }
  })
  .pipe(z.record(z.string(), z.string()));

/** Settings every service reads from its environment. */
export const baseConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  DATABASE_URL: z.string().min(1),
  RUN_MIGRATIONS_ON_START: booleanString.default(true),

  /** User sign-in tokens from Microsoft Entra External ID. */
  AUTH_ISSUER: z.string().min(1),
  AUTH_AUDIENCE: z.string().min(1),
  AUTH_JWKS_URI: z.url().optional(),
  /** Development only: a public JWKS (JSON) for locally signed test tokens. */
  AUTH_DEV_JWKS: z.string().optional(),
  AUTH_REQUIRE_MFA_CLAIM: booleanString.default(false),

  /** This service's Ed25519 private key, PKCS#8 PEM, base64 encoded. */
  SERVICE_PRIVATE_KEY_B64: z.string().min(1),
  /** Public keys of the services allowed to call this one: {"case":"<base64 SPKI PEM>"}. */
  SERVICE_PUBLIC_KEYS_JSON: jsonRecord.default({}),
  /** Base URLs of the services this one calls: {"audit":"http://localhost:4102"}. */
  SERVICE_URLS_JSON: jsonRecord.default({}),
});
export type BaseConfig = z.infer<typeof baseConfigSchema>;

export function loadConfig<S extends z.ZodType<BaseConfig>>(schema: S, env: NodeJS.ProcessEnv = process.env): z.infer<S> {
  const result = schema.safeParse(env);
  if (!result.success) {
    // Report which settings are wrong, never their values.
    const problems = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${problems}`);
  }
  const config = result.data;
  if (config.NODE_ENV === 'production') {
    if (config.AUTH_DEV_JWKS) throw new Error('AUTH_DEV_JWKS must not be set in production');
    if (!config.AUTH_JWKS_URI) throw new Error('AUTH_JWKS_URI is required in production');
  } else if (!config.AUTH_JWKS_URI && !config.AUTH_DEV_JWKS) {
    throw new Error('Set AUTH_JWKS_URI or AUTH_DEV_JWKS');
  }
  return config;
}

export const decodeB64 = (value: string) => Buffer.from(value, 'base64').toString('utf8');
