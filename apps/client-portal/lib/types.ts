import type { consent, interview, IdentifierKind } from '@cpagent/contracts';

export type ConsentText = consent.ConsentText;
export type InterviewState = interview.InterviewState;
export type ChatMessage = interview.ChatMessage;
export type UiAction = interview.UiAction;
export type SecureAction = Extract<UiAction, { type: 'secure_identifier' }>;

/** A return of the client. Their CPA can write to them about any of them. */
export type ClientReturn = { caseId: string; taxYear: number };

/** What the client's page shows, decided on the server from the state of their account and case. */
export type PortalView =
  | { step: 'join' }
  | { step: 'not_client' }
  | { step: 'no_case'; name: string }
  | { step: 'consent'; name: string; caseId: string; taxYear: number; returns: ClientReturn[]; text: ConsentText | null }
  | { step: 'interview'; name: string; caseId: string; taxYear: number; returns: ClientReturn[]; interview: InterviewState; saved: SavedIdentifier[] }
  | { step: 'unavailable' };

/** An identifier saved in this visit. Only the masked form is ever held in the browser. */
export type SavedIdentifier = { kind: IdentifierKind; subject: string; label: string; masked: string };

/** The body the identifiers route returns. */
export type IdentifierSavedResponse = {
  identifier: { kind: IdentifierKind; subject: string; masked: string };
  state: InterviewState | null;
  interviewError?: string;
};
