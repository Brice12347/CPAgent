import type { cases, consent, documents, identity, interview, tax, vault } from '@cpagent/contracts';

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
export type TaxLine = tax.TaxLine;
export type Identifier = vault.IdentifierSummary;

/** Something that was loaded, or the reason it was not. A failure is never shown as "nothing". */
export type Part<T> = { ok: true; data: T } | { ok: false; error: string };

export type DocumentEntry = { doc: TaxDocument; detail: Part<TaxDocumentDetail> };

export type Overview = {
  clients: Part<Client[]>;
  invitations: Part<Invitation[]>;
  cases: Part<Case[]>;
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
  identifiers: Part<Identifier[]>;
  consents: Part<Consent[]>;
  consentText: Part<ConsentText | null>;
};

/** Where a value or a note comes from, as a place on the page. */
export type Evidence = { type: 'message'; id: string } | { type: 'document'; documentId: string; formId?: string; itemId?: string };
