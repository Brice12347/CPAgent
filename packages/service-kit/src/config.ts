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
  /** Required unless the service has no database (runService database: false). */
  DATABASE_URL: z.string().min(1).optional(),
  RUN_MIGRATIONS_ON_START: booleanString.default(true),

  /** User sign-in tokens from Clerk. The issuer is the Clerk Frontend API URL. */
  AUTH_ISSUER: z.string().min(1),
  /** Clerk session tokens carry no audience by default. Set this only if a JWT template adds one. */
  AUTH_AUDIENCE: z.string().min(1).optional(),
  /** Origins allowed to have requested the token (the azp claim), comma separated. */
  AUTH_AUTHORIZED_PARTIES: z
    .string()
    .optional()
    .transform((s) => (s ? s.split(',').map((p) => p.trim()).filter(Boolean) : [])),
  /** Clerk's JWT public key (PEM, base64 encoded), for verification without a network call. */
  AUTH_JWT_PUBLIC_KEY_B64: z.string().min(1).optional(),
  /** Alternative to the public key: a JWKS URL. */
  AUTH_JWKS_URI: z.url().optional(),
  /** Development only: a public JWKS (JSON) for locally signed test tokens. */
  AUTH_DEV_JWKS: z.string().optional(),
  /**
   * A boolean session claim that must be true, for example "mfa" mapped to
   * {{user.two_factor_enabled}} in Clerk's session token settings. Unset turns the check off.
   */
  AUTH_MFA_CLAIM: z.string().regex(/^[a-z_]{1,40}$/).optional(),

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
    if (!config.AUTH_JWT_PUBLIC_KEY_B64 && !config.AUTH_JWKS_URI) {
      throw new Error('AUTH_JWT_PUBLIC_KEY_B64 or AUTH_JWKS_URI is required in production');
    }
    if (!config.AUTH_AUDIENCE && config.AUTH_AUTHORIZED_PARTIES.length === 0) {
      throw new Error('AUTH_AUTHORIZED_PARTIES (or AUTH_AUDIENCE) is required in production');
    }
  } else if (!config.AUTH_JWT_PUBLIC_KEY_B64 && !config.AUTH_JWKS_URI && !config.AUTH_DEV_JWKS) {
    throw new Error('Set AUTH_JWT_PUBLIC_KEY_B64, AUTH_JWKS_URI or AUTH_DEV_JWKS');
  }
  return config;
}

export const decodeB64 = (value: string) => Buffer.from(value, 'base64').toString('utf8');
