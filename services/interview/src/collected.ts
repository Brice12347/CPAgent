import { interview, type vault } from '@cpagent/contracts';

/** What the client sees in place of a value they could not give. */
const LEFT_FOR_CPA = 'Left for your CPA';

/** Labels for the client's screen. The catalog's own labels are written for the agent. */
const LABELS: Record<string, string> = {
  'filing.status': 'Filing status',
  'taxpayer.first_name': 'First name',
  'taxpayer.last_name': 'Last name',
  'taxpayer.occupation': 'Occupation',
  'spouse.first_name': 'First name',
  'spouse.last_name': 'Last name',
  'address.street': 'Street',
  'address.city': 'City',
  'address.state': 'State',
  'address.zip': 'ZIP code',
  'dependents.any': 'Someone may qualify',
  'income.w2_count': 'W-2 forms',
  'income.w2[i].employer_name': 'Employer',
  'income.w2[i].employer_ein': 'Employer ID (EIN)',
  'income.w2[i].wages': 'Wages',
  'income.w2[i].federal_withholding': 'Federal tax withheld',
  'income.interest_count': 'Accounts that paid interest',
  'income.interest[i].payer': 'Paid by',
  'income.interest[i].amount': 'Interest',
  'income.dividends_count': 'Accounts that paid dividends',
  'income.dividends[i].payer': 'Paid by',
  'income.dividends[i].ordinary': 'Total dividends',
  'income.dividends[i].qualified': 'Qualified dividends',
  'income.other_any': 'Any other income',
  'deductions.wants_to_itemize': 'Itemize deductions',
  'payments.estimated_any': 'Paid estimated tax',
  'refund.direct_deposit': 'Direct deposit',
};

/** The part of the return for facts that do not repeat. Each group's facts are next to each other in the catalog. */
const GROUPS: Array<[prefix: string, group: string]> = [
  ['filing.', 'About you'],
  ['taxpayer.', 'About you'],
  ['spouse.', 'Your spouse'],
  ['address.', 'Address'],
  ['dependents.', 'Dependents'],
  ['income.w2_count', 'Wages'],
  ['income.interest_count', 'Interest'],
  ['income.dividends_count', 'Dividends'],
  ['income.other_any', 'Other income'],
  ['deductions.', 'Deductions'],
  ['payments.', 'Tax payments'],
  ['refund.', 'Refund'],
];

/** Repeated items are named after the employer or payer once it is known. */
const REPEATED: Array<{ prefix: string; nameField: string; name: string }> = [
  { prefix: 'income.w2', nameField: 'employer_name', name: 'W-2' },
  { prefix: 'income.interest', nameField: 'payer', name: 'Interest' },
  { prefix: 'income.dividends', nameField: 'payer', name: 'Dividends' },
];

function groupOf({ key, index }: interview.ApplicableFact, facts: interview.FactMap): string {
  if (index === undefined) return GROUPS.find(([prefix]) => key.startsWith(prefix))?.[1] ?? 'Other';
  const item = REPEATED.find((r) => key.startsWith(`${r.prefix}[`));
  const name = item && facts[`${item.prefix}[${index}].${item.nameField}`];
  if (typeof name !== 'string') return `${item?.name ?? 'Item'} ${index + 1}`;
  // Two forms can come from the same employer or payer.
  const shared = Object.entries(facts).filter(([k, v]) => k.startsWith(`${item!.prefix}[`) && k.endsWith(`.${item!.nameField}`) && typeof v === 'string' && capitalized(v) === capitalized(name)).length > 1;
  return `${item!.name} from ${capitalized(name)}${shared ? ` (${index + 1})` : ''}`;
}

/** Names and places, where every word is capitalized. */
const PROPER = /\.(?:first_name|last_name|street|city|employer_name|payer)$/;

/**
 * How a name typed in lower case is shown: "los angeles" as "Los Angeles", "o'brien" as "O'Brien".
 * Any capital letter means the client chose the spelling (McDonald, eBay), so it stays. The recorded
 * fact keeps the client's own words.
 */
const capitalized = (text: string): string =>
  text !== text.toLowerCase() ? text : text.replace(/(?<=^|[\s(-]|(?<!\p{L})[od]['\u2019])\p{Ll}/gu, (letter) => letter.toUpperCase());

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function shown(key: string, type: interview.FactType, value: unknown): string {
  if (type === 'text') {
    const text = String(value);
    if (PROPER.test(key)) return capitalized(text);
    return text === text.toLowerCase() ? text.charAt(0).toUpperCase() + text.slice(1) : text;
  }
  if (type === 'money' && typeof value === 'number') return dollars.format(value);
  if (type === 'yes_no') return value === true ? 'Yes' : 'No';
  if (type === 'choice') {
    const words = String(value).replaceAll('_', ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
  return String(value);
}

/** The recorded answers as the client's screen shows them, in the order of the catalog. */
export function collectedItems(facts: interview.FactMap, deferred: ReadonlySet<string>): interview.CollectedItem[] {
  return interview
    .applicableFacts(facts)
    .filter(({ key }) => key in facts || deferred.has(key))
    .map((f) => ({
      key: f.key,
      group: groupOf(f, facts),
      label: LABELS[f.def.key] ?? f.def.label,
      value: f.key in facts ? shown(f.key, f.def.type, facts[f.key]) : LEFT_FOR_CPA,
    }));
}

/** The private details saved so far that this return needs, with masked values only. */
export function savedDetails(facts: interview.FactMap, identifiers: vault.IdentifierSummary[]): interview.SavedDetail[] {
  return interview.IDENTIFIER_REQUIREMENTS.filter((r) => !r.when || r.when(facts)).flatMap((r) =>
    identifiers.filter((i) => interview.satisfies(i, r)).map(({ kind, subject, masked }) => ({ kind, subject, label: r.label, masked })),
  );
}
