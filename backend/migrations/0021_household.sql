-- 0021: household members (Figma RES-13 "Add your family", BE-09).
-- A verified owner or tenant invites a family member with a one-time link. The family member opens it,
-- logs in and is added to the same flat at once, verified by the household head ("Household head
-- invite kare"); the RWA does not approve it again.

-- 'household': verified because the head of a verified home added them.
ALTER TABLE memberships DROP CONSTRAINT memberships_verification_method_check;
ALTER TABLE memberships ADD CONSTRAINT memberships_verification_method_check
  CHECK (verification_method IN ('rwa_approval', 'document', 'vouch', 'founding', 'household'));

CREATE TABLE household_invites (
  id               uuid PRIMARY KEY,
  -- The secret in the link: 12 letters/digits without look-alikes. One use only.
  code             text NOT NULL CHECK (code ~ '^[A-Z2-9]{12}$'),
  neighbourhood_id uuid NOT NULL REFERENCES neighbourhoods,
  unit_id          uuid NOT NULL REFERENCES units,
  -- The inviter's verified home; the new member joins the same flat.
  membership_id    uuid NOT NULL REFERENCES memberships,
  invited_by       uuid NOT NULL REFERENCES users,
  -- As the inviter typed it, shown in the list until they join.
  name             text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  relation         text NOT NULL CHECK (relation IN
    ('spouse', 'father', 'mother', 'son', 'daughter', 'brother', 'sister', 'grandparent', 'grandchild', 'other')),
  senior           boolean NOT NULL DEFAULT false,
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'cancelled')),
  expires_at       timestamptz NOT NULL,
  accepted_by      uuid REFERENCES users,
  accepted_membership_id uuid REFERENCES memberships,
  accepted_at      timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_household_invites_code ON household_invites (code);
CREATE INDEX ix_household_invites_unit ON household_invites (unit_id, created_at) WHERE status <> 'cancelled';
CREATE INDEX ix_household_invites_member ON household_invites (accepted_membership_id)
  WHERE accepted_membership_id IS NOT NULL;
CREATE TRIGGER trg_household_invites_updated BEFORE UPDATE ON household_invites
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Read and written inside a transaction scoped to the colony, like memberships.
ALTER TABLE household_invites ENABLE ROW LEVEL SECURITY;
CREATE POLICY household_invites_tenant ON household_invites
  USING (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff())
  WITH CHECK (neighbourhood_id = ANY (app_nbhd_ids()));

-- The person opening a link is not in the colony yet. This tells the API which colony the code is
-- for, and nothing else, so it can scope the transaction to it.
CREATE FUNCTION household_invite_colony(invite_code text) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT neighbourhood_id FROM household_invites WHERE code = upper(invite_code)
$$;
REVOKE ALL ON FUNCTION household_invite_colony(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION household_invite_colony(text) TO padosi_app;
