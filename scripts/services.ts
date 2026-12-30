/** The services and their local ports. */
export const SERVICES = {
  identity: 4101,
  audit: 4102,
  case: 4103,
  vault: 4104,
  consent: 4105,
  'llm-gateway': 4106,
  interview: 4107,
  documents: 4108,
  'tax-engine': 4109,
  forms: 4110,
  summary: 4111,
  messaging: 4112,
} as const;

export type ServiceName = keyof typeof SERVICES;
export const SERVICE_NAMES = Object.keys(SERVICES) as ServiceName[];

/** Stands in for the Clerk Frontend API URL and the front end's origin during local development. */
export const DEV_ISSUER = 'https://dev-clerk.cpagent.local';
export const DEV_ORIGIN = 'http://localhost:3000';
/** The client portal and the CPA dashboard: the sites a sign-in token may come from. */
export const DEV_ORIGINS = [DEV_ORIGIN, 'http://localhost:3002'];
export const DEV_DIR = new URL('../.dev/', import.meta.url);
