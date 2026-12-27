import { describe, expect, it } from 'vitest';
import { containsIdentifier, findIdentifiers, isSensitiveKey } from '../src/sensitive.ts';

describe('containsIdentifier', () => {
  it.each(['123-45-6789', 'my ssn is 123 45 6789', '123456789', 'acct 000123456789'])('flags %s', (text) => {
    expect(containsIdentifier(text)).toBe(true);
  });

  it.each(['[SSN:taxpayer]', 'wages were 52,000', 'EIN 12-3456789', 'zip 94107', '2026-04-15'])('allows %s', (text) => {
    expect(containsIdentifier(text)).toBe(false);
  });
});

describe('isSensitiveKey', () => {
  it.each(['taxpayer.ssn', 'ssn', 'refund.routing', 'dependents[0].date_of_birth', 'bank.account_number'])('flags %s', (k) => {
    expect(isSensitiveKey(k)).toBe(true);
  });

  it.each(['income.w2[0].wages', 'filing.status', 'business.description'])('allows %s', (k) => {
    expect(isSensitiveKey(k)).toBe(false);
  });
});

describe('findIdentifiers', () => {
  it('finds identifiers nested in objects and arrays', () => {
    expect(findIdentifiers({ a: [{ note: 'ssn 123-45-6789' }], ssn: '999' })).toEqual(['$.a[0].note', '$.ssn']);
  });

  it('allows a sensitive key whose value is a placeholder', () => {
    expect(findIdentifiers({ ssn: '[SSN:spouse]', wages: 52000 })).toEqual([]);
  });
});
