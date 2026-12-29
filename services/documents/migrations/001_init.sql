CREATE TABLE documents (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  case_id uuid NOT NULL,
  media_type text NOT NULL CHECK (media_type IN ('application/pdf', 'image/png', 'image/jpeg')),
  size_bytes int NOT NULL,
  -- Finds the same file sent twice. The file itself is in the file storage, encrypted.
  sha256 bytea NOT NULL,
  status text NOT NULL DEFAULT 'uploaded'
    CHECK (status IN ('uploaded', 'scanning', 'reading', 'needs_review', 'confirmed', 'rejected', 'failed')),
  -- A code such as read_failed or malware, never text from the document.
  reason text,
  scanned_at timestamptz,
  -- Set once the file of a rejected document is gone from the storage.
  file_deleted_at timestamptz,
  attempts int NOT NULL DEFAULT 0,
  -- Held by the worker reading the document. When it expires, another worker takes over.
  lease_token uuid,
  lease_expires_at timestamptz,
  uploaded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX documents_case ON documents (case_id, created_at);
CREATE INDEX documents_waiting ON documents (created_at) WHERE status IN ('uploaded', 'scanning', 'reading');
CREATE INDEX documents_files_to_delete ON documents (updated_at) WHERE status = 'rejected' AND file_deleted_at IS NULL;
-- A rejected file may be sent again.
CREATE UNIQUE INDEX documents_no_duplicates ON documents (case_id, sha256) WHERE status <> 'rejected';

-- One tax form found in a document: a single file can hold several.
CREATE TABLE document_forms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents (id),
  case_id uuid NOT NULL,
  position int NOT NULL,
  kind text NOT NULL CHECK (kind IN ('w2', '1099_int', '1099_div')),
  flags text[] NOT NULL,
  -- Kinds of identifier seen on the form, never their values.
  identifiers_seen text[] NOT NULL,
  decision text CHECK (decision IN ('accepted', 'rejected')),
  -- Where its values went when it was accepted: 0 for income.w2[0].
  item_index int,
  CHECK ((decision IS NOT DISTINCT FROM 'accepted') = (item_index IS NOT NULL)),
  UNIQUE (document_id, position)
);
CREATE INDEX document_forms_accepted ON document_forms (case_id) WHERE decision = 'accepted';

-- One box of a form. Identifiers are dropped before anything is stored here.
CREATE TABLE document_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  form_id uuid NOT NULL REFERENCES document_forms (id) ON DELETE CASCADE,
  position int NOT NULL,
  field text NOT NULL,
  box text NOT NULL,
  page int,
  value jsonb,
  confidence double precision,
  flags text[] NOT NULL,
  status text NOT NULL CHECK (status IN ('open', 'recorded', 'matched', 'conflict', 'rejected', 'missing')),
  CHECK ((value IS NULL) = (status = 'missing')),
  UNIQUE (form_id, position)
);
