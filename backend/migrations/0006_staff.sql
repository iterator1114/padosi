-- 0006: Padosi team (ops) access, for the document queue of colonies whose RWA is not on Padosi
-- (Figma "Padosi document review") and for cleanup jobs.

-- Padosi team members. Added by a migration or `npm run dev:make-ops`, never by the API.
CREATE TABLE staff (
  user_id    uuid PRIMARY KEY REFERENCES users,
  role       text NOT NULL CHECK (role IN ('ops')),
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_at   timestamptz
);
REVOKE INSERT, UPDATE, DELETE ON staff FROM padosi_app;

-- Set per transaction by the API only after it found the user in `staff` (platform/security/staff.ts),
-- and by cleanup jobs. Opens the rows the review queue needs, across colonies.
CREATE OR REPLACE FUNCTION app_is_staff() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.staff', true), '') = 'on'
$$;

-- Extra permissive policies: Postgres ORs them with the existing ones.
CREATE POLICY memberships_staff ON memberships USING (app_is_staff()) WITH CHECK (app_is_staff());
CREATE POLICY units_staff ON units FOR SELECT USING (app_is_staff());
CREATE POLICY vouch_requests_staff ON vouch_requests USING (app_is_staff()) WITH CHECK (app_is_staff());
CREATE POLICY verification_documents_staff ON verification_documents
  USING (app_is_staff()) WITH CHECK (app_is_staff());
CREATE POLICY uploads_staff ON uploads USING (app_is_staff()) WITH CHECK (app_is_staff());
