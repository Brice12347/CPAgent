import { describe, expect, it } from 'vitest';
import { detectType } from '../src/file-type.ts';
import { sample1099Div, sample1099Int, samplePdf, sampleW2 } from '../src/fakes.ts';
import { mapAnalyzeResult, type AnalyzedField } from '../src/mapping.ts';

const field = (over: AnalyzedField): AnalyzedField => ({ confidence: 0.99, boundingRegions: [{ pageNumber: 2 }], ...over });
const read = (...documents: Parameters<typeof mapAnalyzeResult>[0]['documents'] & {}) => mapAnalyzeResult({ documents }, 2026);
const map = (...documents: Parameters<typeof read>) => read(...documents).forms;
const item = (forms: ReturnType<typeof map>, name: string) => forms[0]!.items.find((i) => i.field === name)!;

describe('mapAnalyzeResult', () => {
  it('maps a W-2 to the fact catalog, with box, page and confidence', () => {
    const [form] = map(sampleW2());
    expect(form).toMatchObject({ kind: 'w2', flags: [], identifiersSeen: ['taxpayer_id'] });
    expect(form!.items).toEqual([
      { field: 'employer_name', box: 'W-2 box c', page: 1, value: 'Harbor & Pine Outfitters', confidence: 0.98, flags: [] },
      { field: 'employer_ein', box: 'W-2 box b', page: 1, value: '12-3456789', confidence: 0.98, flags: [] },
      { field: 'wages', box: 'W-2 box 1', page: 1, value: 58240, confidence: 0.97, flags: [] },
      { field: 'federal_withholding', box: 'W-2 box 2', page: 1, value: 6115.32, confidence: 0.97, flags: [] },
    ]);
  });

  describe('as the real reader answers', () => {
    it('proposes nothing for a blank form, but always lists it: it may be a second form too faint to read', () => {
      const empty = { type: 'number', confidence: 0.6 } as AnalyzedField;
      const blank = { docType: 'tax.us.w2', fields: { TaxYear: field({ valueString: '2026' }), W2Copy: field({ valueString: 'Copy 1' }), W2FormVariant: field({ valueString: 'W-2' }), WagesTipsAndOtherCompensation: empty, FederalIncomeTaxWithheld: empty, IsStatutoryEmployee: field({ valueString: 'false', content: ':unselected:' }), Employer: field({ valueObject: { IdNumber: field({ valueString: '22222', content: '22222' }), Name: {} } }) } };
      expect(map(sampleW2(), blank)).toHaveLength(1);
      const samePage = { ...blank, fields: { ...blank.fields, TaxYear: field({ valueString: '2026', boundingRegions: [{ pageNumber: 1 }] }) } };
      expect(read(samePage, sampleW2()).notRead).toEqual([{ form: 'W-2, blank or too faint', box: null, page: 1, amount: null }]);
      expect(read(blank)).toEqual({ forms: [], notRead: [{ form: 'W-2, blank or too faint', box: null, page: 2, amount: null }] });
      const elsewhere = { ...blank, fields: { TaxYear: field({ valueString: '2026', boundingRegions: [{ pageNumber: 5 }] }) } };
      expect(read(sampleW2(), elsewhere).notRead).toEqual([{ form: 'W-2, blank or too faint', box: null, page: 5, amount: null }]);
      // With anything filled in, it is a form that could not be read, and it stays.
      expect(map(sampleW2(), { ...blank, fields: { ...blank.fields, Employee: field({ valueObject: { SocialSecurityNumber: field({ valueString: '123-45-6789' }) } }) } })).toHaveLength(2);
    });

    it('reads a year printed with two digits', () => {
      const year = (valueString: string) => map(sampleW2({ TaxYear: field({ valueString }) }))[0]!.flags;
      expect(year('26')).toEqual([]);
      expect(year('25')).toEqual(['wrong_tax_year']);
      expect(year('6')).toEqual(['tax_year_unreadable']);
      expect(map(sampleW2({ TaxYear: field({ content: '26' }) }))[0]!.flags).toEqual([]);
    });

    it('does not list a box that holds only its printed dollar sign', () => {
      const form = sample1099Int([312.48]);
      Object.assign(form.fields!['Transactions']!.valueArray![0]!.valueObject!, { Box2: field({ content: '$' }), Box3: field({ valueNumber: 45, content: '$ 45.00' }), Box4: field({ content: '$ .' }) });
      expect(read(form).notRead.map((n) => n.box)).toEqual(['box 3']);
    });
  });

  it('drops an SSN that lost its first zero when it was read as a number', () => {
    const ssn = field({ valueNumber: 12345678, content: '012-34-5678' });
    const result = read(sampleW2({ FederalIncomeTaxWithheld: ssn, SocialSecurityTips: ssn }));
    expect(item(result.forms, 'federal_withholding')).toMatchObject({ value: null, flags: ['no_value', 'identifier_removed'] });
    expect(result.notRead).toEqual([expect.objectContaining({ box: 'box 7', amount: null })]);
    expect(JSON.stringify(result)).not.toContain('12345678');
  });

  it('maps every transaction of a 1099-INT, and both boxes of a 1099-DIV', () => {
    const interest = map(sample1099Int([312.48, 20]));
    expect(interest.map((f) => f.items.map((i) => i.value))).toEqual([['First Harbor Bank', 312.48], ['First Harbor Bank', 20]]);
    expect(interest[0]!.identifiersSeen).toEqual(['taxpayer_id', 'account_number']);
    const [div] = map(sample1099Div());
    expect(div!.items.map((i) => [i.field, i.value, i.flags])).toEqual([['payer', 'Pinecone Index Fund', []], ['ordinary', 84.2, []], ['qualified', 61.1, ['low_confidence']]]);
  });

  it('keeps no SSN, taxpayer id or account number', () => {
    const all = JSON.stringify(map(sampleW2(), sample1099Int(), sample1099Div()));
    expect(all).not.toMatch(/123-?45-?6789|000123456789|98-7654321|Dana/);
  });

  it('gives a flagged item without a value for a box that is missing, unreadable or invalid', () => {
    const cases: Array<[string, AnalyzedField | undefined]> = [
      ['missing', undefined],
      ['text only, no number', field({ content: '52,000 00' })],
      ['negative', field({ valueNumber: -5 })],
      ['too many decimals', field({ valueNumber: 1.234 })],
    ];
    for (const [name, wages] of cases) {
      expect(item(map(sampleW2({ WagesTipsAndOtherCompensation: wages })), 'wages'), name).toMatchObject({ value: null, confidence: null, flags: ['no_value'] });
    }
  });

  it('drops an SSN printed or read in the wrong box', () => {
    const employer = (IdNumber: string, Name = 'Acme') => sampleW2({ Employer: { valueObject: { IdNumber: field({ valueString: IdNumber }), Name: field({ valueString: Name }) } } });
    expect(item(map(employer('123-45-6789')), 'employer_ein')).toMatchObject({ value: null, flags: ['no_value', 'identifier_removed'] });
    // Nine digits without the EIN's hyphen could be an SSN.
    expect(item(map(employer('123456789')), 'employer_ein').value).toBeNull();
    expect(item(map(employer('12-3456789', 'Acme 123-45-6789')), 'employer_name').value).toBeNull();
    expect(item(map(sampleW2({ WagesTipsAndOtherCompensation: field({ valueNumber: 123456789 }) })), 'wages').value).toBeNull();
  });

  it('flags low or missing confidence', () => {
    expect(item(map(sampleW2({ WagesTipsAndOtherCompensation: field({ valueNumber: 5, confidence: 0.89 }) })), 'wages').flags).toEqual(['low_confidence']);
    expect(item(map(sampleW2({ WagesTipsAndOtherCompensation: { valueNumber: 5 } })), 'wages')).toMatchObject({ confidence: 0, flags: ['low_confidence'], page: null });
  });

  it('flags the wrong or an unreadable year, corrected and territory forms', () => {
    expect(map(sampleW2({ TaxYear: field({ valueString: '2025' }) }))[0]!.flags).toEqual(['wrong_tax_year']);
    expect(map(sampleW2({ TaxYear: undefined, IsCorrected: field({ valueBoolean: true }), W2FormVariant: field({ valueString: 'W-2GU' }) }))[0]!.flags).toEqual(['tax_year_unreadable', 'corrected_form', 'territory_form']);
  });
});

describe('what is not read', () => {
  const amount = (valueNumber: number) => field({ valueNumber });
  const text = (valueString: string) => field({ valueString });
  const boxes = (...d: Parameters<typeof read>) => read(...d).notRead.map((n) => [n.form, n.box, n.amount]);

  it('says nothing about an ordinary W-2 or 1099', () => {
    const usual = sampleW2({
      SocialSecurityWages: amount(58240), SocialSecurityTaxWithheld: amount(3610.88), MedicareWagesAndTips: amount(58240), MedicareTaxWithheld: amount(844.48),
      SocialSecurityTips: amount(0), Other: text(' '), IsRetirementPlan: text('true'), IsStatutoryEmployee: text('false'), ControlNumber: text('0AB12'),
      AdditionalInfo: { valueArray: [{ valueObject: { LetterCode: text('D'), Amount: amount(3000) } }, { valueObject: { LetterCode: text('DD'), Amount: amount(9000) } }, { valueObject: {} }] },
      StateTaxInfos: { valueArray: [{ valueObject: { State: text('CA'), StateIncomeTax: amount(2100) } }] },
    });
    expect(boxes(usual, sample1099Int(), sample1099Div())).toEqual([]);
  });

  it('lists every other filled box, also one it has never heard of', () => {
    const unusual = sampleW2({
      SocialSecurityTips: amount(120), DependentCareBenefits: amount(5000), IsStatutoryEmployee: text('true'), Other: text('UNION 40.00 123-45-6789'), BrandNewBox: amount(7),
      AdditionalInfo: { valueArray: [{ valueObject: { LetterCode: text('W'), Amount: amount(1200) } }, { valueObject: { Amount: amount(3) } }] },
    });
    expect(boxes(unusual)).toEqual([
      ['W-2', 'box 7', 120], ['W-2', 'box 10', 5000], ['W-2', 'box 13, statutory employee', null], ['W-2', 'box 14', null], ['W-2', 'BrandNewBox', 7],
      ['W-2', 'box 12, code W', 1200], ['W-2', 'box 12', 3],
    ]);
    const bank = sample1099Int();
    Object.assign(bank.fields!['Transactions']!.valueArray![0]!.valueObject!, { Box3: amount(700), Box4: amount(0), Box7: text('Canada'), IsFactaFilingRequired: field({ valueBoolean: false }) });
    expect(boxes(bank)).toEqual([['1099-INT', 'box 3', 700], ['1099-INT', 'box 7', null]]);
  });

  it('names forms of other kinds, and keeps no digits that could be an identifier', () => {
    expect(boxes({ docType: 'tax.us.1099NEC', fields: { Recipient: text('123-45-6789') } }, { docType: 'prebuilt-tax.us.1098E' }, { docType: 'tax.us.1099SSA' }, { docType: 'x 123-45-6789 y' })).toEqual([
      ['1099-NEC', null, null], ['1098-E', null, null], ['1099-SSA', null, null], ['another form', null, null],
    ]);
    expect(boxes(sampleW2({ AllocatedTips: amount(123456789) }))).toEqual([['W-2', 'box 8', null]]);
  });
});

describe('copies of a W-2 in one file', () => {
  it('become one form, with the best reading of each box', () => {
    const [form, ...rest] = map(sampleW2({ WagesTipsAndOtherCompensation: field({ valueNumber: 58240, confidence: 0.5 }), W2Copy: field({ valueString: 'Copy B' }) }), sampleW2({ W2Copy: field({ valueString: 'Copy C' }) }));
    expect(rest).toEqual([]);
    expect(form!.flags).toEqual(['copies_merged']);
    expect(item([form!], 'wages')).toMatchObject({ value: 58240, confidence: 0.97, flags: [] });
  });

  it('stay apart when any box differs, even one we do not use', () => {
    expect(map(sampleW2({ ControlNumber: field({ valueString: 'A1' }) }), sampleW2({ ControlNumber: field({ valueString: 'A2' }) }))).toHaveLength(2);
    expect(map(sampleW2(), sampleW2({ WagesTipsAndOtherCompensation: undefined }))).toHaveLength(2);
    expect(map(sample1099Int(), sample1099Int())).toHaveLength(2);
  });
});

describe('detectType', () => {
  it('goes by the bytes', () => {
    expect(detectType(samplePdf('w2'))).toBe('application/pdf');
    expect(detectType(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from('IHDR')]))).toBe('image/png');
    expect(detectType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe('image/jpeg');
    for (const bad of ['<html>%PDF-', '%PDF-1.4 cut off', 'GIF89a', '<svg/>', 'MZ']) expect(detectType(Buffer.from(bad)), bad).toBeNull();
  });
});
