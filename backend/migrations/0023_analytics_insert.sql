-- 0023: the app may add analytics rows but not read them, so "skip an event_id already saved"
-- (ON CONFLICT) cannot run under its row-level security. This function does only that insert.
CREATE FUNCTION insert_analytics_events(rows jsonb) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO analytics_events (event_id, event_name, event_ts, anon_user_id, nbhd_id, platform, app_version,
    locale, catalogue_version, props)
  SELECT event_id, event_name, event_ts, anon_user_id, nbhd_id, platform, app_version, locale,
    catalogue_version, coalesce(props, '{}')
  FROM jsonb_to_recordset(rows) AS r(event_id uuid, event_name text, event_ts timestamptz, anon_user_id text,
    nbhd_id uuid, platform text, app_version text, locale text, catalogue_version int, props jsonb)
  ON CONFLICT (event_id) DO NOTHING
$$;
REVOKE ALL ON FUNCTION insert_analytics_events(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION insert_analytics_events(jsonb) TO padosi_app;
