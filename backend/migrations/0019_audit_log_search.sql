-- 0019: audit log search (BE-13, Figma CON-13 "Audit log": append-only, cannot be edited or deleted).

-- A naming bug wrote "rejectd" for rejected memberships and documents. Fixed before the log is locked.
UPDATE audit_log SET action = 'membership.rejected' WHERE action = 'membership.rejectd';
UPDATE audit_log SET action = 'document.rejected' WHERE action = 'document.rejectd';

-- Append-only: the app may add rows and the Padosi team may read them. Nobody edits or deletes.
REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM padosi_app;
-- Partitions are reached through audit_log only.
REVOKE ALL ON audit_log_default FROM padosi_app;

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY audit_log_insert ON audit_log FOR INSERT WITH CHECK (true);
CREATE POLICY audit_log_staff_read ON audit_log FOR SELECT USING (app_is_staff());

-- Search: newest first, by who and by what.
CREATE INDEX ix_audit_log_at ON audit_log (at DESC, id DESC);
CREATE INDEX ix_audit_log_actor ON audit_log (actor_id, at DESC);
CREATE INDEX ix_audit_log_target ON audit_log (target_id, at DESC);
CREATE INDEX ix_audit_log_action ON audit_log (action text_pattern_ops, at DESC);

-- "Post p_55a1 · Shanti Nagar", "Complaint #214 · Shanti Nagar": the colony (and complaint number) of
-- content that RLS keeps inside its colony. Only for the Padosi team, and nothing else of the content.
CREATE FUNCTION audit_target_colonies(p_ids uuid[])
RETURNS TABLE (id uuid, neighbourhood_id uuid, number int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT x.id, x.neighbourhood_id, x.number FROM (
    SELECT id, neighbourhood_id, NULL::int AS number FROM posts WHERE id = ANY (p_ids)
    UNION ALL SELECT id, neighbourhood_id, NULL FROM post_comments WHERE id = ANY (p_ids)
    UNION ALL SELECT id, neighbourhood_id, NULL FROM notices WHERE id = ANY (p_ids)
    UNION ALL SELECT id, neighbourhood_id, number FROM tickets WHERE id = ANY (p_ids)
  ) x
  WHERE app_is_staff();
$$;
REVOKE ALL ON FUNCTION audit_target_colonies(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION audit_target_colonies(uuid[]) TO padosi_app;
