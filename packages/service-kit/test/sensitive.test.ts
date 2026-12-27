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

describe('redactIdentifiers', () => {
  it('replaces identifiers and keeps placeholders and ordinary numbers', async () => {
    const { redactIdentifiers } = await import('../src/sensitive.ts');
    const r = redactIdentifiers('SSN 123-45-6789, acct 000123456789, [SSN:spouse], wages 52000, EIN 12-3456789');
    expect(r.count).toBe(2);
    expect(r.text).toBe('SSN [REDACTED_IDENTIFIER], acct [REDACTED_IDENTIFIER], [SSN:spouse], wages 52000, EIN 12-3456789');
  });
});

describe('free-text identifiers', () => {
  it('catches dates, dotted SSNs, grouped account numbers and placeholders that hide digits', async () => {
    const { containsIdentifier, redactIdentifiers } = await import('../src/sensitive.ts');
    for (const t of ['born 03/14/1985', 'dob 1985-03-14', 'March 14th, 1985', '14 March 1985', 'acct 1234 5678 9012', '[SSN:a123456789]']) {
      expect(containsIdentifier(t, { freeText: true }), t).toBe(true);
    }
    expect(containsIdentifier('ssn 123.45.6789')).toBe(true);
    expect(containsIdentifier('[BANK_ACCOUNT:x000123456789]')).toBe(true);
    expect(redactIdentifiers('[SSN:a123456789]').text).not.toContain('123456789');
    // Ordinary answers still pass.
    for (const t of ['wages 52,000.00', 'EIN 12-3456789', 'ZIP 62701-1234', 'tax year 2026', 'paid on April 15', 'see [SSN:taxpayer]']) {
      expect(containsIdentifier(t, { freeText: true }), t).toBe(false);
    }
    // Ids and timestamps in facts and audit metadata are not affected.
    expect(containsIdentifier('2027-12-26T00:00:00.000Z 3f2b9c1e-8a4d-4e6f-9b2a-7c5d1e0f4a8b')).toBe(false);
  });
});
