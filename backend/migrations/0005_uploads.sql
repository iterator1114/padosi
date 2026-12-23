-- 0005: uploads (files go straight from the app to private R2 storage with a 5-minute link).

-- One row per upload link. The file itself lives in storage under object_key.
-- waiting: link given, not used by anything yet. attached: a request (like a verification document) uses it.
-- deleted: the file was removed from storage (after a decision, or never used).
CREATE TABLE uploads (
  id           uuid PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES users,
  purpose      text NOT NULL CHECK (purpose IN ('verification_document')),
  bucket       text NOT NULL CHECK (bucket IN ('documents')),
  object_key   text NOT NULL UNIQUE,
  content_type text NOT NULL,
  size_bytes   integer NOT NULL CHECK (size_bytes > 0),
  status       text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'attached', 'deleted')),
  attached_at  timestamptz,
  deleted_at   timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_uploads_user_created ON uploads (user_id, created_at);
-- For the cleanup job: links nobody used.
CREATE INDEX ix_uploads_waiting ON uploads (created_at) WHERE status = 'waiting';
CREATE TRIGGER trg_uploads_updated BEFORE UPDATE ON uploads
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE uploads ENABLE ROW LEVEL SECURITY;
CREATE POLICY uploads_own ON uploads
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());

-- Path B of verification: a document that shows the address (Figma RES-08). Reviewed by the RWA admin
-- (Approvals → Proof); the Padosi ops queue comes next. The file is deleted from storage after the decision.
ALTER TABLE memberships DROP CONSTRAINT memberships_requested_method_check;
ALTER TABLE memberships ADD CONSTRAINT memberships_requested_method_check
  CHECK (requested_method IN ('vouch', 'rwa_approval', 'document'));

-- submitted: waiting for a reviewer. approved: verified the person. rejected: "Ask for another document"
-- (the request stays pending). closed: replaced by a newer one, or the request was decided another way.
CREATE TABLE verification_documents (
  id               uuid PRIMARY KEY,
  neighbourhood_id uuid NOT NULL REFERENCES neighbourhoods,
  membership_id    uuid NOT NULL REFERENCES memberships,
  user_id          uuid NOT NULL REFERENCES users,
  upload_id        uuid NOT NULL UNIQUE REFERENCES uploads,
  doc_type         text NOT NULL CHECK (doc_type IN ('electricity_bill', 'rent_agreement', 'id_with_address')),
  bucket           text NOT NULL,
  object_key       text NOT NULL,
  content_type     text NOT NULL,
  size_bytes       integer NOT NULL,
  status           text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'approved', 'rejected', 'closed')),
  reviewed_by_role text CHECK (reviewed_by_role IN ('rwa', 'ops')),
  decided_by       uuid REFERENCES users,
  decided_at       timestamptz,
  reason           text CHECK (char_length(reason) <= 200),
  -- Set once the file is gone from storage. A decided document with this still null is retried by cleanup.
  file_deleted_at  timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- One document waiting per request: a new one replaces the old.
CREATE UNIQUE INDEX ux_verification_documents_open ON verification_documents (membership_id) WHERE status = 'submitted';
CREATE INDEX ix_verification_documents_queue ON verification_documents (neighbourhood_id, created_at) WHERE status = 'submitted';
-- BR-04: rejections per user in the last 30 days.
CREATE INDEX ix_verification_documents_rejected ON verification_documents (user_id, decided_at) WHERE status = 'rejected';
CREATE TRIGGER trg_verification_documents_updated BEFORE UPDATE ON verification_documents
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE verification_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY verification_documents_own_or_tenant ON verification_documents
  USING (user_id = app_user_id() OR neighbourhood_id = ANY (app_nbhd_ids()))
  WITH CHECK (user_id = app_user_id() OR neighbourhood_id = ANY (app_nbhd_ids()));

-- Expiring a request (BR-03) also closes its waiting document. The file stays until cleanup deletes it.
CREATE OR REPLACE FUNCTION expire_pending_memberships(max_age interval) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  WITH expired AS (
    UPDATE memberships SET status = 'expired', ended_at = now()
    WHERE status = 'pending' AND created_at < now() - max_age
    RETURNING id
  ), closed AS (
    UPDATE vouch_requests SET status = 'expired', decided_at = now()
    WHERE status = 'sent' AND membership_id IN (SELECT id FROM expired)
  ), docs AS (
    UPDATE verification_documents SET status = 'closed', decided_at = now()
    WHERE status = 'submitted' AND membership_id IN (SELECT id FROM expired)
  )
  SELECT count(*) INTO n FROM expired;
  RETURN n;
END $$;
