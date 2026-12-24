-- 0009: colony feed with comments and reactions, reports and blocking
-- (Figma RES-14, RES-15, RES-16, RES-25; BE-27, BE-28, BE-29, BE-30, BE-100).

-- A post by a verified resident, seen by the verified residents of the same colony.
-- status: active, hidden (by moderation, kept for review) or removed (deleted by the author or a moderator).
CREATE TABLE posts (
  id               uuid PRIMARY KEY,
  neighbourhood_id uuid NOT NULL REFERENCES neighbourhoods,
  author_id        uuid NOT NULL REFERENCES users,
  category         text NOT NULL CHECK (category IN ('question', 'info', 'recommendation', 'general')),
  body             text NOT NULL DEFAULT '' CHECK (char_length(body) <= 500),
  -- [{ upload_id, bucket, object_key, content_type, size_bytes }], at most 4 photos
  media            jsonb NOT NULL DEFAULT '[]',
  -- { upload_id, bucket, object_key, content_type, size_bytes } or null
  voice            jsonb,
  helpful_count    int NOT NULL DEFAULT 0,
  thanks_count     int NOT NULL DEFAULT 0,
  comment_count    int NOT NULL DEFAULT 0,
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'hidden', 'removed')),
  edited_at        timestamptz,
  removed_by       uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (body <> '' OR jsonb_array_length(media) > 0 OR voice IS NOT NULL),
  CHECK (jsonb_array_length(media) <= 4)
);
CREATE INDEX ix_posts_feed ON posts (neighbourhood_id, created_at DESC, id DESC) WHERE status = 'active';
CREATE INDEX ix_posts_author ON posts (author_id, created_at DESC);
CREATE TRIGGER trg_posts_updated BEFORE UPDATE ON posts FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Replies under a post. parent_id points to a top-level comment: replies go one level deep.
CREATE TABLE post_comments (
  id               uuid PRIMARY KEY,
  post_id          uuid NOT NULL REFERENCES posts,
  neighbourhood_id uuid NOT NULL REFERENCES neighbourhoods,
  author_id        uuid NOT NULL REFERENCES users,
  parent_id        uuid REFERENCES post_comments,
  body             text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 500),
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'hidden', 'removed')),
  removed_by       uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_post_comments_post ON post_comments (post_id, created_at, id);
CREATE INDEX ix_post_comments_author ON post_comments (author_id, created_at DESC);
CREATE TRIGGER trg_post_comments_updated BEFORE UPDATE ON post_comments
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- "Helpful" or "Thanks": one per person per post.
CREATE TABLE post_reactions (
  post_id          uuid NOT NULL REFERENCES posts,
  user_id          uuid NOT NULL REFERENCES users,
  neighbourhood_id uuid NOT NULL REFERENCES neighbourhoods,
  type             text NOT NULL CHECK (type IN ('helpful', 'thanks')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);

-- Blocking hides both people's posts and comments from each other.
CREATE TABLE user_blocks (
  blocker_id uuid NOT NULL REFERENCES users,
  blocked_id uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
CREATE INDEX ix_user_blocks_blocked ON user_blocks (blocked_id);

-- One open review per reported thing; every report of it joins that review.
CREATE TABLE moderation_items (
  id               uuid PRIMARY KEY,
  content_type     text NOT NULL CHECK (content_type IN ('post', 'comment', 'user')),
  content_id       uuid NOT NULL,
  neighbourhood_id uuid REFERENCES neighbourhoods,
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  -- The most serious reason reported so far, which sets due_at.
  top_reason       text NOT NULL CHECK (top_reason IN ('spam', 'abuse', 'privacy', 'fake', 'safety', 'other')),
  report_count     int NOT NULL DEFAULT 0,
  due_at           timestamptz NOT NULL,
  decision         text,
  resolved_by      uuid REFERENCES users,
  resolved_at      timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_moderation_open ON moderation_items (content_type, content_id) WHERE status = 'open';
CREATE INDEX ix_moderation_queue ON moderation_items (due_at) WHERE status = 'open';
CREATE TRIGGER trg_moderation_items_updated BEFORE UPDATE ON moderation_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE reports (
  id                 uuid PRIMARY KEY,
  reporter_id        uuid NOT NULL REFERENCES users,
  content_type       text NOT NULL CHECK (content_type IN ('post', 'comment', 'user')),
  content_id         uuid NOT NULL,
  neighbourhood_id   uuid REFERENCES neighbourhoods,
  reason             text NOT NULL CHECK (reason IN ('spam', 'abuse', 'privacy', 'fake', 'safety', 'other')),
  note               text CHECK (char_length(note) <= 500),
  moderation_item_id uuid NOT NULL REFERENCES moderation_items,
  created_at         timestamptz NOT NULL DEFAULT now()
);
-- Reporting the same thing again is the same report.
CREATE UNIQUE INDEX ux_reports_once ON reports (reporter_id, content_type, content_id);

ALTER TABLE posts ENABLE ROW LEVEL SECURITY;
CREATE POLICY posts_tenant ON posts
  USING (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff())
  WITH CHECK (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff());

ALTER TABLE post_comments ENABLE ROW LEVEL SECURITY;
CREATE POLICY post_comments_tenant ON post_comments
  USING (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff())
  WITH CHECK (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff());

ALTER TABLE post_reactions ENABLE ROW LEVEL SECURITY;
CREATE POLICY post_reactions_tenant ON post_reactions
  USING (neighbourhood_id = ANY (app_nbhd_ids()) OR app_is_staff())
  WITH CHECK (user_id = app_user_id() AND neighbourhood_id = ANY (app_nbhd_ids()));

-- Both sides see the row (the feed hides both ways); only the blocker can add or remove it.
ALTER TABLE user_blocks ENABLE ROW LEVEL SECURITY;
CREATE POLICY user_blocks_read ON user_blocks FOR SELECT
  USING (blocker_id = app_user_id() OR blocked_id = app_user_id() OR app_is_staff());
CREATE POLICY user_blocks_write ON user_blocks FOR INSERT WITH CHECK (blocker_id = app_user_id());
CREATE POLICY user_blocks_delete ON user_blocks FOR DELETE USING (blocker_id = app_user_id());

-- Reports are written in staff mode by the service; a reporter may read their own.
ALTER TABLE reports ENABLE ROW LEVEL SECURITY;
CREATE POLICY reports_own_or_staff ON reports
  USING (reporter_id = app_user_id() OR app_is_staff())
  WITH CHECK (app_is_staff());

ALTER TABLE moderation_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY moderation_items_staff ON moderation_items USING (app_is_staff()) WITH CHECK (app_is_staff());

-- Photos and voice notes on posts.
ALTER TABLE uploads DROP CONSTRAINT uploads_purpose_check;
ALTER TABLE uploads ADD CONSTRAINT uploads_purpose_check
  CHECK (purpose IN ('verification_document', 'notice_attachment', 'post_photo', 'post_voice'));
