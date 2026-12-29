import { describe, expect, it } from 'vitest';
import { detectType } from '../src/file-type.ts';
import { sample1099Div, sample1099Int, samplePdf, sampleW2 } from '../src/fakes.ts';
import { mapAnalyzeResult, type AnalyzedField } from '../src/mapping.ts';

const field = (over: AnalyzedField): AnalyzedField => ({ confidence: 0.99, boundingRegions: [{ pageNumber: 2 }], ...over });
const map = (...documents: Parameters<typeof mapAnalyzeResult>[0]['documents'] & {}) => mapAnalyzeResult({ documents }, 2026);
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

  it('flags the wrong or an unreadable year, corrected and territory forms, and leaves out other forms', () => {
    expect(map(sampleW2({ TaxYear: field({ valueString: '2025' }) }))[0]!.flags).toEqual(['wrong_tax_year']);
    expect(map(sampleW2({ TaxYear: undefined, IsCorrected: field({ valueBoolean: true }), W2FormVariant: field({ valueString: 'W-2GU' }) }))[0]!.flags).toEqual(['tax_year_unreadable', 'corrected_form', 'territory_form']);
    expect(map({ docType: 'tax.us.1099NEC', fields: {} }, { docType: 'tax.us.w4', fields: {} })).toEqual([]);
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
