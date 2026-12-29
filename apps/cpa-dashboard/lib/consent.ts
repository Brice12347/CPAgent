import type { Consent, ConsentText, Part } from './types.ts';

/**
 * What a signed consent stands for now. Only the newest one counts, as in the consent service, so
 * only that one can say that the client has to sign again.
 */
export function standsFor(c: Consent, all: readonly Consent[], active: Part<ConsentText | null>, now: Date): 'withdrawn' | 'over' | 'replaced' | 'sign_again' | 'valid' {
  if (c.revokedAt) return 'withdrawn';
  if (new Date(c.expiresAt) <= now) return 'over';
  if (all.some((o) => o.signedAt > c.signedAt)) return 'replaced';
  return active.ok && active.data !== null && active.data.id !== c.consentTextId ? 'sign_again' : 'valid';
}
