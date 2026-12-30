import type { cases, consent, documents, forms, identity, interview, messaging, summary, tax, vault } from '@cpagent/contracts';
import type { DocumentEntry, Evidence, Part } from '@cpagent/findings/types.ts';

export type Case = cases.Case;
export type CaseStatus = cases.CaseStatus;
export type Fact = cases.Fact;
export type Client = identity.UserSummary;
export type Invitation = identity.Invitation;
export type ConsentText = consent.ConsentText;
export type Consent = consent.Consent;
export type Message = interview.ChatMessage;
export type Note = interview.InterviewNote;
export type InterviewState = interview.InterviewState;
export type Collected = interview.CollectedItem;
export type TaxDocument = documents.Document;
export type TaxDocumentDetail = documents.DocumentDetail;
export type TaxForm = documents.DocumentForm;
export type TaxItem = documents.DocumentItem;
export type Computed = tax.CaseReturn;
export type Summary = summary.CaseSummary;
export type TaxLine = tax.TaxLine;
export type CaseForms = forms.CaseForms;
export type Identifier = vault.IdentifierSummary;
export type Unread = messaging.Unread;

export type { DocumentEntry, Evidence, Part };

export type Overview = {
  clients: Part<Client[]>;
  invitations: Part<Invitation[]>;
  cases: Part<Case[]>;
  /** How many messages from clients the CPA has not read, by return. */
  unread: Part<Unread[]>;
  /** The active consent wording, or null when none has been published. */
  consentText: Part<ConsentText | null>;
};

export type CaseFile = {
  case: Case;
  client: Part<Pick<Client, 'displayName' | 'email'>>;
  interview: Part<InterviewState>;
  notes: Part<Note[]>;
  /** Every fact, also the ones that were replaced. */
  facts: Part<Fact[]>;
  documents: Part<DocumentEntry[]>;
  /** The return the tax engine works out. Null before the client has started. */
  computed: Part<Computed | null>;
  /** The official forms, filled in, and what stays blank on them. Null until the interview is finished. */
  forms: Part<CaseForms | null>;
  identifiers: Part<Identifier[]>;
  consents: Part<Consent[]>;
  consentText: Part<ConsentText | null>;
};
