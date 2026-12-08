-- Optional owned PostgreSQL migration. Apply as the existing function/table
-- owner after runtime-grants.sql. Launchers never apply it implicitly.
BEGIN;
ALTER TABLE snake_lab.match_receipts
 ADD COLUMN ops_block_generation bigint NOT NULL DEFAULT 0,
 ADD COLUMN ops_block_reason text,
 ADD CONSTRAINT match_receipts_ops_block_generation CHECK (ops_block_generation >= 0),
 ADD CONSTRAINT match_receipts_ops_block_state CHECK (
  ops_block_reason IS NULL OR
  (ops_block_generation > 0 AND settled_at IS NULL AND
   ops_block_reason IN ('invariant_review','dependency_review'))
 );

-- A receipt under review must not consume the head of the automatic worker queue.
CREATE INDEX match_receipts_ops_actionable_v1
 ON snake_lab.match_receipts(retry_at,recorded_at,match_id)
 WHERE settled_at IS NULL AND ops_block_reason IS NULL;

-- The original canonical wallet/outcome transaction is kept private. The
-- supported direct-by-id call and worker both enforce the new receipt fence.
ALTER FUNCTION snake_lab.settle_match(text) RENAME TO settle_match_owned_core_v1;
REVOKE ALL ON FUNCTION snake_lab.settle_match_owned_core_v1(text) FROM PUBLIC,snake_runtime;

CREATE FUNCTION snake_lab.settle_match(p_id text) RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog, snake_lab, pg_temp AS $$
DECLARE receipt match_receipts%ROWTYPE;
BEGIN
 SELECT * INTO receipt FROM match_receipts WHERE match_id=p_id FOR UPDATE;
 IF NOT FOUND OR receipt.settled_at IS NOT NULL OR receipt.ops_block_reason IS NOT NULL THEN
  RETURN false;
 END IF;
 RETURN settle_match_owned_core_v1(p_id);
END
$$;
REVOKE ALL ON FUNCTION snake_lab.settle_match(text) FROM PUBLIC,snake_runtime;

CREATE OR REPLACE FUNCTION snake_lab.settle_next() RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, snake_lab, pg_temp AS $$
DECLARE next_id text; n integer;
BEGIN
 SELECT match_id,attempts INTO next_id,n FROM match_receipts
 WHERE settled_at IS NULL AND ops_block_reason IS NULL AND retry_at<=clock_timestamp()
 ORDER BY retry_at,recorded_at,match_id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 BEGIN
   IF settle_match(next_id) THEN RETURN next_id; END IF;
   RETURN NULL;
 EXCEPTION WHEN integrity_constraint_violation OR data_exception THEN
   UPDATE match_receipts SET attempts=attempts+1,
     retry_at=clock_timestamp()+make_interval(secs=>least(60,1<<least(6,n)))
   WHERE match_id=next_id;
   RETURN '';
 END;
END
$$;

-- Not a command or a data-write grant. Counts are bounded and omit identifiers.
CREATE FUNCTION snake_lab.ops_explicit_block_counts_v1()
 RETURNS TABLE("dependencyReview" integer,"invariantReview" integer,"complete" boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $read$
 WITH sample AS MATERIALIZED (
  SELECT ops_block_reason AS reason FROM snake_lab.match_receipts
   WHERE settled_at IS NULL AND ops_block_reason IS NOT NULL LIMIT 10001
 )
 SELECT count(*) FILTER(WHERE reason='dependency_review')::int,
        count(*) FILTER(WHERE reason='invariant_review')::int,
        count(*)<=10000 FROM sample
$read$;
REVOKE ALL ON FUNCTION snake_lab.ops_explicit_block_counts_v1() FROM PUBLIC,snake_runtime;
GRANT EXECUTE ON FUNCTION snake_lab.ops_explicit_block_counts_v1() TO snake_runtime;
COMMIT;
