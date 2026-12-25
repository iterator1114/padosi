-- 0022: analytics events from the apps (BE-17, TR-DATA-01 to 04). In the pilot they go straight into
-- Postgres; the same shape moves to the warehouse later. Pseudonymous: no user id, phone or names.

CREATE TABLE analytics_events (
  event_id          uuid PRIMARY KEY,                -- made by the app; a retry is not stored twice
  event_name        text NOT NULL CHECK (event_name ~ '^[a-z][a-z0-9_]{1,63}$'),
  event_ts          timestamptz NOT NULL,            -- when it happened on the device
  received_at       timestamptz NOT NULL DEFAULT now(),
  anon_user_id      text NOT NULL,                   -- hmac of the user id, never the id itself
  nbhd_id           uuid,                            -- the user's verified colony, if any
  platform          text,
  app_version       text,
  locale            text,
  catalogue_version int NOT NULL,
  props             jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX ix_analytics_events_name_ts ON analytics_events (event_name, event_ts);
CREATE INDEX ix_analytics_events_nbhd_ts ON analytics_events (nbhd_id, event_ts) WHERE nbhd_id IS NOT NULL;
CREATE INDEX ix_analytics_events_user_ts ON analytics_events (anon_user_id, event_ts);

-- The app only adds rows. Reading is for the Padosi team (dashboards); nobody edits.
REVOKE UPDATE, DELETE, TRUNCATE ON analytics_events FROM padosi_app;
ALTER TABLE analytics_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY analytics_events_insert ON analytics_events FOR INSERT WITH CHECK (true);
CREATE POLICY analytics_events_staff_read ON analytics_events FOR SELECT USING (app_is_staff());
