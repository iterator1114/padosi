-- 0001: extensions, helpers, identity + colony core, platform tables, RLS, grants.
-- Source: engineering.html TRD §02 (Database Schema). Forward-only: never edit after it is applied.

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- The API connects as padosi_app: no table ownership, no BYPASSRLS. Terraform sets its password in AWS.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'padosi_app') THEN
    CREATE ROLE padosi_app NOLOGIN;
  END IF;
END $$;

-- ---------------------------------------------------------------- helpers
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END $$;

-- Read by RLS policies; set per transaction by the API (platform/db/tx.ts, SET LOCAL).
CREATE OR REPLACE FUNCTION app_user_id() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.user_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION app_nbhd_ids() RETURNS uuid[] LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('app.nbhd_ids', true), '')::uuid[], '{}'::uuid[])
$$;

-- ---------------------------------------------------------------- geography
CREATE TABLE country_config (
  country_code      char(2) PRIMARY KEY,
  default_locale    text NOT NULL,
  currency          char(3) NOT NULL,
  timezone          text NOT NULL,
  hierarchy         jsonb NOT NULL,
  phone_rules       jsonb NOT NULL,
  emergency_numbers jsonb NOT NULL,
  kyc_providers     text[] NOT NULL,
  payment_providers text[] NOT NULL,
  data_region       text NOT NULL,
  feature_flags     jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE places (
  id           uuid PRIMARY KEY,
  country_code char(2) NOT NULL REFERENCES country_config,
  parent_id    uuid REFERENCES places,
  level        text NOT NULL CHECK (level IN ('city', 'area', 'neighbourhood', 'block')),
  name         jsonb NOT NULL,
  geom         geometry(MultiPolygon, 4326),
  centroid     geometry(Point, 4326),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_places_parent ON places (parent_id);
CREATE INDEX ix_places_geom ON places USING gist (geom);
CREATE INDEX ix_places_name_trgm ON places USING gin ((name::text) gin_trgm_ops);

-- ---------------------------------------------------------------- colony
CREATE TABLE neighbourhoods (
  id               uuid PRIMARY KEY,
  place_id         uuid NOT NULL UNIQUE REFERENCES places,
  status           text NOT NULL CHECK (status IN ('setup', 'pilot', 'live', 'paused')),
  kind             text NOT NULL CHECK (kind IN ('gated', 'open')),
  rwa_org_id       uuid,
  plan             text NOT NULL DEFAULT 'basic' CHECK (plan IN ('basic', 'pro', 'enterprise')),
  plan_trial_until date,
  area_nbhd_ids    uuid[] NOT NULL DEFAULT '{}',
  settings         jsonb NOT NULL DEFAULT '{}',
  launched_at      timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE units (
  id               uuid PRIMARY KEY,
  neighbourhood_id uuid NOT NULL REFERENCES neighbourhoods,
  block_place_id   uuid REFERENCES places,
  label            text NOT NULL,
  type             text NOT NULL CHECK (type IN ('flat', 'house', 'shop', 'plot')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ux_units_nbhd_label UNIQUE (neighbourhood_id, label)
);

-- ---------------------------------------------------------------- identity
CREATE TABLE users (
  id               uuid PRIMARY KEY,
  phone_hash       bytea NOT NULL,
  phone_enc        bytea NOT NULL,
  country_code     char(2) NOT NULL,
  name             text,
  locale           text NOT NULL DEFAULT 'hi-IN',
  photo_key        text,
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'restricted', 'banned', 'deleting')),
  roles            text[] NOT NULL DEFAULT '{}' CHECK (roles <@ ARRAY['resident', 'worker']::text[]),
  active_mode      text CHECK (active_mode IN ('resident', 'worker')),
  restricted_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz
);
CREATE UNIQUE INDEX ux_users_phone_hash ON users (phone_hash) WHERE deleted_at IS NULL;

CREATE TABLE sessions (
  id             uuid PRIMARY KEY,
  user_id        uuid NOT NULL REFERENCES users,
  device_id      text NOT NULL,
  platform       text NOT NULL CHECK (platform IN ('android', 'ios', 'web')),
  app_version    text,
  model          text,
  refresh_hash   bytea NOT NULL,
  family_id      uuid NOT NULL,
  ver            integer NOT NULL DEFAULT 1,
  push_token_enc bytea,
  last_seen_at   timestamptz,
  expires_at     timestamptz NOT NULL,
  revoked_at     timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_sessions_user_active ON sessions (user_id) WHERE revoked_at IS NULL;

CREATE TABLE memberships (
  id                  uuid PRIMARY KEY,
  user_id             uuid NOT NULL REFERENCES users,
  neighbourhood_id    uuid NOT NULL REFERENCES neighbourhoods,
  unit_id             uuid REFERENCES units,
  role                text NOT NULL CHECK (role IN ('owner', 'tenant', 'family')),
  admin_roles         text[] NOT NULL DEFAULT '{}',
  status              text NOT NULL CHECK (status IN ('pending', 'verified', 'rejected', 'ended')),
  verification_method text CHECK (verification_method IN ('rwa_approval', 'document', 'vouch', 'founding')),
  verified_at         timestamptz,
  ended_at            timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_memberships_user ON memberships (user_id);
CREATE INDEX ix_memberships_nbhd_status ON memberships (neighbourhood_id, status);
CREATE UNIQUE INDEX ux_memberships_open ON memberships (user_id, unit_id) WHERE status IN ('pending', 'verified');

-- ---------------------------------------------------------------- platform
CREATE TABLE outbox (
  id           bigserial PRIMARY KEY,
  topic        text NOT NULL,
  key          text NOT NULL,
  payload      jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX ix_outbox_unpublished ON outbox (id) WHERE published_at IS NULL;

-- TR-API-04. scope = user id, or "ip:<addr>" for public endpoints (login).
CREATE TABLE idempotency_keys (
  scope           text NOT NULL,
  key             uuid NOT NULL,
  request_hash    bytea NOT NULL,
  status          text NOT NULL CHECK (status IN ('processing', 'done')),
  response_status integer,
  response_body   jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, key)
);
CREATE INDEX ix_idempotency_created ON idempotency_keys (created_at);

-- Queue consumers record handled events here (SQS can deliver twice).
CREATE TABLE processed_events (
  consumer     text NOT NULL,
  event_id     text NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer, event_id)
);

-- Append-only. Monthly partitions are added by the 'audit-log-partitions' job; DEFAULT catches the rest.
CREATE TABLE audit_log (
  id          uuid NOT NULL,
  actor_id    uuid,
  actor_type  text NOT NULL CHECK (actor_type IN ('user', 'admin', 'system')),
  action      text NOT NULL,
  target_type text,
  target_id   uuid,
  before      jsonb,
  after       jsonb,
  reason      text,
  ip          inet,
  at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id, at)
) PARTITION BY RANGE (at);
CREATE TABLE audit_log_default PARTITION OF audit_log DEFAULT;

-- ---------------------------------------------------------------- updated_at triggers
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['country_config', 'places', 'neighbourhoods', 'units', 'users', 'sessions', 'memberships'] LOOP
    EXECUTE format('CREATE TRIGGER trg_%1$s_updated BEFORE UPDATE ON %1$I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- row-level security (TR-DB-03)
-- Second line of defence: even a query without a neighbourhood filter cannot read another colony.
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY memberships_self_or_tenant ON memberships
  USING (user_id = app_user_id() OR neighbourhood_id = ANY (app_nbhd_ids()))
  WITH CHECK (user_id = app_user_id() OR neighbourhood_id = ANY (app_nbhd_ids()));

ALTER TABLE units ENABLE ROW LEVEL SECURITY;
-- Members see their colony's units; anyone sees the unit of their own membership (pending join).
CREATE POLICY units_tenant ON units
  USING (
    neighbourhood_id = ANY (app_nbhd_ids())
    OR EXISTS (SELECT 1 FROM memberships m WHERE m.unit_id = units.id AND m.user_id = app_user_id())
  )
  WITH CHECK (neighbourhood_id = ANY (app_nbhd_ids()));

-- ---------------------------------------------------------------- grants
GRANT USAGE ON SCHEMA public TO padosi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO padosi_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO padosi_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO padosi_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO padosi_app;
REVOKE UPDATE, DELETE ON audit_log, audit_log_default FROM padosi_app;
-- Reference data is managed by migrations and the internal console, not the app.
REVOKE INSERT, UPDATE, DELETE ON country_config FROM padosi_app;
