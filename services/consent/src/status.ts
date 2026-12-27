import type { consent } from '@cpagent/contracts';
import { iso } from '@cpagent/service-kit';
import type { ConsentRow, TextRow } from './store.ts';

/**
 * A case has a valid consent when its latest consent is unrevoked, unexpired, signed against the
 * text that is active now, and that text is counsel-approved (unless unapproved text is allowed,
 * which only development settings do). A new text version, for example after the vendor list
 * changes, means the client must consent again.
 */
export function consentStatus(
  latest: ConsentRow | undefined,
  active: TextRow | null,
  opts: { allowUnapprovedText: boolean; now?: Date },
): consent.ConsentStatus {
  const none = { valid: false, consentId: null, expiresAt: null } as const;
  if (!latest) return { ...none, reason: 'none' };
  const base = { consentId: latest.id, expiresAt: iso(latest.expires_at) };
  if (latest.revoked_at) return { ...base, valid: false, reason: 'revoked' };
  if (latest.expires_at.getTime() <= (opts.now ?? new Date()).getTime()) return { ...base, valid: false, reason: 'expired' };
  if (!active || active.id !== latest.consent_text_id) return { ...base, valid: false, reason: 'outdated_text' };
  if (!active.approved_by_counsel && !opts.allowUnapprovedText) return { ...base, valid: false, reason: 'text_not_approved' };
  return { ...base, valid: true, reason: 'valid' };
}

/** The plain-text copy the taxpayer can save or print when they sign. */
export function consentCopy(c: ConsentRow, text: TextRow): string {
  return [
    text.title,
    '',
    text.body,
    '',
    '---',
    `Tax return preparer: ${c.preparer_name}`,
    `Taxpayer: ${c.taxpayer_name}`,
    `Signed electronically by typing the name: ${c.signature_name}`,
    `Date signed: ${iso(c.signed_at)}`,
    `This consent expires: ${iso(c.expires_at)}`,
    `Consent text version: ${text.version} (SHA-256 ${text.body_sha256})`,
    `Consent id: ${c.id}`,
  ].join('\n');
}
