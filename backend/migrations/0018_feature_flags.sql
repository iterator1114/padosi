-- 0018: feature flags (BE-14, Figma CON-12 "Feature flags"). Each flag has a definition and
-- rules: on or off for the whole country, a city, a cohort of colonies or one colony. The most
-- specific rule wins (colony > cohort > city > country); no rule means off, so a new feature starts
-- off everywhere. Replaces app_config.flags (0015) and country_config.feature_flags (0001).

CREATE TABLE feature_flag_defs (
  key         text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  -- {"en": "...", "hi": "..."}: the grey line under the key in CON-12
  description jsonb NOT NULL,
  -- "cannot be turned off": a safety switch nobody changes from the console
  locked      boolean NOT NULL DEFAULT false,
  created_by  uuid REFERENCES users,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE feature_flags (
  key        text NOT NULL REFERENCES feature_flag_defs,
  scope      text NOT NULL CHECK (scope IN ('country', 'city', 'neighbourhood', 'cohort', 'user')),
  -- country: 'IN' · city: places.id · neighbourhood: neighbourhoods.id · cohort: 'pilot' | 'live'
  scope_id   text NOT NULL,
  enabled    boolean NOT NULL,
  updated_by uuid REFERENCES users,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key, scope, scope_id)
);

-- Backfill the old switches: on/off values become country rules. The console's app_config.flags won
-- over the country defaults, so it goes in last.
INSERT INTO feature_flag_defs (key, description)
SELECT DISTINCT f.key, jsonb_build_object('en', f.key)
FROM (
  SELECT key, value FROM country_config, jsonb_each(feature_flags) WHERE country_code = 'IN'
  UNION ALL
  SELECT key, value FROM app_config, jsonb_each(flags)
) f
WHERE jsonb_typeof(f.value) = 'boolean' AND f.key ~ '^[a-z][a-z0-9_]{1,40}$';

INSERT INTO feature_flags (key, scope, scope_id, enabled)
SELECT key, 'country', 'IN', value::boolean
FROM country_config, jsonb_each(feature_flags)
WHERE country_code = 'IN' AND jsonb_typeof(value) = 'boolean' AND key ~ '^[a-z][a-z0-9_]{1,40}$';

INSERT INTO feature_flags (key, scope, scope_id, enabled)
SELECT key, 'country', 'IN', value::boolean
FROM app_config, jsonb_each(flags)
WHERE jsonb_typeof(value) = 'boolean' AND key ~ '^[a-z][a-z0-9_]{1,40}$'
ON CONFLICT (key, scope, scope_id) DO UPDATE SET enabled = EXCLUDED.enabled;

ALTER TABLE app_config DROP COLUMN flags;
ALTER TABLE country_config DROP COLUMN feature_flags;

-- The flags in Figma CON-12. All off, except the SOS SMS fallback: on for everyone and locked.
INSERT INTO feature_flag_defs (key, description, locked) VALUES
  ('worker_mode', '{"en": "Role choice after OTP + worker tabs", "hi": "OTP के बाद रोल चुनना + वर्कर टैब"}', false),
  ('in_app_bills', '{"en": "UPI bill payment", "hi": "UPI से बिल भरना"}', false),
  ('vehicle_qr', '{"en": "Parking QR stickers", "hi": "पार्किंग QR स्टिकर"}', false),
  ('voice_posts', '{"en": "Voice note in posts", "hi": "पोस्ट में वॉइस नोट"}', false),
  ('sos_sms_fallback', '{"en": "SOS goes by SMS too", "hi": "SOS SMS से भी जाए"}', true)
ON CONFLICT (key) DO UPDATE SET description = EXCLUDED.description, locked = EXCLUDED.locked;

INSERT INTO feature_flags (key, scope, scope_id, enabled) VALUES ('sos_sms_fallback', 'country', 'IN', true)
ON CONFLICT (key, scope, scope_id) DO UPDATE SET enabled = true;

-- Everyone reads (GET /config needs no login); only the Padosi team writes.
ALTER TABLE feature_flag_defs ENABLE ROW LEVEL SECURITY;
CREATE POLICY feature_flag_defs_read ON feature_flag_defs FOR SELECT USING (true);
CREATE POLICY feature_flag_defs_insert ON feature_flag_defs FOR INSERT WITH CHECK (app_is_staff());
REVOKE UPDATE, DELETE ON feature_flag_defs FROM padosi_app;

ALTER TABLE feature_flags ENABLE ROW LEVEL SECURITY;
CREATE POLICY feature_flags_read ON feature_flags FOR SELECT USING (true);
CREATE POLICY feature_flags_insert ON feature_flags FOR INSERT WITH CHECK (app_is_staff());
CREATE POLICY feature_flags_update ON feature_flags FOR UPDATE USING (app_is_staff()) WITH CHECK (app_is_staff());
-- "Remove rule": the colony follows the wider rule again.
CREATE POLICY feature_flags_delete ON feature_flags FOR DELETE USING (app_is_staff());
