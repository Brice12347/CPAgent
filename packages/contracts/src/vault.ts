import { z } from 'zod';
import { IdentifierKind, IdentifierSubject, Uuid } from './common.ts';

export const PutIdentifierRequest = z.object({
  kind: IdentifierKind,
  subject: IdentifierSubject,
  value: z.string().min(1).max(40),
});

export const IdentifierSummary = z.object({
  id: Uuid,
  caseId: Uuid,
  kind: IdentifierKind,
  subject: z.string(),
  /** The text the AI model sees, for example [SSN:taxpayer]. */
  placeholder: z.string(),
  /** A masked form safe to show on screen, for example ***-**-1234. */
  masked: z.string(),
  createdAt: z.string(),
});
export type IdentifierSummary = z.infer<typeof IdentifierSummary>;

export const RevealIdentifierRequest = z.object({
  reason: z.string().trim().min(3).max(200),
});

export const RevealedIdentifier = z.object({
  id: Uuid,
  kind: IdentifierKind,
  subject: z.string(),
  value: z.string(),
});
