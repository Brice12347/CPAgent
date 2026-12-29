-- One accepted form of an uploaded document. It is written in the same transaction as the facts it
-- adds, so a form is in the case as a whole or not at all, and this table is the only place that
-- says which forms are.
CREATE TABLE recorded_forms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES cases (id),
  form_id uuid NOT NULL,
  document_id uuid NOT NULL,
  -- For example income.w2[0].
  place text NOT NULL,
  -- What became of each box: {"wages": "recorded", "employer_name": "matched"}. No values.
  boxes jsonb NOT NULL,
  -- The person's answer when the form looked like something already in the case.
  answer text CHECK (answer IN ('same', 'separate')),
  separate_from text[] NOT NULL,
  recorded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_by uuid,
  withdrawn_at timestamptz
);

CREATE UNIQUE INDEX recorded_forms_once ON recorded_forms (form_id) WHERE withdrawn_at IS NULL;
CREATE INDEX recorded_forms_case ON recorded_forms (case_id, created_at);
