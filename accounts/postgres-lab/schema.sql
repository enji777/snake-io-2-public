-- Isolated acceptance schema. Not applied by the game server or any deploy.
CREATE SCHEMA snake_lab;
CREATE TABLE snake_lab.players (
 id bigint PRIMARY KEY CHECK(id BETWEEN 1 AND 9007199254740991),
 balance integer NOT NULL CHECK(balance BETWEEN 0 AND 1000000000)
);
CREATE TABLE snake_lab.match_receipts (
 match_id text PRIMARY KEY CHECK(match_id ~ '^[A-Za-z0-9_-]{8,80}$'),
 payload text NOT NULL CHECK(octet_length(payload) BETWEEN 1 AND 16384),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 finish_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 retry_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 attempts integer NOT NULL DEFAULT 0,
 settled_at timestamptz
);
CREATE INDEX match_receipts_waiting ON snake_lab.match_receipts(retry_at,recorded_at,match_id)
 WHERE settled_at IS NULL;
CREATE TABLE snake_lab.match_ledger (
 player_id bigint NOT NULL REFERENCES snake_lab.players(id),
 match_id text NOT NULL REFERENCES snake_lab.match_receipts(match_id),
 coins integer NOT NULL CHECK(coins BETWEEN 1 AND 500),
 seat text, earned_day date NOT NULL DEFAULT ((clock_timestamp() AT TIME ZONE 'UTC')::date),
 PRIMARY KEY(player_id,match_id)
);
CREATE INDEX match_ledger_day ON snake_lab.match_ledger(player_id,earned_day) INCLUDE(coins);
CREATE TABLE snake_lab.match_outcome (
 player_id bigint NOT NULL REFERENCES snake_lab.players(id),
 match_id text NOT NULL REFERENCES snake_lab.match_receipts(match_id),
 seat text,
 coins integer NOT NULL CHECK(coins BETWEEN 0 AND 500),
 reason text NOT NULL CHECK((coins>0 AND reason='paid') OR (coins=0 AND reason='daily_cap')),
 PRIMARY KEY(player_id,match_id)
);
CREATE VIEW snake_lab.match_history AS
 SELECT l.player_id,l.match_id,l.coins,r.finish_at AS recorded_at,l.reason,
        (r.payload::jsonb)->>'arena' AS arena, stat.value->>'rank' AS rank,
        stat.value->>'score' AS score
 FROM (
   SELECT player_id,match_id,coins,seat,reason FROM snake_lab.match_outcome
   UNION ALL
   SELECT old.player_id,old.match_id,old.coins,old.seat,'paid'::text
   FROM snake_lab.match_ledger old WHERE NOT EXISTS(
     SELECT 1 FROM snake_lab.match_outcome x WHERE (x.player_id,x.match_id)=(old.player_id,old.match_id)
   )
 ) l JOIN snake_lab.match_receipts r USING(match_id)
 LEFT JOIN LATERAL (
   SELECT value FROM jsonb_array_elements(r.payload::jsonb->'ranking')
   WHERE value->>'id'=l.seat LIMIT 1
 ) stat ON true
 WHERE r.settled_at IS NOT NULL;

CREATE FUNCTION snake_lab.record_match(p_id text,p_payload text) RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog, snake_lab, pg_temp AS $$
DECLARE prior text; data jsonb; award jsonb; seen bigint[] := '{}'; found_id bigint;
 finish_time timestamptz; seen_seats text[] := '{}'; found_seat text; seen_players text[] := '{}'; stat jsonb;
BEGIN
 data:=p_payload::jsonb;
 IF data ? 'rewardPolicy' THEN
   IF data->>'rewardPolicy' IS DISTINCT FROM 'daily-cap-v1'
       OR jsonb_typeof(data->'finishedAt') IS DISTINCT FROM 'number'
       OR (data->>'finishedAt')::bigint NOT BETWEEN 0 AND 253402300799999 THEN
     RAISE EXCEPTION 'invalid_reward_policy' USING ERRCODE='22023';
   END IF;
   finish_time:=to_timestamp((data->>'finishedAt')::bigint/1000.0);
 ELSIF data ? 'finishedAt' THEN
   RAISE EXCEPTION 'unexpected_finish_time' USING ERRCODE='22023';
 ELSE
   finish_time:=clock_timestamp();
 END IF;
 IF data->>'arena' IS NULL OR data->>'arena' NOT IN ('ice','night')
    OR data->>'cause' IS NULL OR data->>'cause' NOT IN ('time','eliminated')
    OR jsonb_typeof(data->'awards') IS DISTINCT FROM 'array'
    OR jsonb_typeof(data->'ranking') IS DISTINCT FROM 'array' THEN
   RAISE EXCEPTION 'invalid_match_payload' USING ERRCODE='22023';
 END IF;
 IF jsonb_array_length(data->'ranking') NOT BETWEEN 1 AND 8
    OR jsonb_array_length(data->'awards') NOT BETWEEN 1 AND 8 THEN
   RAISE EXCEPTION 'invalid_match_payload' USING ERRCODE='22023';
 END IF;
 FOR stat IN SELECT value FROM jsonb_array_elements(data->'ranking') LOOP
   found_seat:=stat->>'id';
   IF found_seat IS NULL OR found_seat=ANY(seen_players) OR nullif(found_seat,'') IS NULL
      OR stat->>'rank' IS NULL OR (stat->>'rank')::integer NOT BETWEEN 1 AND 8
      OR stat->>'score' IS NULL OR (stat->>'score')::integer<0 THEN
     RAISE EXCEPTION 'invalid_ranking' USING ERRCODE='22023';
   END IF;
   seen_players:=array_append(seen_players,found_seat);
 END LOOP;
 FOR award IN SELECT value FROM jsonb_array_elements(data->'awards') LOOP
   found_id:=(award->>'userId')::bigint; found_seat:=award->>'seat';
   IF found_id IS NULL OR found_id NOT BETWEEN 1 AND 9007199254740991
      OR found_id=ANY(seen) OR award->>'coins' IS NULL
      OR (award->>'coins')::integer NOT BETWEEN 1 AND (CASE WHEN data ? 'rewardPolicy' THEN 10 ELSE 500 END)
      OR (found_seat IS NOT NULL AND (found_seat=ANY(seen_seats) OR NOT (found_seat=ANY(seen_players)))) THEN
     RAISE EXCEPTION 'invalid_match_award' USING ERRCODE='22023';
   END IF;
   seen:=array_append(seen,found_id);
   IF found_seat IS NOT NULL THEN seen_seats:=array_append(seen_seats,found_seat); END IF;
 END LOOP;
 -- Keep canonical text for exact conflict comparison; use JSONB only for queries.
 INSERT INTO match_receipts(match_id,payload,finish_at) VALUES(p_id,p_payload,finish_time)
 ON CONFLICT(match_id) DO NOTHING;
 IF FOUND THEN RETURN true; END IF;
 SELECT r.payload INTO STRICT prior FROM match_receipts r WHERE r.match_id=p_id;
 IF prior IS DISTINCT FROM p_payload THEN
   RAISE EXCEPTION 'match_final_conflict' USING ERRCODE='22023';
 END IF;
 RETURN false;
END
$$;

CREATE FUNCTION snake_lab.settle_match(p_id text) RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog, snake_lab, pg_temp AS $$
DECLARE receipt match_receipts%ROWTYPE; award record; earned date; credited integer; prior bigint; limited boolean;
BEGIN
 SELECT * INTO receipt FROM match_receipts WHERE match_id=p_id FOR UPDATE;
 IF NOT FOUND OR receipt.settled_at IS NOT NULL THEN RETURN false; END IF;
 earned:=(receipt.finish_at AT TIME ZONE 'UTC')::date;
 limited:=receipt.payload::jsonb->>'rewardPolicy'='daily-cap-v1';
 -- Overlapping matches take account locks in the same order, not rank order.
 FOR award IN
   SELECT (value->>'userId')::bigint AS uid,(value->>'coins')::integer AS coins,value->>'seat' AS seat
   FROM jsonb_array_elements(receipt.payload::jsonb->'awards') ORDER BY uid
 LOOP
   PERFORM 1 FROM players WHERE id=award.uid FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'unknown_account' USING ERRCODE='23503'; END IF;
   credited:=award.coins;
   IF limited THEN
     SELECT coalesce(sum(coins),0) INTO prior FROM match_ledger
     WHERE player_id=award.uid AND earned_day=earned;
     credited:=least(credited,greatest(0,50-prior));
   END IF;
   IF credited>0 THEN
     UPDATE players SET balance=balance+credited WHERE id=award.uid;
     INSERT INTO match_ledger(player_id,match_id,coins,seat,earned_day)
     VALUES(award.uid,p_id,credited,award.seat,earned);
   END IF;
   INSERT INTO match_outcome(player_id,match_id,coins,seat,reason)
   VALUES(award.uid,p_id,credited,award.seat,CASE WHEN credited>0 THEN 'paid' ELSE 'daily_cap' END);
 END LOOP;
 UPDATE match_receipts SET settled_at=clock_timestamp() WHERE match_id=p_id;
 RETURN true;
END
$$;

-- A failed business row is delayed; it does not sit ahead of all later results.
CREATE FUNCTION snake_lab.settle_next() RETURNS text
LANGUAGE plpgsql SET search_path = pg_catalog, snake_lab, pg_temp AS $$
DECLARE next_id text; n integer;
BEGIN
 SELECT match_id,attempts INTO next_id,n FROM match_receipts
 WHERE settled_at IS NULL AND retry_at<=clock_timestamp()
 ORDER BY retry_at,recorded_at,match_id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 BEGIN
   PERFORM settle_match(next_id);
   RETURN next_id;
 EXCEPTION WHEN integrity_constraint_violation OR data_exception THEN
   UPDATE match_receipts SET attempts=attempts+1,
     retry_at=clock_timestamp()+make_interval(secs=>least(60,1<<least(6,n)))
   WHERE match_id=next_id;
   RETURN '';
 END;
END
$$;
