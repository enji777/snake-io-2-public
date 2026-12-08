-- Optional native lab only. Run as owner after lifecycle-v1.sql. Not in
-- default hosted migrations. SQL functions have no access path from HTTP.
BEGIN;

CREATE TABLE snake_lab.ranked_rating_v1(
 account_id bigint PRIMARY KEY REFERENCES snake_lab.account_profile(id),
 rating integer NOT NULL DEFAULT 1000 CHECK(rating BETWEEN -1000000000 AND 1000000000),
 revision bigint NOT NULL DEFAULT 0 CHECK(revision BETWEEN 0 AND 9007199254740991)
);
CREATE TABLE snake_lab.ranked_duel_v1(
 match_id text PRIMARY KEY CHECK(match_id ~ '^rank_[A-Za-z0-9_-]{8,75}$'),
 season_id text NOT NULL CHECK(season_id ~ '^[A-Za-z0-9_-]{1,64}$'),
 epoch uuid NOT NULL,
 account_a bigint NOT NULL REFERENCES snake_lab.ranked_rating_v1(account_id),
 account_b bigint NOT NULL REFERENCES snake_lab.ranked_rating_v1(account_id),
 rating_a integer NOT NULL,rating_b integer NOT NULL,
 revision_a bigint NOT NULL,revision_b bigint NOT NULL,
 state text NOT NULL DEFAULT 'started' CHECK(state IN ('started','rated','void','aborted')),
 cause text,
 winner bigint,
 receipt_digest text CHECK(receipt_digest ~ '^[0-9a-f]{64}$'),
 delta_a integer CHECK(delta_a BETWEEN -24 AND 24),
 CHECK(account_a BETWEEN 1 AND 9007199254740991 AND account_b BETWEEN 1 AND 9007199254740991 AND account_a<account_b),
 CHECK(winner IS NULL OR winner IN (account_a,account_b)),
 CHECK ((state='started' AND cause IS NULL AND winner IS NULL AND delta_a IS NULL AND receipt_digest IS NULL) OR
        (state='rated' AND cause IS NOT NULL AND delta_a IS NOT NULL AND receipt_digest IS NOT NULL) OR
        (state='void' AND cause IS NOT DISTINCT FROM 'double_disconnect_void' AND winner IS NULL AND delta_a IS NULL AND receipt_digest IS NOT NULL) OR
        (state='aborted' AND cause IS NOT DISTINCT FROM 'technical_abort' AND winner IS NULL AND delta_a IS NULL))
);
CREATE TABLE snake_lab.ranked_active_v1(
 account_id bigint PRIMARY KEY REFERENCES snake_lab.ranked_rating_v1(account_id),
 match_id text NOT NULL REFERENCES snake_lab.ranked_duel_v1(match_id)
);
CREATE INDEX ranked_active_match_v1 ON snake_lab.ranked_active_v1(match_id);
CREATE INDEX ranked_duel_started_v1 ON snake_lab.ranked_duel_v1(epoch) WHERE state='started';
CREATE TABLE snake_lab.ranked_event_v1 (
 match_id text NOT NULL REFERENCES snake_lab.ranked_duel_v1(match_id),
 account_id bigint NOT NULL REFERENCES snake_lab.ranked_rating_v1(account_id),
 rating_kind text NOT NULL DEFAULT 'mmr-v1' CHECK(rating_kind='mmr-v1'),
 delta integer NOT NULL CHECK(delta BETWEEN -24 AND 24),
 rating_after integer NOT NULL,
 revision_after bigint NOT NULL,
 PRIMARY KEY(account_id,match_id,rating_kind),
 UNIQUE(account_id,revision_after,rating_kind)
);

-- SQL and the JS policy treat the smaller account ID as A. JSON numerics
-- stay in the safe JS range; the on-disk ratings are never individually clamped.
CREATE FUNCTION snake_lab._ranked_duel_view_v1(p_id text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,snake_lab,pg_temp AS $$
 SELECT jsonb_build_object('matchId',match_id,'seasonId',season_id,'ownerEpoch',epoch,'state',state,
   'cause',cause,'winnerAccountId',winner,'receiptDigest',receipt_digest,
   'players',jsonb_build_array(
     jsonb_build_object('accountId',account_a,'rating',rating_a,'revision',revision_a,'delta',delta_a),
     jsonb_build_object('accountId',account_b,'rating',rating_b,'revision',revision_b,'delta',-delta_a)))
 FROM ranked_duel_v1 WHERE match_id=p_id
$$;

CREATE FUNCTION snake_lab.begin_ranked_duel_v1(p_epoch uuid,p_id text,p_season text,p_x bigint,p_y bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $$
DECLARE a bigint; b bigint; v ranked_duel_v1%ROWTYPE; ra ranked_rating_v1%ROWTYPE; rb ranked_rating_v1%ROWTYPE;
BEGIN
 PERFORM _require_match_authority_v1(p_epoch);
 IF p_id IS NULL OR p_id !~ '^rank_[A-Za-z0-9_-]{8,75}$' OR p_season IS NULL OR p_season !~ '^[A-Za-z0-9_-]{1,64}$'
    OR p_x IS NULL OR p_y IS NULL OR p_x=p_y
    OR p_x NOT BETWEEN 1 AND 9007199254740991 OR p_y NOT BETWEEN 1 AND 9007199254740991 THEN
   RAISE EXCEPTION 'invalid_ranked_start' USING ERRCODE='22023';
 END IF;
 a:=least(p_x,p_y); b:=greatest(p_x,p_y);
 SELECT * INTO v FROM ranked_duel_v1 WHERE match_id=p_id FOR UPDATE;
 IF FOUND THEN
   IF (v.epoch,v.season_id,v.account_a,v.account_b) IS DISTINCT FROM (p_epoch,p_season,a,b) THEN
     RAISE EXCEPTION 'ranked_start_conflict' USING ERRCODE='55000';
   END IF;
   RETURN _ranked_duel_view_v1(p_id);
 END IF;
 IF (SELECT count(*) FROM account_profile WHERE id IN (a,b))<>2 THEN
   RAISE EXCEPTION 'ranked_account_required' USING ERRCODE='22023';
 END IF;
 IF EXISTS(SELECT 1 FROM ranked_active_v1 WHERE account_id IN (a,b)) THEN
   RAISE EXCEPTION 'ranked_account_busy' USING ERRCODE='55000';
 END IF;
 INSERT INTO ranked_rating_v1(account_id) VALUES(a),(b) ON CONFLICT DO NOTHING;
 SELECT * INTO STRICT ra FROM ranked_rating_v1 WHERE account_id=a FOR UPDATE;
 SELECT * INTO STRICT rb FROM ranked_rating_v1 WHERE account_id=b FOR UPDATE;
 INSERT INTO ranked_duel_v1(match_id,season_id,epoch,account_a,account_b,rating_a,rating_b,revision_a,revision_b)
 VALUES(p_id,p_season,p_epoch,a,b,ra.rating,rb.rating,ra.revision,rb.revision);
 INSERT INTO ranked_active_v1(account_id,match_id) VALUES(a,p_id),(b,p_id);
 RETURN _ranked_duel_view_v1(p_id);
END $$;

CREATE FUNCTION snake_lab.settle_ranked_duel_v1(p_epoch uuid,p_id text,p_kind text,p_cause text,p_winner bigint,p_digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $$
DECLARE v ranked_duel_v1%ROWTYPE; score numeric; exponent numeric; expected numeric; d integer; changed integer;
BEGIN
 PERFORM _require_match_authority_v1(p_epoch);
 IF p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' OR p_kind IS NULL OR p_kind NOT IN ('rated','void','aborted') OR p_cause IS NULL THEN
   RAISE EXCEPTION 'invalid_ranked_receipt' USING ERRCODE='22023';
 END IF;
 SELECT * INTO v FROM ranked_duel_v1 WHERE match_id=p_id FOR UPDATE;
 IF NOT FOUND OR v.epoch<>p_epoch THEN
   RAISE EXCEPTION 'ranked_start_missing_or_stale' USING ERRCODE='55000';
 END IF;
 IF p_winner IS NOT NULL AND p_winner NOT IN (v.account_a,v.account_b) THEN
   RAISE EXCEPTION 'invalid_ranked_receipt' USING ERRCODE='22023';
 END IF;
 IF NOT ((p_kind='rated' AND (
      (p_cause='simultaneous_death' AND p_winner IS NULL) OR p_cause='time' OR
      (p_cause IN ('eliminated','forfeit_leave','forfeit_disconnect') AND p_winner IS NOT NULL))) OR
   (p_kind='void' AND p_cause='double_disconnect_void' AND p_winner IS NULL) OR
   (p_kind='aborted' AND p_cause='technical_abort' AND p_winner IS NULL)) THEN
   RAISE EXCEPTION 'invalid_ranked_receipt' USING ERRCODE='22023';
 END IF;
 IF v.state<>'started' THEN
   IF (v.state,v.cause,v.winner,v.receipt_digest) IS DISTINCT FROM (p_kind,p_cause,p_winner,p_digest) THEN
     RAISE EXCEPTION 'ranked_receipt_conflict' USING ERRCODE='55000';
   END IF;
   RETURN _ranked_duel_view_v1(p_id);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM ranked_active_v1 WHERE account_id=v.account_a AND match_id=p_id) OR
    NOT EXISTS(SELECT 1 FROM ranked_active_v1 WHERE account_id=v.account_b AND match_id=p_id) THEN
   RAISE EXCEPTION 'ranked_reservation_lost' USING ERRCODE='55000';
 END IF;
 IF p_kind='rated' THEN
   score:=CASE WHEN p_winner IS NULL THEN 0.5 WHEN p_winner=v.account_a THEN 1 ELSE 0 END;
   exponent:=(v.rating_b::numeric-v.rating_a::numeric)/400;
   -- Opponent differences above forty powers of ten cannot move a K24
   -- integer result. This bounds exponentiation, not either player's MMR.
   expected:=CASE WHEN exponent>40 THEN 0 WHEN exponent< -40 THEN 1 ELSE 1/(1+power(10::numeric,exponent)) END;
   d:=floor(24*(score-expected)+0.5)::integer;
   UPDATE ranked_rating_v1 SET rating=v.rating_a+d,revision=v.revision_a+1
    WHERE account_id=v.account_a AND rating=v.rating_a AND revision=v.revision_a;
   GET DIAGNOSTICS changed=ROW_COUNT;
   IF changed<>1 THEN RAISE EXCEPTION 'ranked_revision_changed' USING ERRCODE='55000'; END IF;
   UPDATE ranked_rating_v1 SET rating=v.rating_b-d,revision=v.revision_b+1
    WHERE account_id=v.account_b AND rating=v.rating_b AND revision=v.revision_b;
   GET DIAGNOSTICS changed=ROW_COUNT;
   IF changed<>1 THEN RAISE EXCEPTION 'ranked_revision_changed' USING ERRCODE='55000'; END IF;
   INSERT INTO ranked_event_v1(match_id,account_id,delta,rating_after,revision_after)
   VALUES(p_id,v.account_a,d,v.rating_a+d,v.revision_a+1),(p_id,v.account_b,-d,v.rating_b-d,v.revision_b+1);
 END IF;
 UPDATE ranked_duel_v1 SET state=p_kind,cause=p_cause,winner=p_winner,receipt_digest=p_digest,delta_a=d
   WHERE match_id=p_id;
 DELETE FROM ranked_active_v1 WHERE match_id=p_id;
 RETURN _ranked_duel_view_v1(p_id);
END $$;

CREATE FUNCTION snake_lab.recover_ranked_duels_v1(p_epoch uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $$
DECLARE changed integer;
BEGIN
 PERFORM _require_match_authority_v1(p_epoch);
 WITH abandoned AS (
   UPDATE ranked_duel_v1 SET state='aborted',cause='technical_abort'
    WHERE state='started' AND epoch<>p_epoch RETURNING match_id
 ), released AS (
   DELETE FROM ranked_active_v1 r USING abandoned a WHERE r.match_id=a.match_id RETURNING r.account_id
 )
 SELECT count(*)::integer INTO changed FROM abandoned;
 RETURN changed;
END $$;

CREATE FUNCTION snake_lab.read_ranked_duel_v1(p_epoch uuid,p_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $$
BEGIN
 PERFORM _require_match_authority_v1(p_epoch);
 RETURN _ranked_duel_view_v1(p_id);
END $$;

REVOKE ALL ON TABLE snake_lab.ranked_rating_v1,snake_lab.ranked_duel_v1,snake_lab.ranked_active_v1,
  snake_lab.ranked_event_v1 FROM PUBLIC,snake_runtime;
REVOKE ALL ON FUNCTION snake_lab._ranked_duel_view_v1(text), snake_lab.begin_ranked_duel_v1(uuid,text,text,bigint,bigint),
  snake_lab.settle_ranked_duel_v1(uuid,text,text,text,bigint,text),snake_lab.recover_ranked_duels_v1(uuid),
  snake_lab.read_ranked_duel_v1(uuid,text) FROM PUBLIC,snake_runtime;
GRANT EXECUTE ON FUNCTION snake_lab.begin_ranked_duel_v1(uuid,text,text,bigint,bigint),
  snake_lab.settle_ranked_duel_v1(uuid,text,text,text,bigint,text),snake_lab.recover_ranked_duels_v1(uuid),
  snake_lab.read_ranked_duel_v1(uuid,text) TO snake_runtime;

COMMIT;
