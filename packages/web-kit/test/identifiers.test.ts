import { describe, expect, it } from 'vitest';
import { ACCOUNT_TYPES, demoMask, demoProblem, identifierProblems, isRoutingNumber, kindOf } from '../src/identifiers.ts';
// The vault's own check: every reason it gives must have words, and the demo must agree with it.
import { validateIdentifier } from '../../../services/vault/src/validate.ts';

describe('kindOf', () => {
  it('takes an ITIN typed as an SSN for what it is, also with the hyphens and spaces of pasted text', () => {
    for (const v of ['912-70-1234', '912\u201170\u20111234', ' 912\u00a070\u00a01234\u200b', '912\u221270\u22121234']) expect(kindOf('ssn', v)).toBe('itin');
  });
  it('leaves everything else as it is', () => {
    expect(kindOf('ssn', '412-70-1234')).toBe('ssn');
    expect(kindOf('ssn', '91270')).toBe('ssn');
    expect(kindOf('bank_routing', '912701234')).toBe('bank_routing');
  });
});

it('has words for every reason the vault gives', () => {
  const tries = [['ssn', '1'], ['ssn', '666121234'], ['itin', '1'], ['itin', '900001234'], ['bank_routing', '1'], ['bank_routing', '123456789'], ['bank_account', '1'], ['bank_account_type', 'x'], ['date_of_birth', 'x'], ['date_of_birth', '2001-02-30'], ['date_of_birth', '1850-01-01']] as const;
  for (const [kind, value] of tries) {
    const res = validateIdentifier(kind, value);
    expect(res.ok ? 'accepted' : identifierProblems[res.reason], `${kind} ${value}`).toMatch(/\.$/);
  }
});

describe('the demo', () => {
  it('masks and refuses bank details as the vault does', () => {
    for (const v of ['021000021', '0210\u20110002\u20111', '123456789', '999999999', '12']) {
      const res = validateIdentifier('bank_routing', v);
      expect(demoMask('bank_routing', v)).toBe(res.ok ? res.masked : null);
    }
    expect(demoProblem('bank_routing', '123456789')).toBe('routing_checksum_failed');
    expect(identifierProblems[demoProblem('ssn', '12')!]).toBeTruthy();
    expect(demoProblem('bank_routing', '021000021')).toBeNull();
    expect(isRoutingNumber('021000021')).toBe(true);
  });
  it('offers the account types the vault takes', () => {
    for (const t of ACCOUNT_TYPES) expect(validateIdentifier('bank_account_type', t.value)).toMatchObject({ masked: t.label });
  });
});
