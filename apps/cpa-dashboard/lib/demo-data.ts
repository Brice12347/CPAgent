import type { cases, documents } from '@cpagent/contracts';
import type { z } from 'zod';
import { json } from '@cpagent/web-kit/api.ts';
import { demoMask, demoProblem } from '@cpagent/web-kit/identifiers.ts';
import { valueText } from './answers.ts';
import demoReturn from './demo-return.json' with { type: 'json' };
import { entryProblem } from './private.ts';
import type { Case, CaseFile, Client, Collected, Computed, Consent, ConsentText, DocumentEntry, Fact, Identifier, Invitation, Message, Note, Overview, Part, TaxDocumentDetail, TaxForm, TaxItem } from './types.ts';

/**
 * A made-up practice for demo mode. Every name, number and date is invented. Actions change it
 * until the server restarts, so each screen can be tried without services.
 */

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TENANT = id(1);
const CPA = id(2);
const DAY = 86_400_000;

type Store = {
  clients: Client[];
  invitations: Invitation[];
  cases: Case[];
  texts: ConsentText[];
  files: Map<string, { messages: Message[]; notes: Note[]; facts: Fact[]; documents: TaxDocumentDetail[]; identifiers: Identifier[]; consents: Consent[] }>;
  next: number;
  /** A return with parts that do not load, to see what the page says then. */
  broken: string;
};
const shared = globalThis as typeof globalThis & { cpagentDemoPractice?: Store };
const db = () => (shared.cpagentDemoPractice ??= create());

function create(): Store {
  const now = Date.now();
  const ago = (days: number, minutes = 0) => new Date(now - days * DAY + minutes * 60_000).toISOString();
  let n = 100;
  const newId = () => id(++n);

  const client = (name: string, email: string, days: number): Client => ({ id: newId(), tenantId: TENANT, role: 'client', email, displayName: name, createdAt: ago(days) });
  const [dana, luis, priya, owen, june, grace, iris] = [
    client('Dana Whitfield', 'dana.whitfield@example.com', 21),
    client('Luis Ferrer', 'luis.ferrer@example.com', 30),
    client('Priya Raman', 'priya.raman@example.com', 9),
    client('Owen Blake', 'owen.blake@example.com', 6),
    client('June Castellano', 'june.castellano@example.com', 2),
    client('Grace Okafor', 'grace.okafor@example.com', 320),
    client('Iris Novak', 'iris.novak@example.com', 12),
  ] as const;
  const kase = (c: Client, status: Case['status'], days: number, taxYear = 2026): Case => ({ id: newId(), tenantId: TENANT, clientUserId: c.id, taxYear, status, createdAt: ago(days + 4), updatedAt: ago(days) });
  const danas = kase(dana, 'submitted', 3);
  const luiss = kase(luis, 'in_review', 1);
  const priyas = kase(priya, 'interviewing', 0);
  const owens = kase(owen, 'open', 5);
  const graces = kase(grace, 'closed', 260, 2025);
  const iriss = kase(iris, 'submitted', 0);

  const text: ConsentText = {
    id: newId(),
    version: 'demo-1',
    title: 'Consent to use of your tax return information',
    body: 'Sample text for demo mode only. The real consent wording comes from counsel.\n\nYour tax return preparer uses the CPAgent service to collect the information needed to prepare your federal income tax return. Your answers and the documents you upload are processed by an automated interview assistant.\n\nYour tax return information is used only to prepare your return. It is stored and processed in the United States. Your Social Security number, bank account numbers and date of birth are kept in a separate encrypted store and are never shown to the automated assistant.\n\nThis consent lasts for one year from the date you sign, unless you revoke it sooner.',
    bodySha256: '0'.repeat(64),
    durationDays: 365,
    approvedByCounsel: false,
    active: true,
    createdAt: ago(60),
  };

  const talk = (caseDays: number, lines: Array<[Message['role'], string]>): Message[] => lines.map(([role, t], i) => ({ id: newId(), role, text: t, createdAt: ago(caseDays, i * 2) }));
  const fact = (caseId: string, key: string, value: Fact['value'], source: Fact['source'], at: string, over: Partial<Fact> = {}): Fact => ({ id: newId(), caseId, key, value, source, status: 'active', supersedes: null, recordedBy: { type: source.type === 'cpa' ? 'user' : 'service', id: source.type === 'cpa' ? CPA : 'interview' }, createdAt: at, ...over });
  const signed = (c: Case, name: string, days: number): Consent => ({ id: newId(), caseId: c.id, consentTextId: text.id, consentTextVersion: text.version, preparerName: 'Morgan Ellery, CPA', taxpayerName: name, signedAt: ago(days), expiresAt: new Date(now - days * DAY + 365 * DAY).toISOString(), revokedAt: null });
  const detail = (c: Case, kind: Identifier['kind'], subject: string, masked: string): Identifier => ({ id: newId(), caseId: c.id, kind, subject, placeholder: '', masked, createdAt: ago(4) });
  const box = (field: string, label: string, name: string, value: TaxItem['value'], over: Partial<TaxItem> = {}): TaxItem => ({ id: newId(), field, key: null, label, box: name, page: 1, value, confidence: value === null ? null : 0.98, flags: value === null ? ['no_value'] : [], status: value === null ? 'missing' : 'open', ...over });

  // ---- Dana: submitted, with something of everything ----
  const said = talk(3, [
    ['agent', 'Hello Dana. I will ask about your 2026 tax year so your CPA can prepare your return. Which filing status applies to you?'],
    ['client', 'Single. I live at 418 Larch Street, Dayton, OH 45402 and I manage a store.'],
    ['agent', 'Thank you. Does anyone qualify as your dependent?'],
    ['client', 'No, but my mother moved in with me in October and I pay for most things.'],
    ['agent', 'I have noted that for your CPA. How many W-2 forms did you receive?'],
    ['client', 'One, from Harbor & Pine Outfitters. Box 1 is 58,240.'],
    ['agent', 'What is the employer identification number, box b?'],
    ['client', "I don't know, the paper is smudged there."],
    ['agent', 'That is fine, your CPA will follow up. Did you earn any interest?'],
    ['client', 'Yes, 312 from First Harbor. And I sold some stock through my broker.'],
    ['agent', 'I have noted the stock sale. Would you like any refund paid into your bank account?'],
    ['client', 'Yes please, checking.'],
    ['agent', 'Thank you, that is everything I need. Your CPA will review it and contact you.'],
  ]);
  const by = (i: number): Fact['source'] => ({ type: 'answer', messageId: said[i]!.id });
  const dw = newId();
  const w2form = newId();
  const boxes = {
    name: box('employer_name', 'Employer name', 'W-2 box c', 'Harbor & Pine Outfitters', { key: 'income.w2[0].employer_name', status: 'matched' }),
    ein: box('employer_ein', 'Employer EIN', 'W-2 box b', null, { key: 'income.w2[0].employer_ein' }),
    wages: box('wages', 'Wages, tips, other compensation', 'W-2 box 1', 58420, { key: 'income.w2[0].wages', status: 'conflict', flags: ['conflict'] }),
    held: box('federal_withholding', 'Federal income tax withheld', 'W-2 box 2', 6115.32, { key: 'income.w2[0].federal_withholding', status: 'recorded', confidence: 0.71, flags: ['low_confidence'] }),
  };
  const w2: TaxForm = { id: w2form, kind: 'w2', decision: 'accepted', acceptedAt: ago(3, 15), flags: ['corrected_form'], resembles: [], identifiersSeen: ['taxpayer_id'], items: Object.values(boxes) };
  const int: TaxForm = {
    id: newId(),
    kind: '1099_int',
    decision: null,
    flags: ['possible_duplicate'],
    resembles: [{ ref: 'income.interest[0]#demo', place: 'income.interest[0]' }],
    identifiersSeen: ['taxpayer_id', 'account_number'],
    items: [box('payer', 'Payer name', '1099-INT payer', 'First Harbor Bank'), box('amount', 'Interest income', '1099-INT box 1', 312.48)],
  };
  const paper = (docId: string, status: TaxDocumentDetail['status'], days: number, forms: TaxForm[], over: Partial<TaxDocumentDetail> = {}): TaxDocumentDetail => ({ id: docId, caseId: danas.id, mediaType: 'application/pdf', sizeBytes: 184_000, status, reason: null, createdAt: ago(days), updatedAt: ago(days), forms, notRead: [], ...over });
  /** The client chose not to use this one. */
  const div: TaxForm = {
    id: newId(),
    kind: '1099_div',
    decision: 'rejected',
    flags: ['more_forms_than_answered'],
    resembles: [],
    identifiersSeen: ['taxpayer_id'],
    items: [box('payer', 'Payer name', '1099-DIV payer', 'Lakeshore Fund', { status: 'rejected' }), box('ordinary', 'Total ordinary dividends', '1099-DIV box 1a', 845.1, { status: 'rejected' }), box('qualified', 'Qualified dividends', '1099-DIV box 1b', 610, { status: 'rejected' })],
  };
  const danaDocs = [
    paper(newId(), 'needs_review', 3, [int]),
    paper(dw, 'confirmed', 3, [w2], { notRead: [{ form: 'W-2', box: 'box 12, code W', page: 1, amount: 1200 }] }),
    paper(newId(), 'confirmed', 3, [div]),
    paper(newId(), 'failed', 3, [], { mediaType: 'image/jpeg', reason: 'no_known_form', notRead: [{ form: '1099-B', box: null, page: 1, amount: null }] }),
  ];
  const first = fact(danas.id, 'income.interest_count', 0, by(9), ago(3, 18), { status: 'superseded' });
  const danaFacts: Fact[] = [
    fact(danas.id, 'filing.status', 'single', by(1), ago(3, 2)),
    fact(danas.id, 'taxpayer.first_name', 'Dana', by(1), ago(3, 2)),
    fact(danas.id, 'taxpayer.last_name', 'Whitfield', by(1), ago(3, 2)),
    fact(danas.id, 'taxpayer.occupation', 'Store manager', by(1), ago(3, 2)),
    fact(danas.id, 'address.street', '418 Larch Street', by(1), ago(3, 2)),
    fact(danas.id, 'address.city', 'Dayton', by(1), ago(3, 2)),
    fact(danas.id, 'address.state', 'OH', by(1), ago(3, 2)),
    fact(danas.id, 'address.zip', '45402', by(1), ago(3, 2)),
    fact(danas.id, 'dependents.any', false, by(3), ago(3, 6)),
    fact(danas.id, 'income.w2_count', 1, by(5), ago(3, 10)),
    fact(danas.id, 'income.w2[0].employer_name', 'Harbor & Pine Outfitters', by(5), ago(3, 10)),
    fact(danas.id, 'income.w2[0].wages', 58240, by(5), ago(3, 10)),
    fact(danas.id, 'income.w2[0].federal_withholding', 6115.32, { type: 'document', documentId: dw, formId: w2form, field: 'W-2 box 2, page 1', confidence: 0.71 }, ago(3, 12)),
    first,
    fact(danas.id, 'income.interest_count', 1, by(9), ago(3, 19), { supersedes: first.id }),
    fact(danas.id, 'income.interest[0].payer', 'First Harbor', by(9), ago(3, 19)),
    fact(danas.id, 'income.interest[0].amount', 312, by(9), ago(3, 19)),
    fact(danas.id, 'income.dividends_count', 0, by(9), ago(3, 19)),
    fact(danas.id, 'income.other_any', true, by(9), ago(3, 19)),
    fact(danas.id, 'deductions.wants_to_itemize', false, by(9), ago(3, 20)),
    fact(danas.id, 'payments.estimated_any', false, by(9), ago(3, 20)),
    fact(danas.id, 'refund.direct_deposit', true, by(11), ago(3, 22)),
  ];
  const note = (kind: Note['kind'], t: string, factKey: string | null, deferred = false): Note => ({ id: newId(), kind, text: t, factKey, deferred, createdAt: ago(3, 20) });
  const danaNotes = [
    note('open_question', 'Client could not read the EIN on the W-2 from Harbor & Pine Outfitters.', 'income.w2[0].employer_ein', true),
    note('flag', 'Client supports a parent who moved in during October, and said no one qualifies as a dependent.', 'dependents.any'),
    note('open_question', 'Client sold stock through a broker in 2026. Which sales, and what did the shares cost?', 'income.other_any'),
    note('missing_document', '1099-B from the client\'s broker.', null),
  ];

  // ---- Luis in review, Priya partway, Grace closed ----
  const small = (c: Case, who: Client, days: number, upTo: number) => {
    const [firstName, lastName] = who.displayName.split(' ') as [string, string];
    const lines = talk(days, [
      ['agent', `Hello ${firstName}. Which filing status applies to you?`],
      ['client', 'Single.'],
      ['agent', 'What is your occupation?'],
      ['client', 'Nurse'],
      ['agent', 'How many W-2 forms did you receive?'],
      ['client', 'One, Lakeside Clinic, 71,900 in box 1 and 9,480 in box 2.'],
      ['agent', 'Thank you. Your CPA will review everything and contact you.'],
    ]);
    const s = (i: number): Fact['source'] => ({ type: 'answer', messageId: lines[i]!.id });
    const all = [
      fact(c.id, 'filing.status', 'single', s(1), ago(days, 2)),
      fact(c.id, 'taxpayer.first_name', firstName, s(1), ago(days, 2)),
      fact(c.id, 'taxpayer.last_name', lastName, s(1), ago(days, 2)),
      fact(c.id, 'taxpayer.occupation', 'Nurse', s(3), ago(days, 6)),
      fact(c.id, 'income.w2_count', 1, s(5), ago(days, 10)),
      fact(c.id, 'income.w2[0].employer_name', 'Lakeside Clinic', s(5), ago(days, 10)),
      fact(c.id, 'income.w2[0].wages', 71900, s(5), ago(days, 10)),
      fact(c.id, 'income.w2[0].federal_withholding', 9480, s(5), ago(days, 10)),
    ];
    return { messages: lines.slice(0, upTo), notes: [], facts: all.slice(0, upTo > 5 ? 8 : 4), documents: [], identifiers: [...(c.id === luiss.id ? [] : [detail(c, 'ssn', 'taxpayer', '***-**-7730')]), detail(c, 'date_of_birth', 'taxpayer', '****-**-**')], consents: [signed(c, who.displayName, days + 1)] };
  };

  return {
    clients: [dana, luis, priya, owen, june, grace, iris],
    invitations: [
      { id: newId(), email: 'theo.lindqvist@example.com', displayName: 'Theo Lindqvist', status: 'pending', expiresAt: ago(-11), createdAt: ago(3) },
      { id: newId(), email: 'ada.moreau@example.com', displayName: 'Ada Moreau', status: 'pending', expiresAt: ago(2), createdAt: ago(16) },
    ],
    cases: [danas, luiss, priyas, owens, graces, iriss],
    broken: iriss.id,
    texts: [text],
    files: new Map([
      [
        danas.id,
        {
          messages: said,
          notes: danaNotes,
          facts: danaFacts,
          documents: danaDocs,
          identifiers: [detail(danas, 'ssn', 'taxpayer', '***-**-4821'), detail(danas, 'date_of_birth', 'taxpayer', '****-**-**'), detail(danas, 'bank_routing', 'refund', '*****0021'), detail(danas, 'bank_account_type', 'refund', 'Checking'), detail(danas, 'bank_account', 'refund', '****6789')],
          consents: [signed(danas, 'Dana Whitfield', 4)],
        },
      ],
      [luiss.id, small(luiss, luis, 1, 7)],
      [priyas.id, small(priyas, priya, 0, 4)],
      [graces.id, small(graces, grace, 260, 7)],
      [iriss.id, small(iriss, iris, 0, 7)],
    ]),
    next: 5000,
  };
}

const freshId = () => id(++db().next);
const nowIso = () => new Date().toISOString();
const ok = <T,>(data: T): Part<T> => ({ ok: true, data });

export const demoConsentText = (): Part<ConsentText | null> => ok(db().texts.find((t) => t.active) ?? null);
export function demoOverview(): Omit<Overview, 'unread'> {
  const { clients, invitations, cases: list } = db();
  return { clients: ok(clients), invitations: ok(invitations), cases: ok(list), consentText: demoConsentText() };
}

/** The return of a made-up client, for the messages that go with it. */
export function demoCaseOf(name: string): string {
  const client = db().clients.find((c) => c.displayName === name)!;
  return db().cases.find((c) => c.clientUserId === client.id)!.id;
}

// ---- One return ----

const LABELS: Array<[RegExp, string, string]> = [
  [/^filing\.status$/, 'About you', 'Filing status'],
  [/^taxpayer\.first_name$/, 'About you', 'First name'],
  [/^taxpayer\.last_name$/, 'About you', 'Last name'],
  [/^taxpayer\.occupation$/, 'About you', 'Occupation'],
  [/^address\.street$/, 'Address', 'Street'],
  [/^address\.city$/, 'Address', 'City'],
  [/^address\.state$/, 'Address', 'State'],
  [/^address\.zip$/, 'Address', 'ZIP code'],
  [/^dependents\.any$/, 'Dependents', 'Someone may qualify'],
  [/^income\.w2_count$/, 'Wages', 'W-2 forms'],
  [/^income\.w2\[(\d+)\]\.employer_name$/, 'W-2', 'Employer'],
  [/^income\.w2\[(\d+)\]\.employer_ein$/, 'W-2', 'Employer ID (EIN)'],
  [/^income\.w2\[(\d+)\]\.wages$/, 'W-2', 'Wages'],
  [/^income\.w2\[(\d+)\]\.federal_withholding$/, 'W-2', 'Federal tax withheld'],
  [/^income\.interest_count$/, 'Interest', 'Accounts that paid interest'],
  [/^income\.interest\[(\d+)\]\.payer$/, 'Interest from', 'Paid by'],
  [/^income\.interest\[(\d+)\]\.amount$/, 'Interest from', 'Interest'],
  [/^income\.dividends_count$/, 'Dividends', 'Accounts that paid dividends'],
  [/^income\.other_any$/, 'Other income', 'Any other income'],
  [/^deductions\.wants_to_itemize$/, 'Deductions', 'Itemize deductions'],
  [/^payments\.estimated_any$/, 'Tax payments', 'Paid estimated tax'],
  [/^refund\.direct_deposit$/, 'Refund', 'Direct deposit'],
];
function collect(facts: Fact[], notes: Note[]): Collected[] {
  const active = new Map(facts.filter((f) => f.status === 'active').map((f) => [f.key, f.value]));
  const left = notes.flatMap((n) => (n.deferred && n.factKey && !active.has(n.factKey) ? [n.factKey] : []));
  const keys = [...active.keys(), ...left];
  return LABELS.flatMap(([pattern, group, label]) =>
    keys.flatMap((key): Collected[] => {
      const m = pattern.exec(key);
      if (!m) return [];
      const place = m[1] === undefined ? null : key.slice(0, key.lastIndexOf('.'));
      const name = place ? (active.get(`${place}.employer_name`) ?? active.get(`${place}.payer`)) : null;
      return [{ key, label, group: place ? `${group === 'W-2' ? 'W-2 from' : group} ${typeof name === 'string' ? name : Number(m[1]) + 1}` : group, value: active.has(key) ? valueText(key, active.get(key)) : 'Left for your CPA' }];
    }),
  );
}

/** Worked out once by the tax engine from Dana's first answers. It does not follow what is changed in demo mode. */
function computed(kase: Case): Part<Computed | null> {
  if (kase.status === 'open') return ok(null);
  if (kase.taxYear !== demoReturn.taxYear) return { ok: false, error: 'tax_year_not_supported' };
  if (kase.id !== db().cases[0]!.id) return { ok: false, error: 'not_in_demo' };
  return ok({ ...(demoReturn as Omit<Computed, 'caseId' | 'caseStatus' | 'computedAt'>), caseId: kase.id, caseStatus: kase.status, computedAt: nowIso() });
}

export function demoCase(caseId: string): Part<CaseFile> {
  const kase = db().cases.find((c) => c.id === caseId);
  if (!kase) return { ok: false, error: 'case_not_found' };
  const client = db().clients.find((c) => c.id === kase.clientUserId)!;
  const file = db().files.get(caseId) ?? { messages: [], notes: [], facts: [], documents: [], identifiers: [], consents: [] };
  const down = { ok: false, error: 'service_unavailable' } as const;
  const fails = caseId === db().broken;
  const docs: DocumentEntry[] = file.documents.map((d) => ({ doc: d, detail: ok(d) }));
  return ok({
    case: kase,
    client: ok({ displayName: client.displayName, email: client.email }),
    interview: ok({ caseId, messages: file.messages, actions: [], progress: { remaining: kase.status === 'interviewing' ? 14 : 0, identifiersRemaining: 0 }, collected: collect(file.facts, file.notes) }),
    notes: fails ? down : ok(file.notes.filter((n) => !(n.deferred && file.facts.some((f) => f.key === n.factKey && f.status === 'active')))),
    facts: ok(file.facts),
    documents: fails ? down : ok(docs),
    computed: fails ? down : computed(kase),
    forms: fails ? down : kase.status === 'open' || kase.status === 'interviewing' ? ok(null) : { ok: false, error: kase.taxYear === demoReturn.taxYear ? 'not_in_demo' : 'tax_year_not_supported' },
    identifiers: fails ? down : ok(file.identifiers),
    consents: fails ? down : ok(file.consents),
    consentText: demoConsentText(),
  });
}

// ---- Actions ----

export function demoInvite(body: { email: string; displayName: string }): Response {
  const made: Invitation = { id: freshId(), email: body.email, displayName: body.displayName, status: 'pending', expiresAt: new Date(Date.now() + 14 * DAY).toISOString(), createdAt: nowIso() };
  db().invitations = [made, ...db().invitations];
  return json(201, { ...made, code: 'DEMO-made-up-code-that-opens-nothing' });
}
export function demoRevoke(invitationId: string): Response {
  const found = db().invitations.find((i) => i.id === invitationId && i.status === 'pending');
  if (!found) return json(404, { error: 'invitation_not_found' });
  found.status = 'revoked';
  return json(200, found);
}
export function demoOpenReturn(body: { clientUserId: string; taxYear: number }): Response {
  if (db().cases.some((c) => c.clientUserId === body.clientUserId && c.taxYear === body.taxYear)) return json(409, { error: 'case_exists' });
  const made: Case = { id: freshId(), tenantId: TENANT, clientUserId: body.clientUserId, taxYear: body.taxYear, status: 'open', createdAt: nowIso(), updatedAt: nowIso() };
  db().cases.push(made);
  return json(201, made);
}
export function demoMove(caseId: string, status: Case['status'], from: Case['status']): Response {
  const kase = db().cases.find((c) => c.id === caseId);
  if (!kase) return json(404, { error: 'case_not_found' });
  if (kase.status !== from) return json(409, { error: 'status_changed' });
  kase.status = status;
  kase.updatedAt = nowIso();
  return json(200, kase);
}
export function demoRecord(caseId: string, body: cases.RecordFactRequest): Response {
  const file = db().files.get(caseId);
  if (!file) return json(404, { error: 'case_not_found' });
  const current = file.facts.find((f) => f.key === body.key && f.status === 'active');
  if (current && current.id !== body.supersedes) return json(409, { error: 'fact_exists' });
  if (/\d{3}-?\d{2}-?\d{4}/.test(body.source.type === 'cpa' ? body.source.note : '')) return json(400, { error: 'identifier_not_allowed' });
  if (current) current.status = 'superseded';
  const made: Fact = { id: freshId(), caseId, key: body.key, value: body.value, source: body.source, status: 'active', supersedes: current?.id ?? null, recordedBy: { type: 'user', id: CPA }, createdAt: nowIso() };
  file.facts.push(made);
  for (const i of file.documents.flatMap((d) => d.forms.flatMap((f) => f.items))) {
    if (i.key !== body.key || (i.status !== 'conflict' && i.status !== 'matched')) continue;
    i.status = i.value === body.value ? 'matched' : 'conflict';
    i.flags = [...i.flags.filter((x) => x !== 'conflict'), ...(i.status === 'conflict' ? (['conflict'] as const) : [])];
  }
  return json(201, made);
}
export function demoEnter(caseId: string, entry: { kind: Identifier['kind']; subject: string; value: string }, replaces: string | null): Response {
  if (!db().cases.some((c) => c.id === caseId)) return json(404, { error: 'case_not_found' });
  const file = db().files.get(caseId) ?? { messages: [], notes: [], facts: [], documents: [], identifiers: [], consents: [] };
  db().files.set(caseId, file);
  const problem = entryProblem(file.identifiers, { ...entry, replaces });
  if (problem) return json(problem === 'bad_request' ? 400 : 409, { error: problem });
  const masked = demoMask(entry.kind, entry.value);
  if (masked === null) return json(400, { error: demoProblem(entry.kind, entry.value) });
  file.identifiers = [...file.identifiers.filter((i) => i.id !== replaces), { id: freshId(), caseId, kind: entry.kind, subject: entry.subject, placeholder: '', masked, createdAt: nowIso() }];
  return json(200, { masked });
}
const REVEALED: Partial<Record<Identifier['kind'], string>> = { ssn: '900004821', date_of_birth: '1987-05-17', bank_routing: '021000021', bank_account: '000123456789' };
export function demoReveal(identifierId: string): Response {
  const found = [...db().files.values()].flatMap((f) => f.identifiers).find((i) => i.id === identifierId);
  return found ? json(200, { id: found.id, kind: found.kind, subject: found.subject, value: REVEALED[found.kind] ?? found.masked }) : json(404, { error: 'identifier_not_found' });
}

const findDoc = (documentId: string) => [...db().files].flatMap(([caseId, f]) => f.documents.filter((d) => d.id === documentId).map((doc) => ({ caseId, file: f, doc })))[0];
export function demoReview(documentId: string, body: z.infer<typeof documents.ReviewRequest>): Response {
  const found = findDoc(documentId);
  if (!found) return json(404, { error: 'document_not_found' });
  const { doc, file, caseId } = found;
  if (doc.status !== 'needs_review' && doc.status !== 'confirmed') return json(409, { error: 'not_in_review' });
  for (const d of body.forms) {
    const form = doc.forms.find((f) => f.id === d.id)!;
    if (d.decision === 'reject') {
      form.decision = 'rejected';
      form.items.forEach((i) => i.value !== null && (i.status = 'rejected'));
      continue;
    }
    if (form.resembles.length > 0 && !d.sameAs && !d.separateFrom) return json(409, { error: 'possible_duplicate', formId: form.id, resembles: form.resembles });
    const prefix = { w2: 'income.w2', '1099_int': 'income.interest', '1099_div': 'income.dividends' }[form.kind];
    const used = file.facts.filter((f) => f.status === 'active').map((f) => f.key);
    const place = d.sameAs ? form.resembles.find((r) => r.ref === d.sameAs)!.place! : `${prefix}[${[...Array(20).keys()].find((i) => !used.some((k) => k.startsWith(`${prefix}[${i}]`)))}]`;
    for (const i of form.items) {
      if (i.value === null) continue;
      if (d.drop.includes(i.id)) {
        i.status = 'rejected';
        continue;
      }
      i.key = `${place}.${i.field}`;
      const on = file.facts.find((f) => f.key === i.key && f.status === 'active');
      if (on) {
        i.status = (on.value === i.value || (typeof on.value === 'number' && Math.round(on.value) === Math.round(Number(i.value))) || String(i.value).startsWith(String(on.value))) ? 'matched' : 'conflict';
        if (i.status === 'conflict') i.flags = [...i.flags, 'conflict'];
      } else {
        i.status = 'recorded';
        file.facts.push({ id: freshId(), caseId, key: i.key, value: i.value, source: { type: 'document', documentId, formId: form.id, field: `${i.box}, page ${i.page}`, confidence: i.confidence ?? 0 }, status: 'active', supersedes: null, recordedBy: { type: 'user', id: CPA }, createdAt: nowIso() });
      }
    }
    form.decision = 'accepted';
    form.acceptedAt = nowIso();
    form.flags = form.flags.filter((f) => f !== 'possible_duplicate' && f !== 'unclear_match');
    form.resembles = [];
  }
  if (doc.forms.every((f) => f.decision !== null)) doc.status = 'confirmed';
  return json(200, doc);
}
export function demoRemove(documentId: string): Response {
  const found = findDoc(documentId);
  if (!found) return json(404, { error: 'document_not_found' });
  if (found.doc.forms.some((f) => f.items.some((i) => i.status === 'recorded'))) return json(409, { error: 'document_in_use' });
  found.doc.status = 'rejected';
  found.doc.reason = 'wrong_document';
  return json(200, found.doc);
}
export function demoRetry(documentId: string): Response {
  const found = findDoc(documentId);
  if (!found) return json(404, { error: 'document_not_found' });
  if (found.doc.status !== 'failed') return json(409, { error: 'not_failed' });
  found.doc.status = 'reading';
  setTimeout(() => (found.doc.status = 'failed'), 6000);
  return json(200, found.doc);
}
/** A made-up paper, written as the smallest PDF a viewer opens. */
export function demoFile(documentId: string): { bytes: Uint8Array<ArrayBuffer>; type: string } | { status: number; body: unknown } {
  if (!findDoc(documentId)) return { status: 404, body: { error: 'file_not_found' } };
  const text = 'BT /F1 18 Tf 72 720 Td (Demo file: a made-up tax form) Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  return { bytes: new TextEncoder().encode(`%PDF-1.4\n${objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\n%%EOF\n`), type: 'application/pdf' };
}

export function demoConsentCopy(consentId: string): Response {
  const found = [...db().files.values()].flatMap((f) => f.consents).find((c) => c.id === consentId);
  if (!found) return json(404, { error: 'consent_not_found' });
  const text = db().texts.find((t) => t.id === found.consentTextId)!;
  return json(200, { consentId, text: [text.title, '', text.body, '', '---', `Tax return preparer: ${found.preparerName}`, `Taxpayer: ${found.taxpayerName}`, `Signed electronically by typing the name: ${found.taxpayerName}`, `Date signed: ${found.signedAt}`, `This consent expires: ${found.expiresAt}`, `Consent text version: ${text.version}`].join('\n') });
}
export function demoPublish(body: Pick<ConsentText, 'version' | 'title' | 'body' | 'durationDays' | 'approvedByCounsel'>): Response {
  const { texts } = db();
  if (texts.some((t) => t.version === body.version)) return json(409, { error: 'version_exists' });
  texts.forEach((t) => (t.active = false));
  const made: ConsentText = { ...body, id: freshId(), bodySha256: '0'.repeat(64), active: true, createdAt: nowIso() };
  texts.push(made);
  return json(201, made);
}
