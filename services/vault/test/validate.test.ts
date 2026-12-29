import { describe, expect, it } from 'vitest';
import { validateIdentifier } from '../src/validate.ts';

describe('validateIdentifier', () => {
  it('normalizes and masks a valid SSN', () => {
    expect(validateIdentifier('ssn', '123-45-6789')).toEqual({ ok: true, value: '123456789', masked: '***-**-6789' });
  });

  it.each(['123\u201145\u20116789', '123\u201345\u20136789', '123\u221245\u22126789', '123\u00a045\u00a06789', '\u202d123-45-6789\u202c'])('accepts an SSN pasted with look-alike hyphens, spaces or hidden marks: %s', (v) => {
    expect(validateIdentifier('ssn', v)).toMatchObject({ ok: true, value: '123456789' });
  });

  it.each(['000-12-3456', '666-12-3456', '912-34-5678', '123-00-4567', '123-45-0000', '12345678'])('rejects SSN %s', (v) => {
    expect(validateIdentifier('ssn', v).ok).toBe(false);
  });

  it('accepts ITINs only in the IRS ranges', () => {
    expect(validateIdentifier('itin', '912-70-1234').ok).toBe(true);
    expect(validateIdentifier('itin', '912-89-1234').ok).toBe(false);
    expect(validateIdentifier('itin', '812-70-1234').ok).toBe(false);
  });

  it('checks the routing number checksum', () => {
    expect(validateIdentifier('bank_routing', '021000021').ok).toBe(true);
    // Nine digits are not enough: the last one is a check digit, so a typo cannot send a refund elsewhere.
    for (const v of ['021000022', '999999999', '123456789']) expect(validateIdentifier('bank_routing', v)).toEqual({ ok: false, reason: 'routing_checksum_failed' });
  });

  it('takes checking or savings as the account type, and nothing else', () => {
    expect(validateIdentifier('bank_account_type', ' Checking ')).toEqual({ ok: true, value: 'checking', masked: 'Checking' });
    expect(validateIdentifier('bank_account_type', 'savings')).toEqual({ ok: true, value: 'savings', masked: 'Savings' });
    expect(validateIdentifier('bank_account_type', '123456789')).toEqual({ ok: false, reason: 'account_type_must_be_checking_or_savings' });
  });

  it('validates account numbers and dates of birth', () => {
    expect(validateIdentifier('bank_account', '000123456789')).toMatchObject({ ok: true, masked: '****6789' });
    expect(validateIdentifier('bank_account', '12').ok).toBe(false);
    expect(validateIdentifier('date_of_birth', '1980-02-29')).toMatchObject({ ok: true, masked: '****-**-**' });
    expect(validateIdentifier('date_of_birth', '1981-02-29').ok).toBe(false);
    expect(validateIdentifier('date_of_birth', '2999-01-01').ok).toBe(false);
  });
});
