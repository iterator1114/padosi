-- 0017: Padosi team console. Authenticator-app codes for staff (Figma CON-01), user lookup with
-- phone reveal and account actions (CON-10).

-- One authenticator per staff member. The secret is encrypted with the PII key.
-- confirmed_at is null until the first correct code. last_step stops the same code being used twice.
-- Reset ("Lost device?") deletes the row with the owner connection: npm run ops:reset-mfa.
CREATE TABLE staff_mfa (
  user_id      uuid PRIMARY KEY REFERENCES users,
  secret_enc   bytea NOT NULL,
  confirmed_at timestamptz,
  last_step    bigint,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE staff_mfa ENABLE ROW LEVEL SECURITY;
-- Only the staff member themself, and only after the API checked they are on the team.
CREATE POLICY staff_mfa_own ON staff_mfa
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
REVOKE DELETE ON staff_mfa FROM padosi_app;

-- Until when this login passed the authenticator check. Staff routes need it in the future (8 hours).
ALTER TABLE sessions ADD COLUMN mfa_until timestamptz;

-- Why an account is suspended or banned (shown in the console). Until is in users.restricted_until.
ALTER TABLE users ADD COLUMN restricted_reason text CHECK (char_length(restricted_reason) <= 300);

-- Every time a staff member saw a full phone number. Kept for the user's data export.
CREATE TABLE phone_reveals (
  id         uuid PRIMARY KEY,
  staff_id   uuid NOT NULL REFERENCES users,
  user_id    uuid NOT NULL REFERENCES users,
  reason     text NOT NULL CHECK (reason IN ('police', 'callback', 'safety')),
  note       text NOT NULL CHECK (char_length(note) BETWEEN 3 AND 300),
  ip         inet,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_phone_reveals_staff ON phone_reveals (staff_id, created_at);
CREATE INDEX ix_phone_reveals_user ON phone_reveals (user_id, created_at);
ALTER TABLE phone_reveals ENABLE ROW LEVEL SECURITY;
CREATE POLICY phone_reveals_staff ON phone_reveals USING (app_is_staff()) WITH CHECK (app_is_staff());
REVOKE UPDATE, DELETE ON phone_reveals FROM padosi_app;
