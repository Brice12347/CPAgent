import type { cases, documents, interview, vault, consent } from '@cpagent/contracts';

/** Something that was loaded, or the reason it was not. A failure is never shown as "nothing". */
export type Part<T> = { ok: true; data: T } | { ok: false; error: string };

export type DocumentEntry = { doc: documents.Document; detail: Part<documents.DocumentDetail> };

/** Where a value or a note comes from, as a place in the return. */
export type Evidence = { type: 'message'; id: string } | { type: 'document'; documentId: string; formId?: string; itemId?: string };

/** What the findings are worked out from. */
export type Findable = {
  case: Pick<cases.Case, 'status'>;
  interview: Part<Pick<interview.InterviewState, 'messages'>>;
  notes: Part<interview.InterviewNote[]>;
  /** Every fact, also the ones that were replaced. */
  facts: Part<cases.Fact[]>;
  documents: Part<DocumentEntry[]>;
  identifiers: Part<vault.IdentifierSummary[]>;
  consents: Part<consent.Consent[]>;
};
