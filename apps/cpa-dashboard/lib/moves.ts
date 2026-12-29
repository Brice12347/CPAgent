import type { CaseStatus } from './types.ts';

/**
 * The steps the CPA can take with a return, and what each one means for the client. The case
 * service decides what is allowed; test/moves.test.ts checks this list against its rules.
 */
export type Move = {
  to: CaseStatus;
  label: string;
  /** What happens, and what the client will see. */
  means: string;
  /** What to press after reading that. */
  confirm: string;
  /** Cannot be undone. */
  final?: true;
};

const CLOSE: Move = {
  to: 'closed',
  label: 'Close the return',
  means: 'Nothing in it can be changed any more, by you or by your client, and it cannot be opened again. You can still read everything. Your client sees that you have their answers.',
  confirm: 'Close it for good',
  final: true,
};
const SEND_BACK: Move = {
  to: 'interviewing',
  label: 'Send it back',
  means:
    'Your client can answer and add tax forms again the next time they open CPAgent. CPAgent does not tell them that you sent it back or what you need, so write or call them. The interview ends by itself once nothing is missing.',
  confirm: 'Send it back',
};

const MOVES: Record<CaseStatus, Move[]> = {
  open: [{ ...CLOSE, means: 'Your client has not started yet, and will not be able to. A closed return cannot be opened again.' }],
  interviewing: [
    {
      to: 'submitted',
      label: 'End the interview',
      means: 'For when your client is stuck. They can no longer answer or add tax forms, and see that you have their answers. What is still missing stays missing, and you can fill it in.',
      confirm: 'End the interview',
    },
    { ...CLOSE, means: `The interview ends at once, also if your client is answering right now. ${CLOSE.means}` },
  ],
  submitted: [
    {
      to: 'in_review',
      label: 'Start the review',
      means: 'Marks the return as the one you are working on. Your client sees no difference: they already see that you have their answers.',
      confirm: 'Start the review',
    },
    SEND_BACK,
    CLOSE,
  ],
  in_review: [SEND_BACK, CLOSE],
  closed: [],
};
export const movesFrom = (status: CaseStatus): Move[] => MOVES[status];

export const stageName: Record<CaseStatus, string> = {
  open: 'Not started',
  interviewing: 'Being interviewed',
  submitted: 'Ready for your review',
  in_review: 'In review',
  closed: 'Closed',
};
