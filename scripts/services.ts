/** The Phase 1 services and their local ports. */
export const SERVICES = {
  identity: 4101,
  audit: 4102,
  case: 4103,
  vault: 4104,
  consent: 4105,
} as const;

export type ServiceName = keyof typeof SERVICES;
export const SERVICE_NAMES = Object.keys(SERVICES) as ServiceName[];

export const DEV_ISSUER = 'https://dev.cpagent.local/v2.0';
export const DEV_AUDIENCE = 'api://cpagent-dev';
export const DEV_DIR = new URL('../.dev/', import.meta.url);
