-- 0025: analytics events written by the server (BE-17 follow-up), in the same transaction as the
-- action itself: the action saved = the event counted once; rolled back = no event.
-- Runs inside requests of other users (an RWA admin approving a resident), whose row-level security
-- cannot read the resident's consent, so this function checks the consent itself.
CREATE FUNCTION track_server_event(p_name text, p_user uuid, p_anon text, p_nbhd uuid, p_props jsonb,
                                   p_version int) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO analytics_events (event_id, event_name, event_ts, anon_user_id, nbhd_id, platform, locale,
    catalogue_version, props)
  SELECT gen_random_uuid(), p_name, now(), p_anon, p_nbhd, 'server', u.locale, p_version, coalesce(p_props, '{}')
  FROM users u
  WHERE u.id = p_user
    AND EXISTS (SELECT 1 FROM consents c
                WHERE c.user_id = p_user AND c.purpose = 'terms_privacy' AND c.withdrawn_at IS NULL)
$$;
REVOKE ALL ON FUNCTION track_server_event(text, uuid, text, uuid, jsonb, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION track_server_event(text, uuid, text, uuid, jsonb, int) TO padosi_app;
