-- 0015: app config (BE-14), legal pages (BE-44) and consents (BE-10).
-- Figma: RES-02 "By continuing, you agree to our Terms and Privacy Policy", RES-26 Guidelines / Privacy /
-- Terms + Grievance Officer, RES-27a Update required, RES-46 Consent history.

-- ---------------------------------------------------------------- app config
-- One row. The Padosi team edits it from the console; the app reads it on every start (GET /config).
CREATE TABLE app_config (
  id                    boolean PRIMARY KEY DEFAULT true CHECK (id),
  min_supported_version text NOT NULL DEFAULT '1.0.0' CHECK (min_supported_version ~ '^\d+\.\d+\.\d+$'),
  recommended_version   text NOT NULL DEFAULT '1.0.0' CHECK (recommended_version ~ '^\d+\.\d+\.\d+$'),
  -- RES-27a: {"size_mb": 20, "whats_new": [{"en": "...", "hi": "..."}]}
  update_info           jsonb NOT NULL DEFAULT '{"size_mb": null, "whats_new": []}',
  flags                 jsonb NOT NULL DEFAULT '{}',
  -- {"text": {"en": "...", "hi": "..."}, "severity": "info|warn|critical"}; null = no banner
  banner                jsonb,
  -- RES-26: {"name": "...", "email": "...", "reply_days": 7}; null until the team sets it
  grievance             jsonb,
  updated_by            uuid REFERENCES users,
  updated_at            timestamptz NOT NULL DEFAULT now()
);
INSERT INTO app_config (id) VALUES (true);

-- ---------------------------------------------------------------- legal pages
-- Every publish is a new version; nothing is edited in place, so a consent can point at what was shown.
CREATE TABLE legal_pages (
  id           uuid PRIMARY KEY,
  page         text NOT NULL CHECK (page IN ('guidelines', 'privacy', 'terms')),
  version      int NOT NULL CHECK (version > 0),
  title        jsonb NOT NULL,
  body         jsonb NOT NULL,
  note         text CHECK (char_length(note) <= 200),
  published_by uuid NOT NULL REFERENCES users,
  published_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (page, version)
);

-- ---------------------------------------------------------------- consents
-- A log: a grant is a row, a withdrawal closes it. Never deleted while the account lives.
CREATE TABLE consents (
  id             uuid PRIMARY KEY,
  user_id        uuid NOT NULL REFERENCES users,
  purpose        text NOT NULL CHECK (purpose IN ('terms_privacy', 'sos_location', 'whatsapp_updates')),
  notice_version text NOT NULL CHECK (char_length(notice_version) BETWEEN 1 AND 20),
  given_at       timestamptz NOT NULL DEFAULT now(),
  withdrawn_at   timestamptz
);
CREATE INDEX ix_consents_user ON consents (user_id, purpose, given_at DESC);
-- At most one live grant per purpose.
CREATE UNIQUE INDEX ux_consents_live ON consents (user_id, purpose) WHERE withdrawn_at IS NULL;

-- ---------------------------------------------------------------- row-level security
-- Config and legal pages: anyone reads, only the Padosi team (app.staff = on) writes.
ALTER TABLE app_config ENABLE ROW LEVEL SECURITY;
CREATE POLICY app_config_read ON app_config FOR SELECT USING (true);
CREATE POLICY app_config_staff ON app_config FOR UPDATE USING (app_is_staff()) WITH CHECK (app_is_staff());
REVOKE INSERT, DELETE ON app_config FROM padosi_app;

ALTER TABLE legal_pages ENABLE ROW LEVEL SECURITY;
CREATE POLICY legal_pages_read ON legal_pages FOR SELECT USING (true);
CREATE POLICY legal_pages_staff ON legal_pages FOR INSERT WITH CHECK (app_is_staff());
REVOKE UPDATE, DELETE ON legal_pages FROM padosi_app;

ALTER TABLE consents ENABLE ROW LEVEL SECURITY;
CREATE POLICY consents_own ON consents
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
CREATE POLICY consents_staff ON consents FOR SELECT USING (app_is_staff());
REVOKE DELETE ON consents FROM padosi_app;
