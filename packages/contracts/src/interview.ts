import { z } from 'zod';
import { IdentifierKind, Uuid } from './common.ts';

/**
 * The facts the interview collects in Phase 2: a federal 1040 with W-2 wages, interest, dividends
 * and the standard deduction. Anything outside this scope becomes an open question for the CPA.
 *
 * Keys may contain [i] for repeated items, for example income.w2[i].wages. A matching *_count fact
 * says how many items there are.
 */

export const FactType = z.enum(['text', 'money', 'count', 'yes_no', 'choice', 'ein', 'state', 'zip']);
export type FactType = z.infer<typeof FactType>;

export type FactDefinition = {
  key: string;
  type: FactType;
  label: string;
  /** Where the value comes from on a form, to help the agent ask precisely. */
  hint?: string;
  choices?: readonly string[];
  /** Required only when this returns true for the facts recorded so far. */
  when?: (facts: FactMap) => boolean;
};

export type IdentifierRequirement = {
  kind: IdentifierKind;
  subject: string;
  label: string;
  when?: (facts: FactMap) => boolean;
};

export type FactMap = Record<string, unknown>;

export const FILING_STATUSES = [
  'single',
  'married_filing_jointly',
  'married_filing_separately',
  'head_of_household',
  'qualifying_surviving_spouse',
] as const;

const married = (f: FactMap) => f['filing.status'] === 'married_filing_jointly';
const wantsDirectDeposit = (f: FactMap) => f['refund.direct_deposit'] === true;

export const FACT_CATALOG: readonly FactDefinition[] = [
  { key: 'filing.status', type: 'choice', label: 'Filing status', choices: FILING_STATUSES },
  { key: 'taxpayer.first_name', type: 'text', label: 'Taxpayer first name' },
  { key: 'taxpayer.last_name', type: 'text', label: 'Taxpayer last name' },
  { key: 'taxpayer.occupation', type: 'text', label: 'Taxpayer occupation' },
  { key: 'spouse.first_name', type: 'text', label: 'Spouse first name', when: married },
  { key: 'spouse.last_name', type: 'text', label: 'Spouse last name', when: married },
  { key: 'address.street', type: 'text', label: 'Home street address' },
  { key: 'address.city', type: 'text', label: 'City' },
  { key: 'address.state', type: 'state', label: 'State (two letters)' },
  { key: 'address.zip', type: 'zip', label: 'ZIP code' },
  { key: 'dependents.any', type: 'yes_no', label: 'Does anyone qualify as a dependent?' },

  { key: 'income.w2_count', type: 'count', label: 'Number of W-2 forms' },
  { key: 'income.w2[i].employer_name', type: 'text', label: 'Employer name', hint: 'W-2 box c' },
  { key: 'income.w2[i].employer_ein', type: 'ein', label: 'Employer EIN', hint: 'W-2 box b, format 12-3456789' },
  { key: 'income.w2[i].wages', type: 'money', label: 'Wages, tips, other compensation', hint: 'W-2 box 1' },
  { key: 'income.w2[i].federal_withholding', type: 'money', label: 'Federal income tax withheld', hint: 'W-2 box 2' },

  { key: 'income.interest_count', type: 'count', label: 'Number of 1099-INT forms (or banks paying interest)' },
  { key: 'income.interest[i].payer', type: 'text', label: 'Payer name', hint: '1099-INT payer' },
  { key: 'income.interest[i].amount', type: 'money', label: 'Interest income', hint: '1099-INT box 1' },

  { key: 'income.dividends_count', type: 'count', label: 'Number of 1099-DIV forms' },
  { key: 'income.dividends[i].payer', type: 'text', label: 'Payer name', hint: '1099-DIV payer' },
  { key: 'income.dividends[i].ordinary', type: 'money', label: 'Total ordinary dividends', hint: '1099-DIV box 1a' },
  { key: 'income.dividends[i].qualified', type: 'money', label: 'Qualified dividends', hint: '1099-DIV box 1b' },

  { key: 'income.other_any', type: 'yes_no', label: 'Any other income (self-employment, sales of stock, rental, retirement, unemployment, gambling, crypto, etc.)?' },
  { key: 'deductions.wants_to_itemize', type: 'yes_no', label: 'Does the client want to itemize instead of taking the standard deduction?' },
  { key: 'payments.estimated_any', type: 'yes_no', label: 'Did the client make estimated tax payments for the year?' },
  { key: 'refund.direct_deposit', type: 'yes_no', label: 'Direct deposit of any refund?' },
];

export const IDENTIFIER_REQUIREMENTS: readonly IdentifierRequirement[] = [
  { kind: 'ssn', subject: 'taxpayer', label: "Taxpayer's SSN or ITIN" },
  { kind: 'date_of_birth', subject: 'taxpayer', label: "Taxpayer's date of birth" },
  { kind: 'ssn', subject: 'spouse', label: "Spouse's SSN or ITIN", when: married },
  { kind: 'date_of_birth', subject: 'spouse', label: "Spouse's date of birth", when: married },
  // Form 1040 lines 35b, 35c and 35d.
  { kind: 'bank_routing', subject: 'refund', label: 'Routing number for the refund account', when: wantsDirectDeposit },
  { kind: 'bank_account_type', subject: 'refund', label: 'Account type for the refund account', when: wantsDirectDeposit },
  { kind: 'bank_account', subject: 'refund', label: 'Account number for the refund account', when: wantsDirectDeposit },
];

const COUNTED: Array<{ count: string; prefix: string }> = [
  { count: 'income.w2_count', prefix: 'income.w2' },
  { count: 'income.interest_count', prefix: 'income.interest' },
  { count: 'income.dividends_count', prefix: 'income.dividends' },
];

const MAX_ITEMS = 20;

/**
 * How a name typed in lower case is shown: "los angeles" as "Los Angeles", "o'brien" as "O'Brien".
 * Any capital letter means the client chose the spelling (McDonald, eBay), so it stays. The recorded
 * fact keeps the client's own words.
 */
export const capitalized = (text: string): string =>
  text !== text.toLowerCase() ? text : text.replace(/(?<=^|[\s(-]|(?<!\p{L})[od]['\u2019])\p{Ll}/gu, (letter) => letter.toUpperCase());

/** Finds the catalog entry for a concrete key such as income.w2[1].wages. */
export function definitionFor(key: string): FactDefinition | undefined {
  const generic = key.replace(/\[\d+\]/g, '[i]');
  const def = FACT_CATALOG.find((d) => d.key === generic);
  if (!def) return undefined;
  const index = /\[(\d+)\]/.exec(key);
  if (index && Number(index[1]) >= MAX_ITEMS) return undefined;
  return def;
}

/** Parses and checks a value the agent wants to record. Returns the stored value or a reason. */
export function parseFactValue(def: FactDefinition, raw: string): { ok: true; value: string | number | boolean } | { ok: false; reason: string } {
  let s = raw.trim();
  // Typographic hyphens, which phones and copied text put in place of the plain one.
  if (def.type === 'ein' || def.type === 'zip') s = s.replace(/[\u2010-\u2015\u2212]/g, '-');
  switch (def.type) {
    case 'text':
      return s.length > 0 && s.length <= 200 ? { ok: true, value: s } : { ok: false, reason: 'text must be 1 to 200 characters' };
    case 'money': {
      const cleaned = s.replace(/[$,\s]/g, '');
      if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return { ok: false, reason: 'money must be a non-negative amount like 1234.56' };
      const n = Number(cleaned);
      return n <= 100_000_000 ? { ok: true, value: n } : { ok: false, reason: 'amount is too large' };
    }
    case 'count': {
      if (!/^\d{1,2}$/.test(s) || Number(s) > MAX_ITEMS) return { ok: false, reason: `count must be 0 to ${MAX_ITEMS}` };
      return { ok: true, value: Number(s) };
    }
    case 'yes_no':
      if (/^(yes|true)$/i.test(s)) return { ok: true, value: true };
      if (/^(no|false)$/i.test(s)) return { ok: true, value: false };
      return { ok: false, reason: 'answer must be yes or no' };
    case 'choice':
      return def.choices?.includes(s) ? { ok: true, value: s } : { ok: false, reason: `must be one of: ${def.choices?.join(', ')}` };
    case 'ein':
      return /^\d{2}-\d{7}$/.test(s) ? { ok: true, value: s } : { ok: false, reason: 'EIN must look like 12-3456789' };
    case 'state':
      return /^[A-Za-z]{2}$/.test(s) ? { ok: true, value: s.toUpperCase() } : { ok: false, reason: 'state must be two letters' };
    case 'zip':
      return /^\d{5}(-\d{4})?$/.test(s) ? { ok: true, value: s } : { ok: false, reason: 'ZIP must look like 12345 or 12345-6789' };
  }
}

export type ChecklistItem = { key: string; label: string; hint?: string };
export type IdentifierItem = { kind: IdentifierKind; subject: string; label: string };

/** True if this identifier is the one required. An ITIN stands in for an SSN. */
export const satisfies = (i: { kind: string; subject: string }, r: IdentifierRequirement): boolean =>
  i.subject === r.subject && (i.kind === r.kind || (r.kind === 'ssn' && i.kind === 'itin'));

/** A catalog entry for one concrete key. `index` is set for repeated items such as income.w2[1].wages. */
export type ApplicableFact = { key: string; def: FactDefinition; index?: number; /** Recorded, but not (yet) among the number of items the client gave: shown, not asked about. */ extra?: true };

/**
 * The facts that apply to this client, in the order they are asked about, recorded or not. Repeated
 * items expand once their count is known: income.w2_count = 2 requires income.w2[0].* and
 * income.w2[1].*, and all of one item comes before the next. Items with something recorded are
 * always among them: a document can come before the count, or be one more than the client said.
 */
export function applicableFacts(facts: FactMap): ApplicableFact[] {
  const out: ApplicableFact[] = [];
  const applies = (def: FactDefinition) => !def.when || def.when(facts);
  for (const def of FACT_CATALOG) {
    // Repeated items are listed right after their count.
    if (def.key.includes('[i]') || !applies(def)) continue;
    out.push({ key: def.key, def });
    const group = COUNTED.find((c) => c.count === def.key);
    const count = facts[def.key];
    if (!group) continue;
    const known = Object.keys(facts).filter((k) => k.startsWith(`${group.prefix}[`));
    const fields = FACT_CATALOG.filter((d) => d.key.startsWith(`${group.prefix}[i].`) && applies(d));
    for (let i = 0; i < MAX_ITEMS; i++) {
      const counted = typeof count === 'number' && i < count;
      if (!counted && !known.some((k) => k.startsWith(`${group.prefix}[${i}].`))) continue;
      const extra = counted ? {} : { extra: true as const };
      for (const field of fields) out.push({ key: field.key.replace('[i]', `[${i}]`), def: field, index: i, ...extra });
    }
  }
  return out;
}

/**
 * What is still needed, given the facts and identifiers recorded so far.
 * Keys in `deferred` are ones the client could not answer; they are left to the CPA and no longer
 * needed. Deferring a count therefore leaves out its repeated items too, until the count is known.
 */
export function remainingItems(facts: FactMap, identifiers: Array<{ kind: string; subject: string }>, deferred: ReadonlySet<string> = new Set()) {
  const missingFacts: ChecklistItem[] = applicableFacts(facts)
    .filter(({ key, extra }) => !(key in facts) && !deferred.has(key) && !extra)
    .map(({ key, def, index }) => ({ key, label: index === undefined ? def.label : `${def.label} (item ${index + 1})`, hint: def.hint }));
  const missingIdentifiers: IdentifierItem[] = IDENTIFIER_REQUIREMENTS.filter(
    (r) => (!r.when || r.when(facts)) && !identifiers.some((i) => satisfies(i, r)),
  ).map(({ kind, subject, label }) => ({ kind, subject, label }));
  return { missingFacts, missingIdentifiers };
}

// ---- Interview API ----

export const NoteKind = z.enum(['open_question', 'flag', 'missing_document']);
export type NoteKind = z.infer<typeof NoteKind>;

export const InterviewNote = z.object({
  id: Uuid,
  kind: NoteKind,
  text: z.string(),
  factKey: z.string().nullable(),
  /** True when the client could not answer factKey, so the interview went on without it. */
  deferred: z.boolean(),
  createdAt: z.string(),
});
export type InterviewNote = z.infer<typeof InterviewNote>;

/** Something the client's screen should show next, outside the chat. */
export const UiAction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('secure_identifier'), kind: IdentifierKind, subject: z.string(), label: z.string() }),
  z.object({ type: z.literal('finished') }),
]);
export type UiAction = z.infer<typeof UiAction>;

export const ChatMessage = z.object({
  id: Uuid,
  role: z.enum(['client', 'agent']),
  text: z.string(),
  createdAt: z.string(),
});
export type ChatMessage = z.infer<typeof ChatMessage>;

export const SendMessageRequest = z.object({
  text: z.string().trim().min(1).max(4000),
});

/** A recorded answer as the client's screen shows it, in the order of the catalog. */
export const CollectedItem = z.object({
  key: z.string(),
  /** The part of the return it belongs to, for example "About you" or "W-2 from Acme". */
  group: z.string(),
  label: z.string(),
  /** Ready to show, for example "$58,240.00" or "Yes". */
  value: z.string(),
});
export type CollectedItem = z.infer<typeof CollectedItem>;

/** A private detail in the vault, masked. */
export const SavedDetail = z.object({ kind: IdentifierKind, subject: z.string(), label: z.string(), masked: z.string() });
export type SavedDetail = z.infer<typeof SavedDetail>;

export const InterviewState = z.object({
  caseId: Uuid,
  messages: z.array(ChatMessage),
  actions: z.array(UiAction),
  progress: z.object({ remaining: z.number(), identifiersRemaining: z.number() }),
  /** Only when reading the interview: true while a turn is still running, so a late reply can be waited for. */
  replying: z.boolean().optional(),
  /** What is recorded so far, for the document beside the chat. */
  collected: z.array(CollectedItem).optional(),
  savedDetails: z.array(SavedDetail).optional(),
});
export type InterviewState = z.infer<typeof InterviewState>;
