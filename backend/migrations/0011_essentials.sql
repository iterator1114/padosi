-- 0011: Essentials card and timings board (Figma RES-20, RES-19, RWA-08; BE-39; rule BR-35).

-- The colony's phone numbers. No row = the default national numbers. Once an RWA admin saves the
-- list, this row is the whole list, defaults included (edited or removed).
-- items: [{ id, key (default number it came from, or null), category, name (null = default name), phone }]
CREATE TABLE colony_essentials (
  neighbourhood_id uuid PRIMARY KEY REFERENCES neighbourhoods,
  items            jsonb NOT NULL DEFAULT '[]',
  updated_by       uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_colony_essentials_updated BEFORE UPDATE ON colony_essentials
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Water, garbage van, milk: set by the RWA admin.
-- items: [{ id, label, time ('06:30'), days ([] = every day, else 'mon'..'sun') }]
CREATE TABLE colony_timings (
  neighbourhood_id uuid PRIMARY KEY REFERENCES neighbourhoods,
  items            jsonb NOT NULL DEFAULT '[]',
  updated_by       uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_colony_timings_updated BEFORE UPDATE ON colony_timings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- "Remind me": a push 30 minutes before a timing.
CREATE TABLE timing_reminders (
  user_id          uuid NOT NULL REFERENCES users,
  neighbourhood_id uuid NOT NULL REFERENCES neighbourhoods,
  timing_id        uuid NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, timing_id)
);
CREATE INDEX ix_timing_reminders_timing ON timing_reminders (timing_id);

ALTER TABLE colony_essentials ENABLE ROW LEVEL SECURITY;
CREATE POLICY colony_essentials_tenant ON colony_essentials
  USING (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff())
  WITH CHECK (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff());

ALTER TABLE colony_timings ENABLE ROW LEVEL SECURITY;
CREATE POLICY colony_timings_tenant ON colony_timings
  USING (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff())
  WITH CHECK (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff());

ALTER TABLE timing_reminders ENABLE ROW LEVEL SECURITY;
CREATE POLICY timing_reminders_own ON timing_reminders
  USING (user_id = app_user_id() OR app_is_staff())
  WITH CHECK (user_id = app_user_id() AND neighbourhood_id = ANY (app_nbhd_ids()));
