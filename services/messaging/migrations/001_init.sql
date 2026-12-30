-- One thread per return, between the CPA and the client. last_seq is the number of its newest message.
CREATE TABLE threads (
  case_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  client_user_id uuid NOT NULL,
  last_seq int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX threads_tenant ON threads (tenant_id, client_user_id);

-- Messages are never edited or deleted. They are numbered in the order they were saved, so "read up
-- to here" can never skip one that was saved a moment later.
CREATE TABLE messages (
  id uuid PRIMARY KEY,
  case_id uuid NOT NULL REFERENCES threads (case_id),
  seq int NOT NULL,
  sender_role text NOT NULL CHECK (sender_role IN ('client', 'cpa')),
  sender_user_id uuid NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (case_id, seq)
);

-- How far each person has read in each thread.
CREATE TABLE reads (
  case_id uuid NOT NULL REFERENCES threads (case_id),
  user_id uuid NOT NULL,
  seq int NOT NULL,
  read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (case_id, user_id)
);
