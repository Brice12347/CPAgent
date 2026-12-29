import { identity } from '@cpagent/contracts';
import { errorCode } from '@cpagent/web-kit/services.ts';
import type { ServiceResult } from '@cpagent/web-kit/services.ts';

export type Person = 'cpa' | 'signed_out' | 'client' | 'no_account' | 'refused' | 'unavailable';

/**
 * Who someone with a session is, from the identity service's answer. A 401 is not "signed out"
 * here: it also comes when this site's address is not allowed or a second sign-in step is missing.
 * Sending them to sign-in would bring them straight back, without end.
 */
export function personFrom(res: ServiceResult): Exclude<Person, 'signed_out'> {
  if (res.status === 401) return 'refused';
  if (res.status === 404 || (res.status === 403 && errorCode(res.body) === 'not_registered')) return 'no_account';
  const me = res.status === 200 ? identity.Me.safeParse(res.body).data : undefined;
  if (!me) return 'unavailable';
  return me.role === 'cpa' ? 'cpa' : 'client';
}
