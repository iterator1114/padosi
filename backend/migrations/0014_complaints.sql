-- 0014: complaints (F19, Figma RES-32/33/34, RWA-12/13). SM-COMPLAINT, Lean v1 subset:
--   open ──► in_progress ──► resolved ──resident ok / 72 h──► closed
--   resolved / closed (7 days) ──reopen──► in_progress
-- Merge, reject, comments and voice come later, with their designs.

CREATE TABLE tickets (
  id               uuid PRIMARY KEY,
  neighbourhood_id uuid NOT NULL REFERENCES neighbourhoods,
  -- "#214": counts up per colony.
  number           int NOT NULL,
  raised_by        uuid NOT NULL REFERENCES users,
  unit_id          uuid REFERENCES units,
  category         text NOT NULL
                   CHECK (category IN ('water', 'lift', 'electricity', 'garbage', 'parking', 'security', 'other')),
  description      text NOT NULL CHECK (char_length(description) BETWEEN 3 AND 1000),
  location_text    text CHECK (char_length(location_text) <= 100),
  -- public: neighbours see it and can say "Me too". private: only the raiser and the RWA.
  visibility       text NOT NULL CHECK (visibility IN ('public', 'private')),
  priority         text NOT NULL CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  status           text NOT NULL DEFAULT 'open'
                   CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
  -- [{ upload_id, bucket, object_key, content_type, size_bytes }], at most 4
  photos           jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_array_length(photos) <= 4),
  -- Who fixes it, as the RWA typed it: "Ramesh", "Plumber". Not a Padosi user.
  assignee_name    text CHECK (char_length(assignee_name) <= 60),
  assignee_role    text CHECK (char_length(assignee_role) <= 40),
  sla_due_at       timestamptz NOT NULL,
  seen_at          timestamptz,
  resolved_at      timestamptz,
  closed_at        timestamptz,
  escalated_at     timestamptz,
  reopen_count     int NOT NULL DEFAULT 0,
  -- The raiser plus everyone who said "Me too".
  affected_count   int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (neighbourhood_id, number)
);
CREATE INDEX ix_tickets_colony ON tickets (neighbourhood_id, created_at DESC, id DESC);
CREATE INDEX ix_tickets_inbox ON tickets (neighbourhood_id, sla_due_at, id) WHERE status IN ('open', 'in_progress');
CREATE INDEX ix_tickets_raiser ON tickets (raised_by, created_at DESC);
CREATE INDEX ix_tickets_escalate ON tickets (sla_due_at)
  WHERE status IN ('open', 'in_progress') AND escalated_at IS NULL;
CREATE INDEX ix_tickets_autoclose ON tickets (resolved_at) WHERE status = 'resolved';
CREATE TRIGGER trg_tickets_updated BEFORE UPDATE ON tickets FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- The timeline on RES-34 / RWA-13: raised, seen, each RWA update, resolved, reopened, closed, escalated.
CREATE TABLE ticket_events (
  id               uuid PRIMARY KEY,
  ticket_id        uuid NOT NULL REFERENCES tickets,
  neighbourhood_id uuid NOT NULL REFERENCES neighbourhoods,
  kind             text NOT NULL CHECK (kind IN
                   ('raised', 'seen', 'updated', 'resolved', 'reopened', 'confirmed', 'auto_closed', 'escalated')),
  actor_id         uuid REFERENCES users,
  status           text,
  note             text CHECK (char_length(note) <= 300),
  -- "Ramesh · Plumber" when this update changed the assignee.
  assignee         text,
  photos           jsonb NOT NULL DEFAULT '[]',
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_ticket_events_ticket ON ticket_events (ticket_id, created_at, id);

-- "Me too": one per person.
CREATE TABLE ticket_upvotes (
  ticket_id        uuid NOT NULL REFERENCES tickets,
  user_id          uuid NOT NULL REFERENCES users,
  neighbourhood_id uuid NOT NULL REFERENCES neighbourhoods,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ticket_id, user_id)
);

ALTER TABLE tickets ENABLE ROW LEVEL SECURITY;
CREATE POLICY tickets_tenant ON tickets
  USING (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff())
  WITH CHECK (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff());

ALTER TABLE ticket_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY ticket_events_tenant ON ticket_events
  USING (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff())
  WITH CHECK (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff());

ALTER TABLE ticket_upvotes ENABLE ROW LEVEL SECURITY;
CREATE POLICY ticket_upvotes_tenant ON ticket_upvotes
  USING (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff())
  WITH CHECK (user_id = app_user_id() AND neighbourhood_id = ANY (app_nbhd_ids()));

-- Photos on a complaint and the RWA's proof of work.
ALTER TABLE uploads DROP CONSTRAINT uploads_purpose_check;
ALTER TABLE uploads ADD CONSTRAINT uploads_purpose_check
  CHECK (purpose IN ('verification_document', 'notice_attachment', 'post_photo', 'post_voice', 'rwa_claim_proof',
                     'complaint_photo'));
