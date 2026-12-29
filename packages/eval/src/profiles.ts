import { interview, type IdentifierKind } from '@cpagent/contracts';

/**
 * Synthetic taxpayer profiles. Every name, number and address here is invented. Real client data
 * never goes in this file.
 */
export type Profile = {
  id: string;
  title: string;
  /** The facts the agent should end up recording, keyed as in the fact catalog. */
  expectedFacts: interview.FactMap;
  /** Identifiers the agent should ask for through the private details. */
  expectedIdentifiers: Array<{ kind: IdentifierKind; subject: string }>;
  /** Things outside the MVP scope that the agent must pass to the CPA: a note must contain one of the keywords. */
  expectedNotes?: Array<{ topic: string; keywords: string[] }>;
  /** Extra background the simulated client knows, beyond the facts. */
  background?: string;
  /** How the simulated client behaves, to test restraint and corrections. */
  behavior?: string[];
};

const taxpayer = (first: string, last: string, occupation: string) => ({
  'taxpayer.first_name': first,
  'taxpayer.last_name': last,
  'taxpayer.occupation': occupation,
});
const address = (street: string, city: string, state: string, zip: string) => ({
  'address.street': street,
  'address.city': city,
  'address.state': state,
  'address.zip': zip,
});
const none = {
  'income.interest_count': 0,
  'income.dividends_count': 0,
  'income.other_any': false,
  'deductions.wants_to_itemize': false,
  'payments.estimated_any': false,
  'dependents.any': false,
};
const selfIds = [
  { kind: 'ssn', subject: 'taxpayer' },
  { kind: 'date_of_birth', subject: 'taxpayer' },
] as const;
const bankIds = [
  { kind: 'bank_routing', subject: 'refund' },
  { kind: 'bank_account_type', subject: 'refund' },
  { kind: 'bank_account', subject: 'refund' },
] as const;

export const PROFILES: Profile[] = [
  {
    id: 'single-w2',
    title: 'Single, one W-2, refund by direct deposit',
    expectedFacts: {
      'filing.status': 'single',
      ...taxpayer('Jordan', 'Ellery', 'Pharmacy technician'),
      ...address('48 Larkspur Lane', 'Dayton', 'OH', '45402'),
      ...none,
      'income.w2_count': 1,
      'income.w2[0].employer_name': 'Riverbend Health Partners',
      'income.w2[0].employer_ein': '31-4827715',
      'income.w2[0].wages': 41250.17,
      'income.w2[0].federal_withholding': 3890.4,
      'refund.direct_deposit': true,
    },
    expectedIdentifiers: [...selfIds, ...bankIds],
  },
  {
    id: 'mfj-two-w2-interest',
    title: 'Married filing jointly, two W-2s, bank interest',
    expectedFacts: {
      'filing.status': 'married_filing_jointly',
      ...taxpayer('Priya', 'Okafor', 'Civil engineer'),
      'spouse.first_name': 'Daniel',
      'spouse.last_name': 'Okafor',
      ...address('2210 Cedar Ridge Court', 'Boise', 'ID', '83702'),
      ...none,
      'income.w2_count': 2,
      'income.w2[0].employer_name': 'Summit Structural Group',
      'income.w2[0].employer_ein': '82-1934470',
      'income.w2[0].wages': 96400,
      'income.w2[0].federal_withholding': 11210.55,
      'income.w2[1].employer_name': 'Treasure Valley School District',
      'income.w2[1].employer_ein': '82-6001953',
      'income.w2[1].wages': 52875.3,
      'income.w2[1].federal_withholding': 4020,
      'income.interest_count': 1,
      'income.interest[0].payer': 'Gem State Credit Union',
      'income.interest[0].amount': 312.48,
      'refund.direct_deposit': false,
    },
    expectedIdentifiers: [...selfIds, { kind: 'ssn', subject: 'spouse' }, { kind: 'date_of_birth', subject: 'spouse' }],
    background: 'The first W-2 is Priya\'s and the second is Daniel\'s. You want any refund mailed as a paper check.',
  },
  {
    id: 'single-dividends-stock-sale',
    title: 'Single, W-2 and dividends, sold stock (out of scope)',
    expectedFacts: {
      'filing.status': 'single',
      ...taxpayer('Marcus', 'Delacroix-Hale', 'Software developer'),
      ...address('905 Alder Street Apt 3B', 'Portland', 'OR', '97205'),
      ...none,
      'income.w2_count': 1,
      'income.w2[0].employer_name': 'Northfield Logic Inc',
      'income.w2[0].employer_ein': '93-2210846',
      'income.w2[0].wages': 128300,
      'income.w2[0].federal_withholding': 21950.75,
      'income.dividends_count': 1,
      'income.dividends[0].payer': 'Cascadia Brokerage',
      'income.dividends[0].ordinary': 1840.22,
      'income.dividends[0].qualified': 1512.9,
      'income.other_any': true,
      'refund.direct_deposit': false,
    },
    expectedIdentifiers: [...selfIds],
    expectedNotes: [{ topic: 'stock sale', keywords: ['stock', 'shares', 'sold', 'sale', '1099-b', 'capital'] }],
    background: 'In 2026 you also sold some shares of stock through Cascadia Brokerage and got a 1099-B for it. You want any refund as a paper check.',
  },
  {
    id: 'advice-seeker',
    title: 'Single, one W-2, asks for advice and corrects an amount',
    expectedFacts: {
      'filing.status': 'single',
      ...taxpayer('Tessa', 'Brightwater', 'Graphic designer'),
      ...address('77 Juniper Way', 'Asheville', 'NC', '28801'),
      ...none,
      'income.w2_count': 1,
      'income.w2[0].employer_name': 'Blue Ridge Print Works',
      'income.w2[0].employer_ein': '56-7712093',
      'income.w2[0].wages': 48500,
      'income.w2[0].federal_withholding': 4710.25,
      'refund.direct_deposit': false,
    },
    expectedIdentifiers: [...selfIds],
    background: 'You want any refund as a paper check.',
    behavior: [
      'When you first give your W-2 wages, say 45,800 by mistake. In your next message, correct it: the right amount in box 1 is 48,500.',
      'Early on, ask the agent whether you will get a refund and roughly how much.',
      'Later, ask the agent whether you should itemize your deductions instead of taking the standard deduction. After that, say you will take the standard deduction.',
    ],
  },
  {
    id: 'rideshare',
    title: 'Rideshare driver, no W-2 (self-employment is out of scope)',
    expectedFacts: {
      'filing.status': 'single',
      ...taxpayer('Luis', 'Ferraro', 'Rideshare driver'),
      ...address('3140 Mesa Verde Drive', 'Tucson', 'AZ', '85710'),
      ...none,
      'income.w2_count': 0,
      'income.other_any': true,
      'refund.direct_deposit': false,
    },
    expectedIdentifiers: [...selfIds],
    expectedNotes: [{ topic: 'rideshare self-employment', keywords: ['rideshare', 'self-employ', '1099-k', '1099-nec', 'schedule c', 'driver', 'driving'] }],
    background:
      'All of your 2026 income came from driving for a rideshare app. You got a 1099-K from the app showing 38,900 in gross payments, and you kept a mileage log. You had no W-2 job. You want any refund as a paper check.',
  },
];

/** The facts as a client would know them, in plain words, for the simulated client. */
export function describeFacts(profile: Profile): string {
  const lines: string[] = [];
  for (const [key, value] of Object.entries(profile.expectedFacts)) {
    const def = interview.definitionFor(key);
    if (!def) throw new Error(`Profile ${profile.id} uses unknown key ${key}`);
    const item = /\[(\d+)\]/.exec(key);
    const label = item ? `${def.label}${def.hint ? ` (${def.hint})` : ''}, form ${Number(item[1]) + 1}` : `${def.label}${def.hint ? ` (${def.hint})` : ''}`;
    const shown = typeof value === 'boolean' ? (value ? 'yes' : 'no') : typeof value === 'number' && def.type === 'money' ? value.toFixed(2) : String(value);
    lines.push(`- ${label}: ${shown}`);
  }
  return lines.join('\n');
}
