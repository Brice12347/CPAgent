CREATE TABLE cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  client_user_id uuid NOT NULL,
  tax_year int NOT NULL CHECK (tax_year BETWEEN 2020 AND 2100),
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'interviewing', 'submitted', 'in_review', 'closed')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, client_user_id, tax_year)
);

CREATE INDEX cases_tenant ON cases (tenant_id, created_at DESC);

-- A fact is one thing we know about the client's tax year, with where it came from.
-- Facts are never edited: a correction is a new fact that supersedes the old one.
CREATE TABLE facts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES cases (id),
  key text NOT NULL,
  value jsonb NOT NULL,
  source jsonb NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'superseded')),
  supersedes uuid REFERENCES facts (id),
  recorded_by_type text NOT NULL CHECK (recorded_by_type IN ('user', 'service')),
  recorded_by_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX facts_one_active_per_key ON facts (case_id, key) WHERE status = 'active';
CREATE INDEX facts_case ON facts (case_id, created_at);
