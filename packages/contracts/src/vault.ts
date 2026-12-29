import { z } from 'zod';
import { IdentifierKind, IdentifierSubject, Uuid } from './common.ts';

export const PutIdentifierRequest = z.object({
  kind: IdentifierKind,
  subject: IdentifierSubject,
  value: z.string().min(1).max(40),
  /**
   * The active one the caller saw, or null if there was none. If that is no longer so, nothing is
   * saved. Left out, the new value takes the place of whatever is there.
   */
  replaces: Uuid.nullable().optional(),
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
