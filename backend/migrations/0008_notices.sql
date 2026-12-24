-- 0008: RWA notices with read tracking (Figma RWA-06, RWA-07, RES-17, RES-18; BE-31, BE-32).

-- A notice is a draft until it is sent. After that, priority and audience never change (the push
-- already went out); title, message, category, pin and "show until" can still be corrected.
-- audience: all residents, chosen blocks, owners only or tenants only (Figma RWA-06 "Who gets it").
CREATE TABLE notices (
  id                 uuid PRIMARY KEY,
  neighbourhood_id   uuid NOT NULL REFERENCES neighbourhoods,
  author_id          uuid NOT NULL REFERENCES users,
  -- The admin role at the time of writing: "Posted by Secretary".
  author_role        text NOT NULL,
  title              text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  body               text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  priority           text NOT NULL CHECK (priority IN ('normal', 'important', 'urgent')),
  category           text NOT NULL DEFAULT 'general' CHECK (category IN ('general', 'event', 'maintenance')),
  audience_scope     text NOT NULL CHECK (audience_scope IN ('all', 'blocks', 'owners', 'tenants')),
  audience_block_ids uuid[] NOT NULL DEFAULT '{}',
  pinned             boolean NOT NULL DEFAULT false,
  -- [{ upload_id, name, bucket, object_key, content_type, size_bytes }]
  attachments        jsonb NOT NULL DEFAULT '[]',
  status             text NOT NULL CHECK (status IN ('draft', 'published')),
  published_at       timestamptz,
  -- Hidden from the residents' list after this ("Show until"). null = stays.
  expires_at         timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CHECK ((status = 'published') = (published_at IS NOT NULL)),
  CHECK (audience_scope <> 'blocks' OR cardinality(audience_block_ids) > 0)
);
CREATE INDEX ix_notices_feed ON notices (neighbourhood_id, published_at DESC, id DESC)
  WHERE status = 'published' AND deleted_at IS NULL;
CREATE INDEX ix_notices_drafts ON notices (neighbourhood_id, updated_at DESC)
  WHERE status = 'draft' AND deleted_at IS NULL;
CREATE TRIGGER trg_notices_updated BEFORE UPDATE ON notices
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- The homes the notice was sent to, fixed when it is sent: the "of 412 families" in the read report.
CREATE TABLE notice_recipients (
  notice_id        uuid NOT NULL REFERENCES notices,
  neighbourhood_id uuid NOT NULL REFERENCES neighbourhoods,
  unit_id          uuid NOT NULL REFERENCES units,
  block_place_id   uuid REFERENCES places,
  PRIMARY KEY (notice_id, unit_id)
);

-- "Got it". A home counts as read when anyone living there read it.
CREATE TABLE notice_reads (
  notice_id        uuid NOT NULL REFERENCES notices,
  user_id          uuid NOT NULL REFERENCES users,
  neighbourhood_id uuid NOT NULL REFERENCES neighbourhoods,
  -- The reader's home when they read it. null for someone without a flat.
  unit_id          uuid REFERENCES units,
  read_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notice_id, user_id)
);
CREATE INDEX ix_notice_reads_unit ON notice_reads (notice_id, unit_id);

ALTER TABLE notices ENABLE ROW LEVEL SECURITY;
CREATE POLICY notices_tenant ON notices
  USING (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff())
  WITH CHECK (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff());

ALTER TABLE notice_recipients ENABLE ROW LEVEL SECURITY;
CREATE POLICY notice_recipients_tenant ON notice_recipients
  USING (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff())
  WITH CHECK (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff());

ALTER TABLE notice_reads ENABLE ROW LEVEL SECURITY;
CREATE POLICY notice_reads_own_or_tenant ON notice_reads
  USING (user_id = app_user_id() OR neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff())
  WITH CHECK (user_id = app_user_id() OR neighbourhood_id = ANY (app_nbhd_ids()));

-- Files attached to a notice (PDF or photo), uploaded the same way as verification documents.
ALTER TABLE uploads DROP CONSTRAINT uploads_purpose_check;
ALTER TABLE uploads ADD CONSTRAINT uploads_purpose_check
  CHECK (purpose IN ('verification_document', 'notice_attachment'));
