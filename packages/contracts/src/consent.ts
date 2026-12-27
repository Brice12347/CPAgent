import { z } from 'zod';
import { Uuid } from './common.ts';

export const CreateConsentTextRequest = z.object({
  version: z.string().regex(/^[A-Za-z0-9._-]{1,40}$/),
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(50_000),
  /** How long a signed consent lasts. Section 7216 defaults to one year when none is stated. */
  durationDays: z.int().min(1).max(3650).default(365),
  /** Set only when counsel has approved this exact wording. */
  approvedByCounsel: z.boolean(),
});

export const ConsentText = z.object({
  id: Uuid,
  version: z.string(),
  title: z.string(),
  body: z.string(),
  bodySha256: z.string(),
  durationDays: z.number(),
  approvedByCounsel: z.boolean(),
  active: z.boolean(),
  createdAt: z.string(),
});
export type ConsentText = z.infer<typeof ConsentText>;

export const SignConsentRequest = z.object({
  consentTextId: Uuid,
  taxpayerName: z.string().trim().min(1).max(200),
  /** The taxpayer types their full name as their signature. It must match taxpayerName. */
  signatureName: z.string().trim().min(1).max(200),
  agree: z.literal(true),
});

export const Consent = z.object({
  id: Uuid,
  caseId: Uuid,
  consentTextId: Uuid,
  consentTextVersion: z.string(),
  preparerName: z.string(),
  taxpayerName: z.string(),
  signedAt: z.string(),
  expiresAt: z.string(),
  revokedAt: z.string().nullable(),
});
export type Consent = z.infer<typeof Consent>;

export const ConsentStatus = z.object({
  valid: z.boolean(),
  consentId: Uuid.nullable(),
  expiresAt: z.string().nullable(),
  reason: z.enum(['valid', 'none', 'expired', 'revoked', 'outdated_text', 'text_not_approved']),
});
export type ConsentStatus = z.infer<typeof ConsentStatus>;

/** The copy the taxpayer can save or print at signing (26 CFR 301.7216-3(c)(3)). */
export const ConsentCopy = z.object({
  consentId: Uuid,
  text: z.string(),
});
