import { expect, it } from 'vitest';
import { personFrom } from '../lib/person.ts';

const me = (role: string) => ({ status: 200, body: { userId: '00000000-0000-4000-8000-000000000001', tenantId: '00000000-0000-4000-8000-000000000002', role, email: 'a@example.com', displayName: 'A' } });

it('sends no one to sign-in who has a session, however it was refused', () => {
  for (const error of ['unauthenticated', 'mfa_required']) expect(personFrom({ status: 401, body: { error } })).toBe('refused');
});

it('tells the CPA, a client, an unknown account and a failure apart', () => {
  expect(personFrom(me('cpa'))).toBe('cpa');
  expect(personFrom(me('client'))).toBe('client');
  expect(personFrom({ status: 403, body: { error: 'not_registered' } })).toBe('no_account');
  expect(personFrom({ status: 502, body: { error: 'service_unavailable' } })).toBe('unavailable');
  expect(personFrom({ status: 200, body: {} })).toBe('unavailable');
});
