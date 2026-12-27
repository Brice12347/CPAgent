import type { cases } from '@cpagent/contracts';
import type { Principal } from './auth.ts';
import { HttpError } from './errors.ts';

/**
 * Who may act on a case. A CPA may act on any case in their tenant. A client may act only on their
 * own case. Services are trusted callers. Unauthorized users get 404 so they cannot tell whether
 * a case exists.
 */
export function assertCaseAccess(principal: Principal, access: cases.CaseAccess): void {
  if (principal.kind === 'service') return;
  if (principal.tenantId !== access.tenantId) throw new HttpError(404, 'case_not_found');
  if (principal.role === 'client' && principal.userId !== access.clientUserId) {
    throw new HttpError(404, 'case_not_found');
  }
}
