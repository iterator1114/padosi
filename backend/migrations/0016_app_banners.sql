-- 0016: incident banners as their own rows (Figma CON-14 "App banner & broadcast"): who sees it,
-- when it hides, whether RWA admins were told, and the history. Replaces app_config.banner (0015).

ALTER TABLE app_config DROP COLUMN banner;

CREATE TABLE app_banners (
  id               uuid PRIMARY KEY,
  severity         text NOT NULL CHECK (severity IN ('info', 'warning', 'outage')),
  text             jsonb NOT NULL,
  -- null = every colony
  neighbourhood_id uuid REFERENCES neighbourhoods,
  hide_at          timestamptz NOT NULL,
  notify_rwa       boolean NOT NULL DEFAULT false,
  created_by       uuid NOT NULL REFERENCES users,
  created_at       timestamptz NOT NULL DEFAULT now(),
  -- Taken down before hide_at.
  ended_at         timestamptz,
  ended_by         uuid REFERENCES users,
  CHECK (hide_at > created_at)
);
CREATE INDEX ix_app_banners_live ON app_banners (hide_at) WHERE ended_at IS NULL;
CREATE INDEX ix_app_banners_recent ON app_banners (created_at DESC);

-- Everyone reads (GET /config needs no login); only the Padosi team writes.
ALTER TABLE app_banners ENABLE ROW LEVEL SECURITY;
CREATE POLICY app_banners_read ON app_banners FOR SELECT USING (true);
CREATE POLICY app_banners_insert ON app_banners FOR INSERT WITH CHECK (app_is_staff());
CREATE POLICY app_banners_update ON app_banners FOR UPDATE USING (app_is_staff()) WITH CHECK (app_is_staff());
REVOKE DELETE ON app_banners FROM padosi_app;
