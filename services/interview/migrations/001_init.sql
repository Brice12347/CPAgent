-- The interview transcript, in the shape the model uses: user (the client), assistant (the agent)
-- and tool (results of the agent's tool calls). Only visible messages are shown in the chat.
CREATE TABLE interview_messages (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
  content text,
  tool_calls jsonb,
  tool_call_id text,
  visible boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX interview_messages_case ON interview_messages (case_id, seq);

-- Open questions, flags and missing documents for the CPA's summary.
CREATE TABLE interview_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('open_question', 'flag', 'missing_document')),
  text text NOT NULL,
  fact_key text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX interview_notes_case ON interview_notes (case_id, created_at);

-- Identifiers the agent has asked the client to enter in the secure field.
CREATE TABLE identifier_requests (
  case_id uuid NOT NULL,
  kind text NOT NULL,
  subject text NOT NULL,
  label text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (case_id, kind, subject)
);
