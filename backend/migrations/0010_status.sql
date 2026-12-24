-- 0010: Colony Status: power, water, gas, internet and lift, reported by residents
-- (Figma RES-14 status card, RES-19, RWA-08; BE-37, BE-38; rule BR-35).

-- One problem (or "all fine" report) of one kind in a colony. Reports of the same kind merge into the
-- open row. "restored" or "ok" closes it. Every row stops showing 6 hours after its last update.
CREATE TABLE status_updates (
  id               uuid PRIMARY KEY,
  neighbourhood_id uuid NOT NULL REFERENCES neighbourhoods,
  kind             text NOT NULL CHECK (kind IN ('power', 'water', 'gas', 'internet', 'lift', 'other')),
  state            text NOT NULL CHECK (state IN ('ok', 'issue', 'restored')),
  eta              timestamptz,
  note             text CHECK (char_length(note) <= 140),
  created_by       uuid NOT NULL REFERENCES users,
  updated_by       uuid NOT NULL REFERENCES users,
  -- The last update came from an RWA admin: the app shows the "RWA" badge.
  by_rwa           boolean NOT NULL DEFAULT false,
  closed_at        timestamptz,
  expires_at       timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_status_updates_kind ON status_updates (neighbourhood_id, kind, updated_at DESC);
CREATE TRIGGER trg_status_updates_updated BEFORE UPDATE ON status_updates
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Every report, for the 30-day history and the 10-a-day limit.
CREATE TABLE status_events (
  id               uuid PRIMARY KEY,
  status_id        uuid NOT NULL REFERENCES status_updates,
  neighbourhood_id uuid NOT NULL REFERENCES neighbourhoods,
  kind             text NOT NULL,
  state            text NOT NULL,
  user_id          uuid NOT NULL REFERENCES users,
  by_rwa           boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_status_events_nbhd ON status_events (neighbourhood_id, created_at DESC);
CREATE INDEX ix_status_events_user ON status_events (user_id, created_at DESC);

-- "Same problem here": one vote per household (the flat, or the person when there is no flat).
CREATE TABLE status_confirmations (
  status_id        uuid NOT NULL REFERENCES status_updates,
  household_id     uuid NOT NULL,
  user_id          uuid NOT NULL REFERENCES users,
  neighbourhood_id uuid NOT NULL REFERENCES neighbourhoods,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (status_id, household_id)
);

-- Who gets a push when a kind goes down or comes back.
CREATE TABLE status_follows (
  user_id          uuid NOT NULL REFERENCES users,
  neighbourhood_id uuid NOT NULL REFERENCES neighbourhoods,
  kind             text NOT NULL CHECK (kind IN ('power', 'water', 'gas', 'internet', 'lift', 'other')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, neighbourhood_id, kind)
);
CREATE INDEX ix_status_follows_kind ON status_follows (neighbourhood_id, kind);

ALTER TABLE status_updates ENABLE ROW LEVEL SECURITY;
CREATE POLICY status_updates_tenant ON status_updates
  USING (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff())
  WITH CHECK (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff());

ALTER TABLE status_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY status_events_tenant ON status_events
  USING (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff())
  WITH CHECK (user_id = app_user_id() AND neighbourhood_id = ANY (app_nbhd_ids()));

ALTER TABLE status_confirmations ENABLE ROW LEVEL SECURITY;
CREATE POLICY status_confirmations_tenant ON status_confirmations
  USING (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff())
  WITH CHECK (user_id = app_user_id() AND neighbourhood_id = ANY (app_nbhd_ids()));

ALTER TABLE status_follows ENABLE ROW LEVEL SECURITY;
CREATE POLICY status_follows_own ON status_follows
  USING (user_id = app_user_id() OR app_is_staff())
  WITH CHECK (user_id = app_user_id() AND neighbourhood_id = ANY (app_nbhd_ids()));
