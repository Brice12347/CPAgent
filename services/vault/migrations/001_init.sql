-- Sensitive identifiers, encrypted at the field level with envelope encryption:
-- each value has its own data key, and that key is wrapped by a master key in Azure Key Vault.
CREATE TABLE identifiers (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  case_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('ssn', 'itin', 'bank_account', 'bank_routing', 'date_of_birth')),
  subject text NOT NULL CHECK (subject ~ '^[a-z][a-z0-9_]{0,31}$'),
  ciphertext bytea NOT NULL,
  iv bytea NOT NULL,
  auth_tag bytea NOT NULL,
  wrapped_key bytea NOT NULL,
  -- Which master key wrapped the data key, so keys can be rotated.
  key_id text NOT NULL,
  -- Safe to show on screen, for example ***-**-1234.
  masked text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'replaced')),
  created_by_type text NOT NULL,
  created_by_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX identifiers_one_active ON identifiers (case_id, kind, subject) WHERE status = 'active';
CREATE INDEX identifiers_case ON identifiers (case_id);
