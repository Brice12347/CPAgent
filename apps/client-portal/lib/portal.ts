import { cases, consent, identity, interview } from '@cpagent/contracts';
import { callService, errorCode } from './services.ts';
import type { PortalView } from './types.ts';

/**
 * Decides which step the signed-in client sees, in order: join with an invitation code, sign the
 * Section 7216 consent, then the interview (with its private details and finished state).
 */
export async function loadPortal(): Promise<PortalView> {
  const meRes = await callService('identity', 'GET', '/me');
  // A Clerk user with no CPAgent account yet: the identity service answers 403 not_registered.
  if (meRes.status === 404 || (meRes.status === 403 && errorCode(meRes.body) === 'not_registered')) return { step: 'join' };
  if (meRes.status !== 200) return { step: 'unavailable' };
  const me = identity.Me.safeParse(meRes.body).data;
  if (!me) return { step: 'unavailable' };
  if (me.role !== 'client') return { step: 'not_client' };

  const casesRes = await callService('case', 'GET', '/cases');
  if (casesRes.status !== 200) return { step: 'unavailable' };
  const list = cases.Case.array().safeParse(casesRes.body).data;
  if (!list) return { step: 'unavailable' };
  const current = pickCase(list);
  if (!current) return { step: 'no_case', name: me.displayName };
  const base = { name: me.displayName, caseId: current.id, taxYear: current.taxYear, returns: [current, ...list.filter((c) => c !== current)].map((c) => ({ caseId: c.id, taxYear: c.taxYear })) };

  // A case past the interview needs no consent check: show where it stands.
  if (current.status === 'open' || current.status === 'interviewing') {
    const [signedRes, textRes] = await Promise.all([
      callService('consent', 'GET', `/cases/${current.id}/consents`),
      callService('consent', 'GET', '/consent-texts/active'),
    ]);
    if (signedRes.status !== 200 || (textRes.status !== 200 && textRes.status !== 404)) return { step: 'unavailable' };
    const text = textRes.status === 200 ? (consent.ConsentText.safeParse(textRes.body).data ?? null) : null;
    const signed = consent.Consent.array().safeParse(signedRes.body).data;
    if (!signed) return { step: 'unavailable' };
    const latest = signed[0];
    if (!isValidConsent(latest, text)) return { step: 'consent', ...base, text };
  }

  const stateRes = await callService('interview', 'GET', `/cases/${current.id}/interview`);
  if (stateRes.status !== 200) return { step: 'unavailable' };
  const state = interview.InterviewState.safeParse(stateRes.body).data;
  if (!state) return { step: 'unavailable' };
  return { step: 'interview', ...base, interview: state, saved: [] };
}

/**
 * The case for the year being filed now (last calendar year), or else the newest one. The newest
 * is by tax year, then by creation date.
 */
function pickCase(list: cases.Case[]): cases.Case | undefined {
  const filingYear = new Date().getFullYear() - 1;
  const sorted = [...list].sort((a, b) => b.taxYear - a.taxYear || b.createdAt.localeCompare(a.createdAt));
  return sorted.find((c) => c.taxYear === filingYear) ?? sorted[0];
}

/**
 * Mirrors the consent service's own check: the newest consent, not revoked, not expired, signed on
 * the active text. The service also refuses text that counsel has not approved; the interview
 * service reports that as consent_required when the interview starts.
 */
function isValidConsent(latest: consent.Consent | undefined, text: consent.ConsentText | null): boolean {
  if (!latest || !text) return false;
  if (latest.revokedAt) return false;
  if (new Date(latest.expiresAt).getTime() <= Date.now()) return false;
  return latest.consentTextId === text.id;
}
