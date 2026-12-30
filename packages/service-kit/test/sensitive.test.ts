import { describe, expect, it } from 'vitest';
import { containsIdentifier, findIdentifiers, isSensitiveKey, redactIdentifiers, containsAccountOrTaxpayerNumber } from '../src/sensitive.ts';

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

describe('findIdentifiers and record ids', () => {
  // Reproduces a stuck interview: about 3% of random ids hold nine or more digits in a row, so a
  // fact citing such a message was refused every time.
  const id = '3ce0658a-6eca-43d4-8e0b-523152353d78';

  it('allows a value that is a record id', () => {
    expect(findIdentifiers({ source: { type: 'answer', messageId: id }, supersedes: id })).toEqual([]);
  });

  it('still flags digits around or shaped like an id', () => {
    expect(findIdentifiers({ a: `${id} 123456789` })).toEqual(['$.a']);
    expect(findIdentifiers({ a: '523152353-d78' })).toEqual(['$.a']);
    expect(findIdentifiers({ ssn: id })).toEqual(['$.ssn']);
  });
});

describe('redactIdentifiers', () => {
  it('replaces identifiers and keeps placeholders and ordinary numbers', async () => {
    const r = redactIdentifiers('SSN 123-45-6789, acct 000123456789, [SSN:spouse], wages 52000, EIN 12-3456789');
    expect(r.count).toBe(2);
    expect(r.text).toBe('SSN [REDACTED_IDENTIFIER], acct [REDACTED_IDENTIFIER], [SSN:spouse], wages 52000, EIN 12-3456789');
  });
});

describe('free-text identifiers', () => {
  it('catches dates, dotted SSNs, grouped account numbers and placeholders that hide digits', async () => {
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

describe('identifiers typed with unusual characters', () => {
  // Reproduces a privacy gap: phones and pasted text use other hyphens, spaces and digits, which
  // the patterns did not recognise, so such an SSN could have reached the AI model.
  it.each([
    ['non-breaking hyphens', '123\u201145\u20116789'],
    ['en dashes', '123\u201345\u20136789'],
    ['minus signs', '123\u221245\u22126789'],
    ['non-breaking spaces', '123\u00a045\u00a06789'],
    ['thin spaces', '123\u200945\u20096789'],
    ['zero-width characters', '123\u200b45\u200b6789'],
    ['full-width digits', '\uff11\uff12\uff13\uff0d\uff14\uff15\uff0d\uff16\uff17\uff18\uff19'],
    ['spaces around the hyphens', '123 - 45 - 6789'],
    ['two spaces', '123  45  6789'],
    ['slashes', '123/45/6789'],
  ])('catches an SSN with %s', (_name, ssn) => {
    expect(containsIdentifier(`my ssn is ${ssn}`)).toBe(true);
    expect(findIdentifiers({ note: ssn })).toEqual(['$.note']);
    expect(redactIdentifiers(`ssn ${ssn}, thanks`)).toEqual({ text: 'ssn [REDACTED_IDENTIFIER], thanks', count: 1 });
  });

  it.each([
    ['a date of birth with en dashes', '03\u201314\u20131985'],
    ['a date of birth with spaced slashes', '03 / 14 / 1985'],
    ['an account number with non-breaking spaces', '1234\u00a05678\u00a09012'],
  ])('catches %s in free text', (_name, text) => {
    expect(containsIdentifier(text, { freeText: true })).toBe(true);
    expect(redactIdentifiers(text, { freeText: true }).text).toBe('[REDACTED_IDENTIFIER]');
  });

  it.each([
    ['Arabic digits', '\u0661\u0662\u0663-\u0664\u0665-\u0666\u0667\u0668\u0669'],
    ['a Japanese keyboard dash', '123\u30fc45\u30fc6789'],
    ['middle dots', '123\u00b745\u00b76789'],
    ['bullets', '123\u202245\u20226789'],
    ['a fraction slash', '123\u204445\u20446789'],
    ['variation selectors', '1\ufe0f23-45-6789'],
    ['one separator', '123-456789'],
    ['uneven spacing', '123- 45-6789'],
    ['uneven spacing after', '123-45 - 6789'],
    ['uneven spaces', '123  45 6789'],
  ])('also catches an SSN with %s', (_name, ssn) => {
    expect(containsIdentifier(ssn)).toBe(true);
  });

  it.each(['March 14,1985', '14-Mar-1985', 'Mar-14-1985', '03141985', '19850314', '14 March, 1985', '14th of March, 1985', 'March 14 , 1985', '14/Mar/1985', '14.Mar.1985', 'March14, 1985', '03/ 14/1985', '03. 14. 1985', '03 / 14 / 85', '1985 - 03 - 14', 'Febuary 3 1985', '03\u204414\u20441985'])('catches the date of birth %s in free text', (t) => {
    expect(containsIdentifier(t, { freeText: true })).toBe(true);
  });

  // Ordinary answers that a looser version of the patterns took for an SSN or a date.
  it.each([
    '41,250.17 / 3890.40', '41,250.17 - 3890.40', '41,250.17  3890.40', 'box 1 is 41,250.17. 3890.40 was withheld',
    '312.48 - 1099-INT from Chase', 'Chase paid 312.48. 2026 was the first year', '500.00 / 1250', '31-4827715 / 41,250.17 / 3890.40',
    '84.20 / 61.10', '1840.22 / 96.50', 'withheld 4710.25. 2 W-2s total', '12.50. 25.00 from the other bank',
    'I worked there 1/1 - 12/31', 'I work 9-5. 40 hours a week', 'two W-2s, 1200 and 41250', 'interest was 25 / 40 / 60 from the three banks', '20 / 30 / 45', 'wages 1200 / 50 / 25', '500 / 75 / 1200', 'W-2 - Novartis - 5200.50', 'Box 1 - Marshalls - 4800.25', 'W-2 Marriott 5200.50', 'in March 2 of 2026 W-2s came',
  ])('allows the ordinary answer: %s', (t) => {
    expect(containsIdentifier(t, { freeText: true })).toBe(false);
  });

  it('leaves text with nothing to hide exactly as written', () => {
    for (const t of ['Thanks \u2014 what\u2019s in box\u00a01\u2026?', 'EIN 12\u20113456789', 'ZIP 62701\u20131234', 'years 2024\u20132025', '\u00bd of $52,000.00']) {
      expect(redactIdentifiers(t, { freeText: true })).toEqual({ text: t, count: 0 });
    }
  });
});

describe('containsAccountOrTaxpayerNumber', () => {
  it.each(['123-45-6789', '000123456789', 'routing 021-000-021', 'account 1234 5678 9012', '4111 1111 1111 1111', '1234\u20115678\u20119012'])('refuses %s', (text) => {
    expect(containsAccountOrTaxpayerNumber(text)).toBe(true);
  });
  it.each(['04/15/2027', '04-15-2027', '2027-04-15', 'March 14, 1985', '555-201-3344', '1 555 201 3344', '555-201-3344 555-201-3345', '(555) 201-3344', '97201-1234', '12-3456789', '$41,250.17 / 3890.40', '25 40 60'])('lets %s through', (text) => {
    expect(containsAccountOrTaxpayerNumber(text)).toBe(false);
  });
});
