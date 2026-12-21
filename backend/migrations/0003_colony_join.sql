-- 0003: joining a colony (RES-05 colony not found, RES-06 address + consent).

-- When the user agreed to share the address with the RWA.
ALTER TABLE memberships ADD COLUMN consent_at timestamptz;

-- One home at a time. Also stops two quick taps from creating two requests.
CREATE UNIQUE INDEX ux_memberships_one_open ON memberships (user_id) WHERE status IN ('pending', 'verified');

CREATE TABLE founding_requests (
  id             uuid PRIMARY KEY,
  user_id        uuid NOT NULL REFERENCES users,
  name           text NOT NULL CHECK (char_length(name) <= 100),
  city           text NOT NULL CHECK (char_length(city) <= 60),
  pincode        char(6) NOT NULL,
  requester_role text NOT NULL CHECK (requester_role IN ('resident', 'rwa_member')),
  status         text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'done', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_founding_requests_open ON founding_requests (user_id, pincode, lower(name)) WHERE status = 'new';
CREATE INDEX ix_founding_requests_status ON founding_requests (status, created_at);
CREATE TRIGGER trg_founding_requests_updated BEFORE UPDATE ON founding_requests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE founding_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY founding_requests_own ON founding_requests
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
