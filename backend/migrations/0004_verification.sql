-- 0004: verifying a join request (Figma RES-07, RES-09, RES-10, RWA-04).
-- Paths in v1: 2 neighbour vouches, or RWA approval. Document upload comes with the uploads module.

-- A request nobody verifies in 30 days expires (BR-03); the user can join again.
ALTER TABLE memberships DROP CONSTRAINT memberships_status_check;
ALTER TABLE memberships ADD CONSTRAINT memberships_status_check
  CHECK (status IN ('pending', 'verified', 'rejected', 'expired', 'ended'));

-- The path the user picked on RES-07. verification_method is the path that actually verified them.
ALTER TABLE memberships ADD COLUMN requested_method text CHECK (requested_method IN ('vouch', 'rwa_approval'));
-- Who approved or rejected (RWA admin), and why it was rejected. Shown to the user.
ALTER TABLE memberships ADD COLUMN decided_by uuid REFERENCES users;
ALTER TABLE memberships ADD COLUMN decision_reason text CHECK (char_length(decision_reason) <= 200);

CREATE INDEX ix_memberships_pending_created ON memberships (created_at) WHERE status = 'pending';

-- BR-02. One row per (request, neighbour). A row is also created when a neighbour vouches from a shared link.
CREATE TABLE vouch_requests (
  id                    uuid PRIMARY KEY,
  neighbourhood_id      uuid NOT NULL REFERENCES neighbourhoods,
  membership_id         uuid NOT NULL REFERENCES memberships,
  requester_user_id     uuid NOT NULL REFERENCES users,
  voucher_user_id       uuid NOT NULL REFERENCES users,
  voucher_membership_id uuid NOT NULL REFERENCES memberships,
  -- Two vouches must come from two different homes.
  voucher_unit_id       uuid REFERENCES units,
  status                text NOT NULL CHECK (status IN ('sent', 'vouched', 'declined', 'expired')),
  decided_at            timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_vouch_requests_pair ON vouch_requests (membership_id, voucher_user_id);
CREATE INDEX ix_vouch_requests_voucher ON vouch_requests (voucher_user_id, status);
CREATE TRIGGER trg_vouch_requests_updated BEFORE UPDATE ON vouch_requests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE vouch_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY vouch_requests_party_or_tenant ON vouch_requests
  USING (
    requester_user_id = app_user_id()
    OR voucher_user_id = app_user_id()
    OR neighbourhood_id = ANY (app_nbhd_ids())
  )
  WITH CHECK (
    requester_user_id = app_user_id()
    OR voucher_user_id = app_user_id()
    OR neighbourhood_id = ANY (app_nbhd_ids())
  );

-- The expiry job works across every colony, which RLS would hide from the app role.
-- This function runs as its owner, does only this one update, and returns how many it expired.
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
  )
  SELECT count(*) INTO n FROM expired;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION expire_pending_memberships(interval) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION expire_pending_memberships(interval) TO padosi_app;
