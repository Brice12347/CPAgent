-- One agent turn per case at a time. A lease row replaces a session advisory lock, so a turn does
-- not hold a pool connection while it waits on the model. An expired lease can be taken over.
CREATE TABLE interview_turn_leases (
  case_id uuid PRIMARY KEY,
  token uuid NOT NULL,
  expires_at timestamptz NOT NULL
);
