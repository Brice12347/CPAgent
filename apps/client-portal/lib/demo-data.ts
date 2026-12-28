import type { IdentifierKind } from '@cpagent/contracts';
import type { ChatMessage, ConsentText, InterviewState, PortalView, SecureAction } from './types.ts';

/**
 * Synthetic fixtures for demo mode. Every name, number and date here is invented.
 */

export const DEMO_STEPS = ['join', 'consent', 'interview', 'secure', 'finished'] as const;
export type DemoStep = (typeof DEMO_STEPS)[number];

const CASE_ID = '00000000-0000-4000-8000-000000000001';
const NAME = 'Dana Whitfield';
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
    'Thanks. I also need your Social Security number and your date of birth. Please enter them in the secure fields below, not in the chat. I never see those values.',
    5,
  ),
];

const SSN: SecureAction = { type: 'secure_identifier', kind: 'ssn', subject: 'taxpayer', label: "Taxpayer's SSN or ITIN" };
const DOB: SecureAction = { type: 'secure_identifier', kind: 'date_of_birth', subject: 'taxpayer', label: "Taxpayer's date of birth" };

function state(messages: ChatMessage[], actions: InterviewState['actions'], remaining: number): InterviewState {
  return {
    caseId: CASE_ID,
    messages,
    actions,
    progress: { remaining, identifiersRemaining: actions.filter((a) => a.type === 'secure_identifier').length },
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

export function demoView(step: DemoStep): PortalView {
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
        interview: state(CONVERSATION, [DOB], 9),
        saved: [{ kind: 'ssn', subject: 'taxpayer', label: SSN.label, masked: '***-**-4821' }],
      };
    case 'secure':
      return { step: 'interview', ...base, interview: state(CONVERSATION, [SSN, DOB], 9), saved: [] };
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
  );
}

/** Looks like an SSN, a long account number or a full date: the demo stand-in for the server rule. */
export function demoLooksLikeIdentifier(text: string): boolean {
  return /\b\d{3}-?\d{2}-?\d{4}\b|\b\d{8,17}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b/.test(text);
}

/** A rough mask for demo mode. The real masking is done by the vault service. */
export function demoMask(kind: IdentifierKind, value: string): string | null {
  const d = value.replace(/[\s-]/g, '');
  switch (kind) {
    case 'ssn':
    case 'itin':
      return /^\d{9}$/.test(d) ? `***-**-${d.slice(5)}` : null;
    case 'bank_routing':
      return /^\d{9}$/.test(d) ? `*****${d.slice(5)}` : null;
    case 'bank_account':
      return /^\d{4,17}$/.test(d) ? `****${d.slice(-4)}` : null;
    case 'date_of_birth':
      return /^\d{4}-\d{2}-\d{2}$/.test(value.trim()) ? '****-**-**' : null;
  }
}

export function demoStateAfterSave(kind: IdentifierKind, subject: string): InterviewState {
  const pending = [SSN, DOB].filter((a) => !(a.subject === subject && (a.kind === kind || (kind === 'itin' && a.kind === 'ssn'))));
  return state(CONVERSATION, pending, 9);
}
