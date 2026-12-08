-- Optional owned developer fixture layer. Apply as the existing schema
-- owner after lifecycle-v1.sql, never implicitly during app launch.
BEGIN;
CREATE INDEX match_lifecycle_aborted_recent_v1
 ON snake_lab.match_lifecycle_v1(started_at DESC) WHERE state='aborted';

CREATE FUNCTION snake_lab.ops_aborted_recent_v1()
 RETURNS TABLE("serverRestart" integer,"rosterChanged" integer,"complete" boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $diagnostics$
 WITH sample AS MATERIALIZED (
  SELECT abort_reason FROM snake_lab.match_lifecycle_v1
   WHERE state='aborted' AND started_at >= statement_timestamp()-interval '24 hours'
   ORDER BY started_at DESC LIMIT 10001
 )
 SELECT count(*) FILTER(WHERE abort_reason='server_restart')::int,
        count(*) FILTER(WHERE abort_reason='roster_changed')::int,
        count(*)<=10000 FROM sample
$diagnostics$;
REVOKE ALL ON FUNCTION snake_lab.ops_aborted_recent_v1() FROM PUBLIC,snake_runtime;
GRANT EXECUTE ON FUNCTION snake_lab.ops_aborted_recent_v1() TO snake_runtime;
COMMIT;
