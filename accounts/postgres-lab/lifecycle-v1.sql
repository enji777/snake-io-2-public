-- Optional additive native PostgreSQL migration; run as schema owner after
-- schema.sql, account-schema.sql and runtime-grants.sql.
BEGIN;

CREATE TABLE snake_lab.simulation_authority_v1 (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 epoch uuid NOT NULL,
 backend_pid integer NOT NULL
);
CREATE TABLE snake_lab.match_lifecycle_v1 (
 match_id text PRIMARY KEY CHECK(match_id ~ '^[A-Za-z0-9_-]{8,80}$'),
 authority uuid NOT NULL,
 start_payload text NOT NULL CHECK(octet_length(start_payload) BETWEEN 1 AND 16384),
 state text NOT NULL DEFAULT 'started' CHECK(state IN ('started','final','aborted')),
 started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 finish_payload text CHECK(octet_length(finish_payload) BETWEEN 1 AND 16384),
 abort_reason text,
 CHECK ((state='started' AND finish_payload IS NULL AND abort_reason IS NULL) OR
        (state='final' AND finish_payload IS NOT NULL AND abort_reason IS NULL) OR
        (state='aborted' AND finish_payload IS NULL AND abort_reason IS NOT NULL
         AND abort_reason IN ('roster_changed','server_restart')))
);
CREATE INDEX match_lifecycle_unfinished_v1
 ON snake_lab.match_lifecycle_v1(authority) WHERE state='started';
CREATE TABLE snake_lab.match_lifecycle_member_v1 (
 account_id bigint NOT NULL REFERENCES snake_lab.players(id),
 match_id text NOT NULL REFERENCES snake_lab.match_lifecycle_v1(match_id) ON DELETE CASCADE,
 seat text NOT NULL,
 PRIMARY KEY(account_id,match_id),
 UNIQUE(match_id,seat)
);

-- These two fixed lock keys identify this feature within one database.
-- The two-int session-lock key space is separate from the per-match bigint
-- transaction lock used to serialize legacy record and durable start below.
CREATE FUNCTION snake_lab._has_match_authority_lock_v1() RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $$
 SELECT EXISTS(
  SELECT 1 FROM pg_catalog.pg_locks
   WHERE locktype='advisory' AND classid=1511419 AND objid=2705991 AND objsubid=2
     AND database=(SELECT oid FROM pg_catalog.pg_database WHERE datname=current_database())
     AND pid=pg_backend_pid() AND mode='ExclusiveLock' AND granted
 )
$$;

CREATE FUNCTION snake_lab.claim_match_authority_v1(p_epoch uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $$
DECLARE changed integer;
BEGIN
 IF p_epoch IS NULL OR _has_match_authority_lock_v1() OR NOT pg_try_advisory_lock(1511419,2705991) THEN
  RAISE EXCEPTION 'match_authority_in_use' USING ERRCODE='55000';
 END IF;
 BEGIN
  INSERT INTO simulation_authority_v1(singleton,epoch,backend_pid)
   VALUES(true,p_epoch,pg_backend_pid())
   ON CONFLICT(singleton) DO UPDATE SET epoch=excluded.epoch,backend_pid=excluded.backend_pid;
  UPDATE match_lifecycle_v1 SET state='aborted',abort_reason='server_restart' WHERE state='started';
  GET DIAGNOSTICS changed=ROW_COUNT;
  RETURN changed;
 EXCEPTION WHEN OTHERS THEN
  -- Session locks survive transaction rollbacks; explicitly release on a failed claim.
  PERFORM pg_advisory_unlock(1511419,2705991);
  RAISE;
 END;
END $$;

CREATE FUNCTION snake_lab._require_match_authority_v1(p_epoch uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $$
BEGIN
 IF NOT _has_match_authority_lock_v1() OR NOT EXISTS(
  SELECT 1 FROM simulation_authority_v1 WHERE singleton AND epoch=p_epoch AND backend_pid=pg_backend_pid()
 ) THEN RAISE EXCEPTION 'authority_lost' USING ERRCODE='55000'; END IF;
END $$;

ALTER FUNCTION snake_lab.record_match(text,text) RENAME TO _record_receipt_v1;
REVOKE ALL ON FUNCTION snake_lab._record_receipt_v1(text,text) FROM PUBLIC,snake_runtime;

-- Keep the existing API for legacy rounds/imports but never let it bypass a
-- durable match ID. Both legacy insertion and durable start take the same key.
CREATE FUNCTION snake_lab.record_match(p_id text,p_payload text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('snake.lifecycle.'||p_id,0));
 IF EXISTS(SELECT 1 FROM match_lifecycle_v1 WHERE match_id=p_id) THEN
  RAISE EXCEPTION 'durable_match_requires_authority' USING ERRCODE='55000';
 END IF;
 RETURN _record_receipt_v1(p_id,p_payload);
END $$;

CREATE FUNCTION snake_lab.begin_timed_match_v1(p_epoch uuid,p_id text,p_payload text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $$
DECLARE previous text; data jsonb; member jsonb; player bigint;
 seen_accounts bigint[]:='{}'; seen_seats text[]:='{}'; seat_id text;
BEGIN
 PERFORM _require_match_authority_v1(p_epoch);
 IF p_id IS NULL OR p_id !~ '^[A-Za-z0-9_-]{8,80}$' OR p_payload IS NULL
    OR octet_length(p_payload) NOT BETWEEN 1 AND 16384 THEN
  RAISE EXCEPTION 'invalid_start' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('snake.lifecycle.'||p_id,0));
 SELECT start_payload INTO previous FROM match_lifecycle_v1 WHERE match_id=p_id;
 IF FOUND THEN
  IF previous IS DISTINCT FROM p_payload THEN RAISE EXCEPTION 'start_conflict' USING ERRCODE='22023'; END IF;
  RETURN false;
 END IF;
 IF EXISTS(SELECT 1 FROM match_receipts WHERE match_id=p_id) THEN
  RAISE EXCEPTION 'start_conflict' USING ERRCODE='22023';
 END IF;
 data:=p_payload::jsonb;
 IF data->>'matchId' IS DISTINCT FROM p_id OR data->>'owner' IS DISTINCT FROM p_epoch::text
    OR data->>'policy' IS DISTINCT FROM 'daily-cap-v1'
    OR data->>'arena' IS NULL OR data->>'arena' NOT IN ('night','ice')
    OR data->>'room' IS NULL OR data->>'room' !~ '^[A-HJ-NP-Z2-9]{6}$'
    OR data->>'rulesVersion' IS NULL OR data->>'rulesVersion' !~ '^[A-Za-z0-9_-]{8,80}$'
    OR jsonb_typeof(data->'round') IS DISTINCT FROM 'number'
    OR (data->>'round')::bigint NOT BETWEEN 1 AND 9007199254740991
    OR jsonb_typeof(data->'seed') IS DISTINCT FROM 'number'
    OR (data->>'seed')::bigint NOT BETWEEN 0 AND 4294967295
    OR jsonb_typeof(data->'roster') IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'invalid_start' USING ERRCODE='22023';
 END IF;
 IF jsonb_array_length(data->'roster') NOT BETWEEN 1 AND 8 THEN
  RAISE EXCEPTION 'invalid_roster' USING ERRCODE='22023';
 END IF;
 INSERT INTO match_lifecycle_v1(match_id,authority,start_payload) VALUES(p_id,p_epoch,p_payload);
 FOR member IN SELECT value FROM jsonb_array_elements(data->'roster') LOOP
  seat_id:=member->>'seat';
  IF seat_id IS NULL OR seat_id !~ '^[A-Za-z0-9_-]{8,80}$' OR seat_id=ANY(seen_seats)
     OR jsonb_typeof(member->'account') IS NULL OR jsonb_typeof(member->'account') NOT IN ('number','null') THEN
   RAISE EXCEPTION 'invalid_roster' USING ERRCODE='22023';
  END IF;
  seen_seats:=array_append(seen_seats,seat_id);
  IF member->>'account' IS NOT NULL THEN
   player:=(member->>'account')::bigint;
   IF player NOT BETWEEN 1 AND 9007199254740991 OR player=ANY(seen_accounts) THEN
    RAISE EXCEPTION 'invalid_roster' USING ERRCODE='22023';
   END IF;
   seen_accounts:=array_append(seen_accounts,player);
   INSERT INTO match_lifecycle_member_v1(account_id,match_id,seat) VALUES(player,p_id,seat_id);
  END IF;
 END LOOP;
 IF cardinality(seen_accounts)=0 THEN RAISE EXCEPTION 'not_economic' USING ERRCODE='22023'; END IF;
 RETURN true;
END $$;

CREATE FUNCTION snake_lab.abort_timed_start_v1(p_epoch uuid,p_id text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $$
BEGIN
 PERFORM _require_match_authority_v1(p_epoch);
 UPDATE match_lifecycle_v1 SET state='aborted',abort_reason='roster_changed'
 WHERE match_id=p_id AND authority=p_epoch AND state='started';
 RETURN FOUND;
END $$;

CREATE FUNCTION snake_lab.finalize_timed_match_v1(p_epoch uuid,p_id text,p_payload text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $$
DECLARE prior match_lifecycle_v1%ROWTYPE; frozen jsonb; data jsonb;
BEGIN
 PERFORM _require_match_authority_v1(p_epoch);
 SELECT * INTO prior FROM match_lifecycle_v1 WHERE match_id=p_id FOR UPDATE;
 IF NOT FOUND OR prior.authority<>p_epoch OR prior.state='aborted' THEN
  -- A stale match is not proof that the current PostgreSQL session lost ownership.
  RAISE EXCEPTION 'match_not_owned' USING ERRCODE='55000';
 END IF;
 IF prior.state='final' THEN
  IF prior.finish_payload IS DISTINCT FROM p_payload THEN
   RAISE EXCEPTION 'match_final_conflict' USING ERRCODE='22023';
  END IF;
  RETURN false;
 END IF;
 frozen:=prior.start_payload::jsonb; data:=p_payload::jsonb;
 IF data->>'arena' IS DISTINCT FROM frozen->>'arena'
    OR data->>'rewardPolicy' IS DISTINCT FROM frozen->>'policy'
    OR jsonb_typeof(data->'ranking') IS DISTINCT FROM 'array'
    OR jsonb_typeof(data->'awards') IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'final_roster_conflict' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(data->'ranking')<>jsonb_array_length(frozen->'roster')
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(data->'ranking') r
      WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(frozen->'roster') s WHERE s->>'seat'=r->>'id'))
  OR jsonb_array_length(data->'awards')<>(SELECT count(*) FROM match_lifecycle_member_v1 WHERE match_id=p_id)
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(data->'awards') a
      WHERE a->>'coins' IS DISTINCT FROM '10' OR NOT EXISTS(
       SELECT 1 FROM match_lifecycle_member_v1 m WHERE m.match_id=p_id
          AND m.seat=a->>'seat' AND m.account_id::text=a->>'userId'))
 THEN RAISE EXCEPTION 'final_roster_conflict' USING ERRCODE='22023'; END IF;
 -- The established receipt writer now remains private; its existing JSON
 -- validation, duplicate-seat/participant checks and queue semantics still apply.
 IF NOT _record_receipt_v1(p_id,p_payload) THEN
  RAISE EXCEPTION 'match_final_conflict' USING ERRCODE='22023';
 END IF;
 UPDATE match_lifecycle_v1 SET state='final',finish_payload=p_payload WHERE match_id=p_id;
 RETURN true;
END $$;

CREATE FUNCTION snake_lab.recent_timed_matches_v1(p_account bigint,p_attention_only boolean DEFAULT false) RETURNS SETOF jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $$
 SELECT jsonb_strip_nulls(jsonb_build_object(
   'id',m.match_id,'arena',m.start_payload::jsonb->>'arena',
   'startedAt',(extract(epoch FROM m.started_at)*1000)::bigint,
   'round',(m.start_payload::jsonb->>'round')::bigint,
   'state',m.state,'reason',m.abort_reason,
   'score',(seat.result->>'score')::int,'rank',(seat.result->>'rank')::int,
   'players',jsonb_array_length(m.finish_payload::jsonb->'ranking'),
   'cause',m.finish_payload::jsonb->>'cause',
   'payout',CASE
     WHEN award.player_id IS NOT NULL THEN jsonb_build_object('state','applied','coins',award.coins)
     WHEN m.state='final' THEN jsonb_build_object('state','queued')
     ELSE jsonb_build_object('state','none') END
  ))
 FROM match_lifecycle_member_v1 e JOIN match_lifecycle_v1 m USING(match_id)
 LEFT JOIN match_outcome award ON (award.match_id,award.player_id)=(e.match_id,e.account_id)
 LEFT JOIN LATERAL (
   SELECT value AS result FROM jsonb_array_elements(m.finish_payload::jsonb->'ranking')
    WHERE value->>'id'=e.seat LIMIT 1
 ) seat ON true
 WHERE e.account_id=p_account AND (
   NOT coalesce(p_attention_only,false) OR m.state='aborted' OR (m.state='final' AND award.player_id IS NULL)
 ) ORDER BY m.started_at DESC,m.match_id DESC LIMIT 20
$$;

REVOKE ALL ON TABLE snake_lab.simulation_authority_v1,snake_lab.match_lifecycle_v1,snake_lab.match_lifecycle_member_v1 FROM PUBLIC,snake_runtime;
REVOKE ALL ON FUNCTION snake_lab._has_match_authority_lock_v1(),snake_lab._require_match_authority_v1(uuid),
 snake_lab.claim_match_authority_v1(uuid),snake_lab.record_match(text,text),
 snake_lab.begin_timed_match_v1(uuid,text,text),snake_lab.abort_timed_start_v1(uuid,text),
 snake_lab.finalize_timed_match_v1(uuid,text,text),snake_lab.recent_timed_matches_v1(bigint,boolean)
 FROM PUBLIC,snake_runtime;
GRANT EXECUTE ON FUNCTION snake_lab.claim_match_authority_v1(uuid),snake_lab.record_match(text,text),
 snake_lab.begin_timed_match_v1(uuid,text,text),snake_lab.abort_timed_start_v1(uuid,text),
 snake_lab.finalize_timed_match_v1(uuid,text,text),snake_lab.recent_timed_matches_v1(bigint,boolean)
 TO snake_runtime;

COMMIT;
