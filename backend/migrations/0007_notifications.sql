-- 0007: notifications (in-app inbox, preferences, push delivery) and a faster outbox relay.

-- ---------------------------------------------------------------- outbox wake-up
-- The relay LISTENs on this channel, so a committed event reaches SQS in tens of ms instead of waiting
-- for the next poll. One NOTIFY per statement; Postgres sends it only at COMMIT and merges repeats.
CREATE OR REPLACE FUNCTION outbox_notify() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('outbox_new', '');
  RETURN NULL;
END $$;
CREATE TRIGGER trg_outbox_notify AFTER INSERT ON outbox
  FOR EACH STATEMENT EXECUTE FUNCTION outbox_notify();

-- ---------------------------------------------------------------- push tokens
-- The token stays on the session (engineering.html: no separate table). The hash finds the same phone
-- on another account's session, so a phone never gets a signed-out user's notifications.
ALTER TABLE sessions ADD COLUMN push_provider text CHECK (push_provider IN ('expo'));
ALTER TABLE sessions ADD COLUMN push_token_hash bytea;
CREATE INDEX ix_sessions_push_token_hash ON sessions (push_token_hash) WHERE push_token_hash IS NOT NULL;

-- ---------------------------------------------------------------- inbox
-- One row per user per event. dedupe_key (the queue event id + type) makes a retried event a no-op.
-- push_status: pending → sent | skipped (muted, quiet hours, daily cap, no device) | failed.
CREATE TABLE notifications (
  id          uuid PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users,
  type        text NOT NULL,
  category    text NOT NULL,
  title       text NOT NULL,
  body        text,
  deeplink    text,
  data        jsonb NOT NULL DEFAULT '{}',
  dedupe_key  text NOT NULL,
  push_status text NOT NULL DEFAULT 'pending' CHECK (push_status IN ('pending', 'sent', 'skipped', 'failed')),
  pushed_at   timestamptz,
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ux_notifications_dedupe UNIQUE (user_id, dedupe_key)
);
CREATE INDEX ix_notifications_user_created ON notifications (user_id, id DESC);
CREATE INDEX ix_notifications_user_unread ON notifications (user_id) WHERE read_at IS NULL;
-- Daily push cap for non-safety notifications.
CREATE INDEX ix_notifications_user_pushed ON notifications (user_id, pushed_at) WHERE push_status = 'sent';
-- Cleanup job: inbox keeps 90 days.
CREATE INDEX ix_notifications_created ON notifications (created_at);

-- Missing row = defaults. categories: {"notices": false, …}; a missing key means on.
CREATE TABLE notification_prefs (
  user_id    uuid PRIMARY KEY REFERENCES users,
  categories jsonb NOT NULL DEFAULT '{}',
  quiet_from time NOT NULL DEFAULT '22:00',
  quiet_to   time NOT NULL DEFAULT '07:00',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_notification_prefs_updated BEFORE UPDATE ON notification_prefs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Expo push tickets waiting for their receipt (Expo keeps receipts for 24 hours).
-- A receipt saying DeviceNotRegistered removes the token from the session.
CREATE TABLE push_tickets (
  ticket_id  text PRIMARY KEY,
  session_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_push_tickets_created ON push_tickets (created_at);

-- ---------------------------------------------------------------- row-level security
-- Users see only their own inbox and settings. Workers and jobs write with app.staff = on.
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY notifications_own ON notifications
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
CREATE POLICY notifications_staff ON notifications USING (app_is_staff()) WITH CHECK (app_is_staff());

ALTER TABLE notification_prefs ENABLE ROW LEVEL SECURITY;
CREATE POLICY notification_prefs_own ON notification_prefs
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
CREATE POLICY notification_prefs_staff ON notification_prefs FOR SELECT USING (app_is_staff());

ALTER TABLE push_tickets ENABLE ROW LEVEL SECURITY;
CREATE POLICY push_tickets_staff ON push_tickets USING (app_is_staff()) WITH CHECK (app_is_staff());
