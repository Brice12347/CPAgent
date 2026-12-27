-- Section 7216 consent wording. Counsel writes it; a new version replaces the active one.
CREATE TABLE consent_texts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  version text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  body_sha256 text NOT NULL,
  duration_days int NOT NULL CHECK (duration_days BETWEEN 1 AND 3650),
  approved_by_counsel boolean NOT NULL,
  active boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, version)
);

CREATE UNIQUE INDEX consent_texts_one_active ON consent_texts (tenant_id) WHERE active;

-- A signed consent: who signed, what they saw, and when. Never edited except to record revocation.
CREATE TABLE consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  case_id uuid NOT NULL,
  taxpayer_user_id uuid NOT NULL,
  consent_text_id uuid NOT NULL REFERENCES consent_texts (id),
  preparer_name text NOT NULL,
  taxpayer_name text NOT NULL,
  signature_name text NOT NULL,
  signed_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  ip_address text,
  user_agent text,
  revoked_at timestamptz
);

CREATE INDEX consents_case ON consents (case_id, signed_at DESC);
