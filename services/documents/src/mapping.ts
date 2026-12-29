import { interview, type documents } from '@cpagent/contracts';
import { findIdentifiers } from '@cpagent/service-kit';

/**
 * The parts of an Azure Document Intelligence analyze result (API 2024-11-30) that we use.
 * Field names come from Microsoft's schemas for prebuilt-tax.us.w2 and prebuilt-tax.us.1099INT:
 * https://github.com/Azure-Samples/document-intelligence-code-samples/tree/main/schema/2024-11-30-ga/us-tax
 * Their page for 1099DIV shows the 1099-H fields by mistake (checked 2026-12-28), so the 1099-DIV
 * names come from the combined 1099 schema. Check them against a real result when Azure is set up.
 */
export type AnalyzedField = {
  type?: string;
  content?: string;
  confidence?: number;
  valueString?: string;
  valueNumber?: number;
  valueBoolean?: boolean;
  valueObject?: Record<string, AnalyzedField>;
  valueArray?: AnalyzedField[];
  boundingRegions?: Array<{ pageNumber: number }>;
};
export type AnalyzedDocument = { docType: string; confidence?: number; fields?: Record<string, AnalyzedField> };
export type AnalyzeResult = { documents?: AnalyzedDocument[] };

/** Below this, a value is flagged for the CPA. */
export const MIN_CONFIDENCE = 0.9;

export type ProposedItem = {
  /** The last part of the fact key, for example wages. */
  field: string;
  box: string;
  page: number | null;
  value: string | number | null;
  confidence: number | null;
  flags: documents.ItemFlag[];
};
export type ProposedForm = {
  kind: documents.FormKind;
  flags: documents.FormFlag[];
  identifiersSeen: Array<'taxpayer_id' | 'account_number'>;
  items: ProposedItem[];
};

/** What a file holds: the forms we record, and what is on the paper besides. */
export type Reading = { forms: ProposedForm[]; notRead: documents.NotRead[] };

/** The part of the fact catalog each form fills, for example income.w2[i].wages. */
export const KEY_PREFIX: Record<documents.FormKind, string> = {
  w2: 'income.w2',
  '1099_int': 'income.interest',
  '1099_div': 'income.dividends',
};

type FieldMap = { field: string; box: string; path: string[] };

const W2: FieldMap[] = [
  { field: 'employer_name', box: 'W-2 box c', path: ['Employer', 'Name'] },
  { field: 'employer_ein', box: 'W-2 box b', path: ['Employer', 'IdNumber'] },
  { field: 'wages', box: 'W-2 box 1', path: ['WagesTipsAndOtherCompensation'] },
  { field: 'federal_withholding', box: 'W-2 box 2', path: ['FederalIncomeTaxWithheld'] },
];
const PAYER = { field: 'payer', path: ['Payer', 'Name'] };

const at = (fields: Record<string, AnalyzedField>, path: string[]): AnalyzedField | undefined =>
  path.reduce<AnalyzedField | undefined>((f, name, i) => (i === 0 ? fields[name] : f?.valueObject?.[name]), undefined);

const hasText = (f: AnalyzedField | undefined) => Boolean((f?.valueString ?? f?.content)?.trim());

/**
 * Reads one box as a catalog fact. Anything that is not a valid value for the fact becomes an item
 * without a value: nothing is repaired or guessed.
 */
function item(kind: documents.FormKind, map: FieldMap, fields: Record<string, AnalyzedField>): ProposedItem {
  const def = interview.definitionFor(`${KEY_PREFIX[kind]}[0].${map.field}`)!;
  const f = at(fields, map.path);
  const page = f?.boundingRegions?.[0]?.pageNumber ?? null;
  const none = (flags: documents.ItemFlag[]): ProposedItem => ({ field: map.field, box: map.box, page, value: null, confidence: null, flags });

  // Azure's own number, never the text of the box: "52,000 00" is not for us to interpret.
  const raw = def.type === 'money' ? (typeof f?.valueNumber === 'number' ? String(f.valueNumber) : '') : (f?.valueString ?? '').replace(/\s+/g, ' ').trim();
  // An EIN needs its hyphen: nine digits in a row could be an SSN printed in the wrong box.
  const parsed = raw ? interview.parseFactValue(def, raw) : null;
  // The text is checked as well: read as a number, an SSN loses a zero at its start.
  if (findIdentifiers([raw, f?.content ?? '']).length > 0) return none(['no_value', 'identifier_removed']);
  if (!parsed?.ok || typeof parsed.value === 'boolean') return none(['no_value']);

  const confidence = Math.round((f?.confidence ?? 0) * 1000) / 1000;
  return { field: map.field, box: map.box, page, value: parsed.value, confidence, flags: confidence < MIN_CONFIDENCE ? ['low_confidence'] : [] };
}

function formFlags(fields: Record<string, AnalyzedField>, taxYear: number): documents.FormFlag[] {
  const flags: documents.FormFlag[] = [];
  // Some forms print only the last two digits.
  const year = (fields['TaxYear']?.valueString ?? fields['TaxYear']?.content ?? '').trim().replace(/^\d{2}$/, '20$&');
  if (!/^20\d{2}$/.test(year)) flags.push('tax_year_unreadable');
  else if (Number(year) !== taxYear) flags.push('wrong_tax_year');
  if (fields['IsCorrected']?.valueBoolean) flags.push('corrected_form');
  const variant = fields['W2FormVariant']?.valueString?.trim();
  if (variant && variant !== 'W-2') flags.push('territory_form');
  return flags;
}

/**
 * Turns an analyze result into proposed facts. SSNs, other taxpayer ids and account numbers are
 * dropped here: only that one was on the form is kept.
 */
export function mapAnalyzeResult(result: AnalyzeResult, taxYear: number): Reading {
  const notRead: documents.NotRead[] = [];
  const w2s: Array<{ boxes: Map<string, string>; form: ProposedForm }> = [];
  const forms = (result.documents ?? []).flatMap((doc): ProposedForm[] => {
    const fields = doc.fields ?? {};
    const kind = kindOf(doc.docType);
    if (!kind) {
      const form = /^[\w-]{1,30}$/.exec(doc.docType.replace(/^.*tax\.us\./i, '').replace(/^(\d{4})-?([A-Z]+)$/i, '$1-$2'))?.[0];
      notRead.push({ form: form ?? 'another form', box: null, page: pageOf(fields), amount: null });
      return [];
    }
    // Nothing but what is printed on every form: an unused copy, or a form too faint to read. Which one, only a person can see.
    if (isBlank(fields)) {
      notRead.push({ form: `${NAMES[kind]}, blank or too faint`, box: null, page: pageOf(fields), amount: null });
      return [];
    }
    const flags = formFlags(fields, taxYear);

    const seen: ProposedForm['identifiersSeen'] = [];
    if ([['Employee', 'SocialSecurityNumber'], ['Recipient', 'TIN']].some((p) => hasText(at(fields, p)))) seen.push('taxpayer_id');
    if (hasText(at(fields, ['Recipient', 'AccountNumber']))) seen.push('account_number');

    if (kind === 'w2') {
      const form: ProposedForm = { kind, flags, identifiersSeen: seen, items: W2.map((m) => item(kind, m, fields)) };
      const boxes = boxesOf(fields);
      const twin = w2s.find((w) => isCopy(w.boxes, boxes));
      if (!twin) {
        w2s.push({ boxes, form });
        notRead.push(...otherBoxes('W-2', fields));
        return [form];
      }
      twin.form.items = twin.form.items.map((i, n) => ((form.items[n]!.confidence ?? 0) > (i.confidence ?? 0) ? form.items[n]! : i));
      twin.form.flags = [...new Set([...twin.form.flags, 'copies_merged' as const])];
      return [];
    }

    // A 1099 lists its amounts per transaction. Each is an item of its own with the same payer.
    const rows = fields['Transactions']?.valueArray?.map((t) => t.valueObject ?? {}) ?? [];
    const [name, boxes] =
      kind === '1099_int'
        ? ['1099-INT', [{ field: 'amount', box: '1099-INT box 1', path: ['Box1'] }]]
        : ['1099-DIV', [
            { field: 'ordinary', box: '1099-DIV box 1a', path: ['Box1a'] },
            { field: 'qualified', box: '1099-DIV box 1b', path: ['Box1b'] },
          ]];
    const lines = rows.length > 0 ? rows : [fields];
    notRead.push(...lines.flatMap((row) => otherBoxes(name, row)));
    return lines.map((row) => ({
      kind,
      flags,
      identifiersSeen: seen,
      items: [item(kind, { ...PAYER, box: `${name} payer` }, fields), ...boxes.map((m) => item(kind, m, row))],
    }));
  });
  return { forms, notRead };
}

const NAMES: Record<documents.FormKind, string> = { w2: 'W-2', '1099_int': '1099-INT', '1099_div': '1099-DIV' };
const pageOf = (fields: Record<string, AnalyzedField>) => Object.values(fields).find((f) => f.boundingRegions?.length)?.boundingRegions?.[0]?.pageNumber ?? null;

/**
 * The boxes that need no mention, by form. Everything else that is filled in is listed for the CPA,
 * so a box we forgot, or one the IRS adds, shows up instead of disappearing. Left out are:
 * - what is recorded, and who the paper is from and to;
 * - boxes almost every W-2 has that change nothing on the federal return: social security and
 *   Medicare wages and tax, and the state and local part;
 * - box 12 codes that only inform (retirement deferrals, health coverage cost, life insurance that
 *   is already in the wages), and the retirement plan mark.
 */
const NO_MENTION: Record<string, ReadonlySet<string>> = {
  'W-2': new Set(['W2FormVariant', 'TaxYear', 'W2Copy', 'Employee', 'Employer', 'ControlNumber', 'VerificationCode', 'WagesTipsAndOtherCompensation', 'FederalIncomeTaxWithheld', 'SocialSecurityWages', 'SocialSecurityTaxWithheld', 'MedicareWagesAndTips', 'MedicareTaxWithheld', 'IsRetirementPlan', 'StateTaxInfos', 'LocalTaxInfos', 'IsCorrected']),
  '1099-INT': new Set(['TaxYear', 'Payer', 'Recipient', 'Box1', 'Transactions', 'IsCorrected', 'IsFactaFilingRequired', 'StateTaxesWithheld']),
  '1099-DIV': new Set(['TaxYear', 'Payer', 'Recipient', 'Box1a', 'Box1b', 'Transactions', 'IsCorrected', 'Box11', 'StateTaxesWithheld']),
};
const QUIET_CODES = new Set(['C', 'D', 'E', 'F', 'G', 'S', 'AA', 'BB', 'DD', 'EE']);
const W2_BOXES: Record<string, string> = {
  SocialSecurityTips: 'box 7',
  AllocatedTips: 'box 8',
  DependentCareBenefits: 'box 10',
  NonQualifiedPlans: 'box 11',
  IsStatutoryEmployee: 'box 13, statutory employee',
  IsThirdPartySickPay: 'box 13, third-party sick pay',
  Other: 'box 14',
};

function otherBoxes(form: string, fields: Record<string, AnalyzedField>): documents.NotRead[] {
  return Object.entries(fields).flatMap(([name, f]): documents.NotRead[] => {
    if (NO_MENTION[form]!.has(name)) return [];
    const note = (box: string, from: AnalyzedField): documents.NotRead => {
      // An amount, unless its digits could be an SSN or account number read in the wrong box.
      const n = from.valueNumber;
      const amount = typeof n === 'number' && findIdentifiers([String(n), from.content ?? '']).length === 0 ? n : null;
      return { form, box, page: (from.boundingRegions ?? f.boundingRegions)?.[0]?.pageNumber ?? null, amount };
    };
    if (form === 'W-2' && name === 'AdditionalInfo') {
      return (f.valueArray ?? []).flatMap((line) => {
        const { LetterCode: letters, Amount: amount } = line.valueObject ?? {};
        const code = (letters?.valueString ?? letters?.content ?? '').trim().toUpperCase();
        if (QUIET_CODES.has(code) || (!code && !(amount && isFilled(amount)))) return [];
        return [note(/^[A-Z]{1,2}$/.test(code) ? `box 12, code ${code}` : 'box 12', amount ?? line)];
      });
    }
    if (!isFilled(f)) return [];
    const box = form === 'W-2' ? W2_BOXES[name] : /^Box(\d+[a-z]?)$/.exec(name)?.[1]?.replace(/^/, 'box ');
    return [note(box ?? (/^[A-Za-z0-9]{1,40}$/.test(name) ? name : 'another box'), f)];
  });
}

/** On the paper before anyone fills it in. */
const PRINTED = new Set(['TaxYear', 'W2Copy', 'W2FormVariant']);
/** A form number at the top of a W-2, which the reader takes for the EIN when that is empty. */
const W2_CODE = '22222';
function isBlank(fields: Record<string, AnalyzedField>): boolean {
  return !Object.entries(fields).some(([name, f]) => {
    if (PRINTED.has(name)) return false;
    if (name !== 'Employer') return isFilled(f);
    return Object.entries(f.valueObject ?? {}).some(([part, v]) => !(part === 'IdNumber' && (v.valueString ?? v.content) === W2_CODE) && isFilled(v));
  });
}

/** Zero, an empty box, a printed dollar sign and an unmarked checkbox say nothing. */
function isFilled(f: AnalyzedField): boolean {
  if (typeof f.valueNumber === 'number') return f.valueNumber !== 0;
  if (typeof f.valueBoolean === 'boolean') return f.valueBoolean;
  if (f.valueArray) return f.valueArray.some(isFilled);
  if (f.valueObject) return Object.values(f.valueObject).some(isFilled);
  const text = (f.valueString ?? f.content ?? '').trim().toLowerCase();
  return /[\p{L}\p{N}]/u.test(text) && text !== 'false' && text !== ':unselected:';
}

/** Every box of a form as text, by its path. Kept in memory only: it holds the SSN. */
function boxesOf(fields: Record<string, AnalyzedField>, path = '', out = new Map<string, string>()): Map<string, string> {
  for (const [name, f] of Object.entries(fields)) {
    if (name === 'W2Copy') continue;
    if (f.valueObject) boxesOf(f.valueObject, `${path}${name}.`, out);
    else if (f.valueArray) boxesOf(Object.fromEntries(f.valueArray.entries()), `${path}${name}.`, out);
    else out.set(path + name, String(f.valueNumber ?? f.valueString ?? f.valueBoolean ?? f.content ?? ''));
  }
  return out;
}

/**
 * An employer prints one W-2 several times (copies B, C and 2), with every box the same: SSN, EIN,
 * wages, social security, control number. Two W-2s that agree on all of them are one. A 1099 has
 * too few boxes for that: two accounts at one bank can pay the same interest, so those are kept
 * apart and the person is asked.
 */
const isCopy = (a: Map<string, string>, b: Map<string, string>) =>
  Boolean(a.get('Employer.IdNumber') && a.get('WagesTipsAndOtherCompensation')) && a.size === b.size && [...a].every(([path, value]) => b.get(path) === value);

function kindOf(docType: string): documents.FormKind | null {
  const type = docType.toLowerCase().replace(/^prebuilt-/, '');
  if (type === 'tax.us.w2' || type.startsWith('tax.us.w2.')) return 'w2';
  if (type.startsWith('tax.us.1099int')) return '1099_int';
  if (type.startsWith('tax.us.1099div')) return '1099_div';
  return null;
}
