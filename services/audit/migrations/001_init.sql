CREATE TABLE audit_events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id uuid NOT NULL UNIQUE,
  occurred_at timestamptz NOT NULL,
  tenant_id uuid,
  actor_type text NOT NULL CHECK (actor_type IN ('user', 'service')),
  actor_id text NOT NULL,
  action text NOT NULL,
  subject_type text,
  subject_id text,
  case_id uuid,
  metadata jsonb NOT NULL DEFAULT '{}',
  -- Each event's hash covers the previous event's hash, so editing or removing any event
  -- breaks the chain from that point on.
  prev_hash text NOT NULL,
  hash text NOT NULL
);

CREATE INDEX audit_events_tenant_case ON audit_events (tenant_id, case_id, seq DESC);
CREATE INDEX audit_events_tenant ON audit_events (tenant_id, seq DESC);

-- The log is append-only, even for the service's own database user.
CREATE FUNCTION audit_events_reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only';
END;
$$;

CREATE TRIGGER audit_events_no_update_delete
  BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION audit_events_reject_change();

CREATE TRIGGER audit_events_no_truncate
  BEFORE TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION audit_events_reject_change();
