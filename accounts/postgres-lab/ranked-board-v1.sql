-- Optional UTF-8/ICU PostgreSQL read-model migration. Install as owner
-- after ranked-ledger-v1.sql. Not a default hosted migration.
BEGIN;

CREATE TABLE snake_lab.ranked_board_alias_v1 (
 account_id bigint PRIMARY KEY REFERENCES snake_lab.account_profile(id) ON DELETE CASCADE,
 display_name text COLLATE pg_catalog."C" NOT NULL CHECK(
  char_length(display_name) BETWEEN 3 AND 24
  AND display_name=normalize(btrim(display_name),NFC)
  AND display_name COLLATE pg_catalog."und-x-icu" !~ '[^[:alpha:][:digit:] _-]'
  AND display_name COLLATE pg_catalog."und-x-icu" ~ '[[:alpha:][:digit:]]'
 ),
 alias_key text COLLATE pg_catalog."C" GENERATED ALWAYS AS (
  lower(display_name COLLATE pg_catalog."und-x-icu")
 ) STORED UNIQUE
);

-- Historic rating events did not record a settlement time. Keep their
-- timestamps null; setting only the future default does not fabricate dates.
-- The ledger's existing named-column INSERT picks up the future default.
ALTER TABLE snake_lab.ranked_event_v1 ADD COLUMN settled_at timestamptz;
ALTER TABLE snake_lab.ranked_event_v1 ALTER COLUMN settled_at SET DEFAULT statement_timestamp();

CREATE INDEX ranked_board_rated_season_v1 ON snake_lab.ranked_duel_v1(season_id,match_id)
 WHERE state='rated';
CREATE INDEX ranked_board_event_match_v1 ON snake_lab.ranked_event_v1(match_id,account_id)
 WHERE rating_kind='mmr-v1';

CREATE FUNCTION snake_lab.read_ranked_board_alias_v1(p_account bigint) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $$
 SELECT jsonb_build_object('alias',a.display_name)
 FROM snake_lab.account_profile p LEFT JOIN snake_lab.ranked_board_alias_v1 a ON a.account_id=p.id
 WHERE p.id=p_account AND p_account BETWEEN 1 AND 9007199254740991
$$;

CREATE FUNCTION snake_lab.set_ranked_board_alias_v1(p_account bigint,p_alias text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $$
DECLARE private_name_key text; normalized text; normalized_key text;
BEGIN
 IF p_account IS NULL OR p_account NOT BETWEEN 1 AND 9007199254740991 THEN
   RAISE EXCEPTION 'invalid_ranked_account' USING ERRCODE='22023';
 END IF;
 SELECT p.name_key INTO private_name_key FROM snake_lab.account_profile p
  WHERE p.id=p_account FOR KEY SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ranked_account_required' USING ERRCODE='22023'; END IF;
 IF p_alias IS NULL THEN
   DELETE FROM snake_lab.ranked_board_alias_v1 WHERE account_id=p_account;
   RETURN jsonb_build_object('alias',NULL);
 END IF;
 IF octet_length(p_alias)>256 THEN RAISE EXCEPTION 'invalid_ranked_alias' USING ERRCODE='22023'; END IF;
 normalized:=normalize(btrim(p_alias),NFC);
 normalized_key:=lower(normalized COLLATE pg_catalog."und-x-icu");
 IF char_length(normalized) NOT BETWEEN 3 AND 24
    OR normalized COLLATE pg_catalog."und-x-icu" ~ '[^[:alpha:][:digit:] _-]'
    OR normalized COLLATE pg_catalog."und-x-icu" !~ '[[:alpha:][:digit:]]'
    OR normalized_key COLLATE pg_catalog."C"=private_name_key COLLATE pg_catalog."C" THEN
   RAISE EXCEPTION 'invalid_ranked_alias' USING ERRCODE='22023';
 END IF;
 -- Do not distinguish another player's private login from a public alias
 -- conflict. Their login stays out of the public leaderboard.
 IF EXISTS (SELECT 1 FROM snake_lab.account_profile p WHERE p.name_key=normalized_key) THEN
   RAISE EXCEPTION 'ranked_alias_unavailable' USING ERRCODE='23505';
 END IF;
 BEGIN
   INSERT INTO snake_lab.ranked_board_alias_v1(account_id,display_name) VALUES(p_account,normalized)
   ON CONFLICT (account_id) DO UPDATE SET display_name=excluded.display_name;
 EXCEPTION WHEN unique_violation THEN
   RAISE EXCEPTION 'ranked_alias_unavailable' USING ERRCODE='23505';
 END;
 RETURN jsonb_build_object('alias',normalized);
END
$$;

CREATE FUNCTION snake_lab.read_ranked_board_v1(p_season text,p_offset integer,p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $$
DECLARE projection jsonb;
BEGIN
 IF p_season IS NULL OR p_season !~ '^[A-Za-z0-9_-]{1,64}$'
    OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 25 THEN
   RAISE EXCEPTION 'invalid_ranked_board_page' USING ERRCODE='22023';
 END IF;
 -- Start only from explicitly public aliases. Rank within the opted-in
 -- eligible population: hidden accounts don't create visible place gaps.
 -- Season attribution comes from the immutable duel start. The latest
 -- matching rating-event revision, not the current global wallet or MMR,
 -- supplies the rating on this season's live board.
 WITH season_events AS (
   SELECT e.account_id,e.rating_after,a.display_name,a.alias_key,e.settled_at,
     count(*) OVER (PARTITION BY e.account_id) AS played,
     row_number() OVER (PARTITION BY e.account_id ORDER BY e.revision_after DESC) AS newest
   FROM snake_lab.ranked_duel_v1 d
   JOIN snake_lab.ranked_event_v1 e ON e.match_id=d.match_id AND e.rating_kind='mmr-v1'
   JOIN snake_lab.ranked_board_alias_v1 a ON a.account_id=e.account_id
   JOIN snake_lab.ranked_event_v1 peer ON peer.match_id=d.match_id AND peer.rating_kind=e.rating_kind
     AND peer.account_id=(CASE WHEN e.account_id=d.account_a THEN d.account_b ELSE d.account_a END)
   WHERE d.season_id=p_season AND d.state='rated' AND d.receipt_digest IS NOT NULL
     -- Registration is deliberately not changed by this migration. If a
     -- later registration takes an existing alias as its login, suppress
     -- that alias here; the old owner can still see/change their saved alias.
     AND NOT EXISTS (SELECT 1 FROM snake_lab.account_profile p WHERE p.name_key=a.alias_key)
     AND e.account_id IN (d.account_a,d.account_b)
     AND e.delta=(CASE WHEN e.account_id=d.account_a THEN d.delta_a ELSE -d.delta_a END)
     AND peer.delta=-e.delta
     AND e.revision_after=(CASE WHEN e.account_id=d.account_a THEN d.revision_a ELSE d.revision_b END)+1
     AND peer.revision_after=(CASE WHEN e.account_id=d.account_a THEN d.revision_b ELSE d.revision_a END)+1
     AND e.rating_after=(CASE WHEN e.account_id=d.account_a THEN d.rating_a ELSE d.rating_b END)+e.delta
     AND peer.rating_after=(CASE WHEN e.account_id=d.account_a THEN d.rating_b ELSE d.rating_a END)+peer.delta
 ), ordered AS (
   SELECT display_name,rating_after,settled_at,played,
     rank() OVER (ORDER BY rating_after DESC) AS place,
     row_number() OVER (ORDER BY rating_after DESC,alias_key COLLATE pg_catalog."C",account_id) AS position
   FROM season_events
   WHERE newest=1 AND played>=10
 ), page AS (
   SELECT * FROM ordered ORDER BY position OFFSET p_offset LIMIT (p_limit+1)
 )
 SELECT jsonb_build_object(
   'rows',coalesce(jsonb_agg(jsonb_build_object('place',place,'displayName',display_name,
    'rating',rating_after,'played',played,'updatedAt',floor(extract(epoch FROM settled_at)*1000)::bigint)
    ORDER BY position) FILTER (WHERE position<=p_offset+p_limit),'[]'::jsonb),
   'nextOffset',CASE WHEN count(*)>p_limit AND p_offset+p_limit<=1000 THEN p_offset+p_limit ELSE NULL END
 ) INTO projection FROM page;
 RETURN projection;
END
$$;

REVOKE ALL ON TABLE snake_lab.ranked_board_alias_v1 FROM PUBLIC,snake_runtime;
REVOKE ALL ON FUNCTION snake_lab.read_ranked_board_alias_v1(bigint),
 snake_lab.set_ranked_board_alias_v1(bigint,text),snake_lab.read_ranked_board_v1(text,integer,integer)
 FROM PUBLIC,snake_runtime;
GRANT EXECUTE ON FUNCTION snake_lab.read_ranked_board_alias_v1(bigint),
 snake_lab.set_ranked_board_alias_v1(bigint,text),snake_lab.read_ranked_board_v1(text,integer,integer)
 TO snake_runtime;

COMMIT;
