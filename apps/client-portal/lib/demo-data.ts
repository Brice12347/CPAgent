import type { IdentifierKind } from '@cpagent/contracts';
import type { ChatMessage, ConsentText, InterviewState, PortalView, SecureAction } from './types.ts';

/**
 * Synthetic fixtures for demo mode. Every name, number and date here is invented.
 */

/**
 * `slow` answers like the real model at its rate limit; `bank` has just been told yes to direct
 * deposit; `documents` has tax forms in every state (lib/demo-documents.ts).
 */
export const DEMO_STEPS = ['landing', 'join', 'consent', 'interview', 'secure', 'bank', 'slow', 'documents', 'finished'] as const;
export type DemoStep = (typeof DEMO_STEPS)[number];

const CASE_ID = '00000000-0000-4000-8000-000000000001';
const NAME = 'Dana Whitfield';
const BANK_REPLY = 'Thank you. Please add the routing number, account type and account number in the private details at the top of the page.';
const TAX_YEAR = 2025;

const at = (minute: number) => new Date(Date.UTC(2026, 0, 20, 15, minute)).toISOString();
let counter = 0;
const msg = (role: ChatMessage['role'], text: string, minute: number): ChatMessage => ({
  id: `00000000-0000-4000-9000-${String(++counter).padStart(12, '0')}`,
  role,
  text,
  createdAt: at(minute),
});

const CONVERSATION: ChatMessage[] = [
  msg(
    'agent',
    "Hi Dana. I'll ask you some questions about your 2025 tax year so your CPA can prepare your return. You can stop at any time and pick up where you left off.\n\nTo start, which filing status applies to you: single, married filing jointly, married filing separately, head of household, or qualifying surviving spouse?",
    1,
  ),
  msg('client', 'Single.', 2),
  msg('agent', 'Thank you. How many W-2 forms did you receive for 2025?', 2),
  msg('client', 'Just one, from Harbor & Pine Outfitters.', 3),
  msg('agent', 'Got it. What amount is in box 1 of that W-2, "Wages, tips, other compensation"?', 3),
  msg('client', '$58,240.00', 4),
  msg('agent', 'And box 2, "Federal income tax withheld"?', 4),
  msg('client', '6,115.32', 5),
  msg(
    'agent',
    'Thanks. I also need your Social Security number and your date of birth. Please enter them in the private details at the top of the page, not in the chat. I never see those values.',
    5,
  ),
];

const SSN: SecureAction = { type: 'secure_identifier', kind: 'ssn', subject: 'taxpayer', label: "Taxpayer's SSN or ITIN" };
const DOB: SecureAction = { type: 'secure_identifier', kind: 'date_of_birth', subject: 'taxpayer', label: "Taxpayer's date of birth" };

const BANK: SecureAction[] = [
  { type: 'secure_identifier', kind: 'bank_routing', subject: 'refund', label: 'Routing number for the refund account' },
  { type: 'secure_identifier', kind: 'bank_account_type', subject: 'refund', label: 'Account type for the refund account' },
  { type: 'secure_identifier', kind: 'bank_account', subject: 'refund', label: 'Account number for the refund account' },
];

type Collected = NonNullable<InterviewState['collected']>;
const RECORDED: Collected = [
  { key: 'filing.status', group: 'About you', label: 'Filing status', value: 'Single' },
  { key: 'taxpayer.first_name', group: 'About you', label: 'First name', value: 'Dana' },
  { key: 'taxpayer.last_name', group: 'About you', label: 'Last name', value: 'Whitfield' },
  { key: 'income.w2_count', group: 'Wages', label: 'W-2 forms', value: '1' },
  { key: 'income.w2[0].employer_name', group: 'W-2 from Harbor & Pine Outfitters', label: 'Employer', value: 'Harbor & Pine Outfitters' },
  { key: 'income.w2[0].wages', group: 'W-2 from Harbor & Pine Outfitters', label: 'Wages', value: '$58,240.00' },
  { key: 'income.w2[0].federal_withholding', group: 'W-2 from Harbor & Pine Outfitters', label: 'Federal tax withheld', value: '$6,115.32' },
];
const DEPOSIT: Collected = [{ key: 'refund.direct_deposit', group: 'Refund', label: 'Direct deposit', value: 'Yes' }];

const SAVED_SSN = { kind: 'ssn', subject: 'taxpayer', label: SSN.label, masked: '***-**-4821' } as const;
const SAVED_DOB = { kind: 'date_of_birth', subject: 'taxpayer', label: DOB.label, masked: '****-**-**' } as const;

type Extra = Pick<InterviewState, 'collected' | 'savedDetails'>;
function state(messages: ChatMessage[], actions: InterviewState['actions'], remaining: number, extra: Extra = { collected: RECORDED, savedDetails: [] }): InterviewState {
  return {
    caseId: CASE_ID,
    messages,
    actions,
    progress: { remaining, identifiersRemaining: actions.filter((a) => a.type === 'secure_identifier').length },
    ...extra,
  };
}

export const DEMO_CONSENT_TEXT: ConsentText = {
  id: '00000000-0000-4000-8000-000000000002',
  version: 'demo-1',
  title: 'Consent to use of your tax return information',
  body: [
    'Sample text for demo mode only. The real consent wording comes from counsel and is shown here when your CPA publishes it.',
    'Your tax return preparer, Morgan Ellery CPA, uses the CPAgent service to collect the information needed to prepare your federal income tax return. To do this, your answers and the documents you upload are processed by an automated interview assistant.',
    'Your tax return information is used only to prepare your return. It is stored and processed in the United States. Your Social Security number, bank account numbers and date of birth are kept in a separate encrypted store and are never shown to the automated assistant.',
    'You are not required to sign this consent to have your return prepared. If you do not sign, your preparer can prepare your return another way. This consent lasts for one year from the date you sign, unless you revoke it sooner.',
    'If you believe your tax return information has been disclosed or used improperly in a manner unauthorized by law or without your permission, you may contact the Treasury Inspector General for Tax Administration (TIGTA) by telephone at 1-800-366-4484, or by email at complaints@tigta.treas.gov.',
  ].join('\n\n'),
  bodySha256: '0'.repeat(64),
  durationDays: 365,
  approvedByCounsel: false,
  active: true,
  createdAt: at(0),
};

export function demoView(step: Exclude<DemoStep, 'landing'>): PortalView {
  const base = { name: NAME, caseId: CASE_ID, taxYear: TAX_YEAR };
  switch (step) {
    case 'join':
      return { step: 'join' };
    case 'consent':
      return { step: 'consent', ...base, text: DEMO_CONSENT_TEXT };
    case 'interview':
      return {
        step: 'interview',
        ...base,
        interview: state(CONVERSATION, [DOB], 9, { collected: RECORDED, savedDetails: [SAVED_SSN] }),
        saved: [SAVED_SSN],
      };
    case 'secure':
      return { step: 'interview', ...base, interview: state(CONVERSATION, [SSN, DOB], 9), saved: [] };
    case 'bank':
      return {
        step: 'interview',
        ...base,
        interview: state(
          [...CONVERSATION, msg('agent', 'Would you like any refund paid straight into your bank account?', 6), msg('client', 'Yes please.', 7), msg('agent', BANK_REPLY, 7)],
          BANK,
          4,
          { collected: [...RECORDED, ...DEPOSIT], savedDetails: [SAVED_SSN, SAVED_DOB] },
        ),
        saved: [],
      };
    case 'slow':
      return { step: 'interview', ...base, caseId: SLOW_CASE_ID, interview: startSlow(), saved: [] };
    case 'documents':
      return { step: 'interview', ...base, caseId: DOCUMENTS_CASE_ID, interview: demoDocumentsState([]), saved: [SAVED_SSN, SAVED_DOB] };
    case 'finished':
      return {
        step: 'interview',
        ...base,
        interview: state(
          [...CONVERSATION, msg('agent', "That's everything I need for now. Your CPA will review your answers and contact you if anything else comes up.", 20)],
          [{ type: 'finished' }],
          0,
        ),
        saved: [],
      };
  }
}

export function parseDemoStep(value: string | string[] | undefined): DemoStep {
  const v = Array.isArray(value) ? value[0] : value;
  return (DEMO_STEPS as readonly string[]).includes(v ?? '') ? (v as DemoStep) : 'interview';
}

// ---- Demo answers for the API routes ----

export function demoMessageReply(text: string): InterviewState {
  return state(
    [
      ...CONVERSATION,
      msg('client', text, 6),
      msg('agent', 'Thank you, noted. (Demo mode: this reply is always the same.)', 6),
    ],
    [DOB],
    8,
    { collected: RECORDED, savedDetails: [SAVED_SSN] },
  );
}

// ---- An interview with tax forms ----

export const DOCUMENTS_CASE_ID = '00000000-0000-4000-8000-000000000004';

/** The interview beside the demo forms. `accepted` holds what came from them, `said` a reply for each form the client was done with. */
export function demoDocumentsState(accepted: Collected, said: boolean[] = []): InterviewState {
  const talk = [...CONVERSATION.slice(0, -1), msg('agent', 'Thank you. Do you have any other W-2 or 1099 forms for 2025? You can tell me about them, or add them as a photo or PDF.', 5)];
  const more = said.map((yes, i) => ({ ...msg('agent', yes ? 'Thank you, I have the form you checked. Did anyone else pay you interest or dividends in 2025?' : 'All right, nothing from that form is used. Did anyone else pay you interest or dividends in 2025?', 6), id: `00000000-0000-4000-9100-${String(i).padStart(12, '0')}` }));
  return { ...state([...talk, ...more], [], 6, { collected: [...RECORDED, ...accepted], savedDetails: [SAVED_SSN, SAVED_DOB] }), caseId: DOCUMENTS_CASE_ID };
}

// ---- A slow interview: facts are recorded at once, and the reply comes much later ----

export const SLOW_CASE_ID = '00000000-0000-4000-8000-000000000003';
const RECORD_AFTER_MS = 1_200;
const REPLY_AFTER_MS = 24_000;

const NAME_ASK = "Hi Dana. I'll ask about your 2025 tax year so your CPA can prepare your return. To start: what is your full name, and what is your occupation?";
/** Each answer, whatever it says, records these and gets this reply. */
const SLOW_TURNS: Array<{ collected: Collected; actions?: SecureAction[]; reply: string }> = [
  {
    collected: [RECORDED[1]!, RECORDED[2]!, { key: 'taxpayer.occupation', group: 'About you', label: 'Occupation', value: 'Store manager' }],
    reply: 'Thank you. How many W-2 forms did you receive, and from which employer?',
  },
  { collected: [RECORDED[3]!, RECORDED[4]!], reply: 'Got it. Would you like any refund paid straight into your bank account?' },
  { collected: DEPOSIT, actions: BANK, reply: BANK_REPLY },
];

type Slow = { messages: ChatMessage[]; collected: Collected; actions: SecureAction[]; saved: NonNullable<InterviewState['savedDetails']>; turn: number; replying: boolean };
/** Kept on globalThis, because the page and the API routes load this module separately. */
const shared = globalThis as { cpagentDemoSlow?: Slow };

/** Random ids: the page and the routes each count from the start, so counted ids would clash. */
const say = (role: ChatMessage['role'], text: string): ChatMessage => ({ ...msg(role, text, 2), id: crypto.randomUUID() });

function slowState(s: Slow): InterviewState {
  return { ...state([...s.messages], [...s.actions], Math.max(1, 12 - s.collected.length), { collected: [...s.collected], savedDetails: [...s.saved] }), caseId: SLOW_CASE_ID, replying: s.replying };
}

function startSlow(): InterviewState {
  shared.cpagentDemoSlow = { messages: [say('agent', NAME_ASK)], collected: [], actions: [], saved: [], turn: 0, replying: false };
  return slowState(shared.cpagentDemoSlow);
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function demoSlowReply(text: string): Promise<InterviewState> {
  if (!shared.cpagentDemoSlow) startSlow();
  const s = shared.cpagentDemoSlow!;
  const next = SLOW_TURNS[s.turn++];
  s.replying = true;
  s.messages.push(say('client', text));
  await pause(RECORD_AFTER_MS);
  s.collected.push(...(next?.collected ?? []));
  s.actions.push(...(next?.actions ?? []));
  await pause(REPLY_AFTER_MS - RECORD_AFTER_MS);
  s.messages.push(say('agent', next?.reply ?? 'Thank you, noted. (Demo mode: this reply is always the same.)'));
  s.replying = false;
  return slowState(s);
}

/** What the page reads while it waits for a slow reply. */
export const demoRead = (caseId: string): InterviewState | null => (caseId === SLOW_CASE_ID && shared.cpagentDemoSlow ? slowState(shared.cpagentDemoSlow) : null);

/** Looks like an SSN, a long account number or a full date: the demo stand-in for the server rule. */
export function demoLooksLikeIdentifier(text: string): boolean {
  return /\b\d{3}-?\d{2}-?\d{4}\b|\b\d{8,17}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b/.test(text);
}

/** A rough mask for demo mode. The real masking is done by the vault service. */
export function demoMask(kind: IdentifierKind, value: string): string | null {
  const d = value.replace(/[\s\p{Pd}\p{Cf}\u2212]/gu, '');
  switch (kind) {
    case 'ssn':
    case 'itin':
      return /^\d{9}$/.test(d) ? `***-**-${d.slice(5)}` : null;
    case 'bank_routing':
      return isRoutingNumber(d) ? `*****${d.slice(5)}` : null;
    case 'bank_account':
      return /^\d{4,17}$/.test(d) ? `****${d.slice(-4)}` : null;
    case 'bank_account_type':
      return value === 'checking' ? 'Checking' : value === 'savings' ? 'Savings' : null;
    case 'date_of_birth':
      return /^\d{4}-\d{2}-\d{2}$/.test(value.trim()) ? '****-**-**' : null;
  }
}

/** The check digit every real U.S. routing number has. The vault service makes the same check. */
export function isRoutingNumber(digits: string): boolean {
  if (!/^\d{9}$/.test(digits)) return false;
  const sum = [...digits].reduce((total, d, i) => total + Number(d) * [3, 7, 1][i % 3]!, 0);
  return sum % 10 === 0;
}

export function demoStateAfterSave(caseId: string, kind: IdentifierKind, subject: string, masked: string): InterviewState {
  const isIt = (a: { kind: string; subject: string }) => a.subject === subject && (a.kind === kind || (kind === 'itin' && a.kind === 'ssn'));
  const slow = caseId === SLOW_CASE_ID ? shared.cpagentDemoSlow : undefined;
  if (slow) {
    const label = slow.actions.find(isIt)?.label ?? kind;
    slow.actions = slow.actions.filter((a) => !isIt(a));
    slow.saved.push({ kind, subject, label, masked });
    return slowState(slow);
  }
  if (subject === 'refund') {
    const bank = demoView('bank');
    const actions = BANK.filter((a) => !isIt(a));
    if (bank.step === 'interview') return { ...bank.interview, actions, progress: { ...bank.interview.progress, identifiersRemaining: actions.length } };
  }
  return state(CONVERSATION, [SSN, DOB].filter((a) => !isIt(a)), 9);
}
