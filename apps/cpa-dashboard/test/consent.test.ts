import { expect, it } from 'vitest';
import { standsFor } from '../lib/consent.ts';
import type { Consent, ConsentText } from '../lib/types.ts';

const NOW = new Date('2027-02-10T12:00:00Z');
const signed = (id: string, consentTextId: string, signedAt: string, over: Partial<Consent> = {}): Consent => ({ id, caseId: 'c', consentTextId, consentTextVersion: consentTextId, preparerName: 'P', taxpayerName: 'T', signedAt, expiresAt: '2028-01-01T00:00:00Z', revokedAt: null, ...over });
const active = { ok: true, data: { id: 'new' } as ConsentText } as const;
const old = signed('1', 'old', '2027-01-01T00:00:00Z');
const latest = signed('2', 'new', '2027-02-01T00:00:00Z');

it('asks for a new signature only when the newest consent is on older wording', () => {
  expect(standsFor(old, [old], active, NOW)).toBe('sign_again');
  expect(standsFor(old, [latest, old], active, NOW)).toBe('replaced');
  expect(standsFor(latest, [old, latest], active, NOW)).toBe('valid');
});

it('says when the newest one was withdrawn or ran out, and does not guess without the wording', () => {
  expect(standsFor({ ...latest, revokedAt: '2027-02-02T00:00:00Z' }, [latest], active, NOW)).toBe('withdrawn');
  expect(standsFor({ ...latest, expiresAt: '2027-02-02T00:00:00Z' }, [latest], active, NOW)).toBe('over');
  expect(standsFor(old, [old], { ok: false, error: 'timeout' }, NOW)).toBe('valid');
});
