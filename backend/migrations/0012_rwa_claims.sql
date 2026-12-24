-- 0012: RWA admin claim, reviewed by the Padosi team (Figma RWA-02, CON-05; BE-24; rule BR-05).

-- A resident asks to be an RWA admin of their colony, with proof (committee letter, registration
-- certificate) and/or phone numbers of 2 committee members the team can call.
-- Approved = their home in the colony is verified and gets the position in admin_roles.
-- Two open claims for one colony are both decided by the team; nobody becomes admin on their own (BR-05).
CREATE TABLE rwa_claims (
  id               uuid PRIMARY KEY,
  neighbourhood_id uuid NOT NULL REFERENCES neighbourhoods,
  user_id          uuid NOT NULL REFERENCES users,
  membership_id    uuid NOT NULL REFERENCES memberships,
  position         text NOT NULL CHECK (position IN ('president', 'secretary', 'treasurer', 'committee_member')),
  -- [{ upload_id, bucket, object_key, content_type, size_bytes }], at most 3
  proof            jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_array_length(proof) <= 3),
  -- Committee members' phone numbers, encrypted (base64 of PiiCipher), at most 3
  member_phones_enc jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_array_length(member_phones_enc) <= 3),
  status           text NOT NULL DEFAULT 'pending_ops' CHECK (status IN ('pending_ops', 'approved', 'rejected')),
  reason           text CHECK (char_length(reason) <= 300),
  reviewer_id      uuid REFERENCES users,
  decided_at       timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- One open claim per person per colony.
CREATE UNIQUE INDEX ux_rwa_claims_open ON rwa_claims (user_id, neighbourhood_id) WHERE status = 'pending_ops';
CREATE INDEX ix_rwa_claims_queue ON rwa_claims (status, created_at, id);
CREATE INDEX ix_rwa_claims_nbhd ON rwa_claims (neighbourhood_id) WHERE status = 'pending_ops';
CREATE TRIGGER trg_rwa_claims_updated BEFORE UPDATE ON rwa_claims FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- The claimant sees and files their own; the team sees and decides all.
ALTER TABLE rwa_claims ENABLE ROW LEVEL SECURITY;
CREATE POLICY rwa_claims_read ON rwa_claims FOR SELECT USING (user_id = app_user_id() OR app_is_staff());
CREATE POLICY rwa_claims_insert ON rwa_claims FOR INSERT WITH CHECK (user_id = app_user_id());
CREATE POLICY rwa_claims_update ON rwa_claims FOR UPDATE USING (app_is_staff()) WITH CHECK (app_is_staff());

-- Proof files for a claim.
ALTER TABLE uploads DROP CONSTRAINT uploads_purpose_check;
ALTER TABLE uploads ADD CONSTRAINT uploads_purpose_check
  CHECK (purpose IN ('verification_document', 'notice_attachment', 'post_photo', 'post_voice', 'rwa_claim_proof'));
