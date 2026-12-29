import type { AnalyzedDocument, AnalyzedField, AnalyzeResult } from './mapping.ts';
import type { DocumentReader, MalwareScanner } from './ports.ts';

/**
 * Development and tests only. Everything here is made up. The service refuses to start in
 * production with any of it.
 */

/** Finds only the EICAR test file, which every real scanner also reports. */
export const fakeScanner: MalwareScanner = {
  async scan(bytes) {
    return { clean: !bytes.includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE') };
  },
};

const text = (valueString: string, confidence = 0.98): AnalyzedField => ({ type: 'string', valueString, content: valueString, confidence, boundingRegions: [{ pageNumber: 1 }] });
const amount = (valueNumber: number, confidence = 0.97): AnalyzedField => ({ type: 'number', valueNumber, content: valueNumber.toFixed(2), confidence, boundingRegions: [{ pageNumber: 1 }] });
const object = (valueObject: Record<string, AnalyzedField>): AnalyzedField => ({ type: 'object', valueObject });

export function sampleW2(over: Record<string, AnalyzedField | undefined> = {}): AnalyzedDocument {
  const fields: Record<string, AnalyzedField | undefined> = {
    W2FormVariant: text('W-2'),
    TaxYear: text('2026'),
    Employee: object({ SocialSecurityNumber: text('123-45-6789'), Name: text('Dana Tester') }),
    Employer: object({ IdNumber: text('12-3456789'), Name: text('Harbor & Pine Outfitters') }),
    WagesTipsAndOtherCompensation: amount(58240),
    FederalIncomeTaxWithheld: amount(6115.32),
    ...over,
  };
  return { docType: 'tax.us.w2', confidence: 0.99, fields: Object.fromEntries(Object.entries(fields).flatMap(([k, v]) => (v ? [[k, v]] : []))) };
}

export const sample1099Int = (amounts: number[] = [312.48]): AnalyzedDocument => ({
  docType: 'tax.us.1099INT',
  confidence: 0.98,
  fields: {
    TaxYear: text('2026'),
    Payer: object({ TIN: text('98-7654321'), Name: text('First Harbor Bank') }),
    Recipient: object({ TIN: text('123-45-6789'), AccountNumber: text('000123456789'), Name: text('Dana Tester') }),
    Transactions: { type: 'array', valueArray: amounts.map((a) => object({ Box1: amount(a) })) },
  },
});

export const sample1099Div = (): AnalyzedDocument => ({
  docType: 'tax.us.1099DIV',
  confidence: 0.98,
  fields: {
    TaxYear: text('2026'),
    Payer: object({ Name: text('Pinecone Index Fund') }),
    Recipient: object({ TIN: text('123-45-6789') }),
    Box1a: amount(84.2),
    Box1b: amount(61.1, 0.71),
  },
});

const SAMPLES: Record<string, () => AnalyzedDocument[]> = {
  w2: () => [sampleW2()],
  '1099-int': () => [sample1099Int()],
  '1099-div': () => [sample1099Div()],
  mixed: () => [sampleW2(), sample1099Int(), sample1099Div()],
};

/**
 * Reads only files made by samplePdf. Any other file gives no forms: a real document must never
 * come back with made-up values.
 */
export const fakeReader: DocumentReader = {
  async read({ bytes }): Promise<AnalyzeResult> {
    const name = /cpagent-sample:([a-z0-9-]+)/.exec(bytes.subarray(0, 200).toString('latin1'))?.[1];
    return { documents: (name && SAMPLES[name]?.()) || [] };
  },
};

/** A stand-in PDF that the fake reader recognises. `note` makes files with the same forms differ. */
export const samplePdf = (name: keyof typeof SAMPLES | (string & {}), note = '') => Buffer.from(`%PDF-1.4\n% cpagent-sample:${name}\n% ${note}\n%%EOF\n`, 'latin1');
