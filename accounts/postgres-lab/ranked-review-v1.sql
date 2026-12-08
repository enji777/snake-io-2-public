-- Optional owner-installed ranked review intake. Install after
-- ranked-ledger-v1.sql. New trustworthy settlement timestamps come from
-- ranked-board-v1.sql; until available, undated receipts fail closed.
BEGIN;

CREATE TABLE snake_lab.ranked_review_ticket_v1(
 account_id bigint NOT NULL REFERENCES snake_lab.account_profile(id) ON DELETE CASCADE,
 match_id text NOT NULL REFERENCES snake_lab.ranked_duel_v1(match_id),
 reason text NOT NULL CHECK(reason IN ('connection','result','conduct')),
 status text NOT NULL DEFAULT 'open' CHECK(status='open'),
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(account_id,match_id)
);

-- Only an existing pair of exact, settled rating revisions can establish
-- eligibility. Read each event's recorded timestamp without assuming the
-- optional board migration is installed; historical NULL/missing dates are
-- not synthesized from the current revision, client clock, or match ID.
CREATE FUNCTION snake_lab._ranked_review_settled_at_v1(p_account bigint,p_match text) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path=pg_catalog,snake_lab,pg_temp AS $$
 SELECT (to_jsonb(e)->>'settled_at')::timestamptz
 FROM snake_lab.ranked_duel_v1 d
 JOIN snake_lab.ranked_event_v1 e ON e.match_id=d.match_id AND e.account_id=p_account AND e.rating_kind='mmr-v1'
 JOIN snake_lab.ranked_event_v1 peer ON peer.match_id=d.match_id AND peer.rating_kind=e.rating_kind
   AND peer.account_id=(CASE WHEN e.account_id=d.account_a THEN d.account_b ELSE d.account_a END)
 WHERE d.match_id=p_match AND d.state='rated' AND d.receipt_digest IS NOT NULL
   AND e.account_id IN (d.account_a,d.account_b)
   AND e.delta=(CASE WHEN e.account_id=d.account_a THEN d.delta_a ELSE -d.delta_a END)
   AND peer.delta=-e.delta
   AND e.revision_after=(CASE WHEN e.account_id=d.account_a THEN d.revision_a ELSE d.revision_b END)+1
   AND peer.revision_after=(CASE WHEN e.account_id=d.account_a THEN d.revision_b ELSE d.revision_a END)+1
   AND e.rating_after=(CASE WHEN e.account_id=d.account_a THEN d.rating_a ELSE d.rating_b END)+e.delta
   AND peer.rating_after=(CASE WHEN e.account_id=d.account_a THEN d.rating_b ELSE d.rating_a END)+peer.delta
   AND to_jsonb(e)->>'settled_at'=to_jsonb(peer)->>'settled_at'
$$;

CREATE FUNCTION snake_lab._ranked_review_ticket_v1(p_account bigint,p_match text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,snake_lab,pg_temp AS $$
 SELECT jsonb_build_object('reason',reason,'status',status,
   'createdAt',floor(extract(epoch FROM created_at)*1000)::bigint)
 FROM snake_lab.ranked_review_ticket_v1 WHERE account_id=p_account AND match_id=p_match
$$;

CREATE FUNCTION snake_lab.read_ranked_review_v1(p_account bigint,p_match text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $$
DECLARE ticket jsonb; settled timestamptz; at timestamptz:=statement_timestamp();
BEGIN
 IF p_account IS NULL OR p_account NOT BETWEEN 1 AND 9007199254740991 OR
    p_match IS NULL OR p_match !~ '^rank_[A-Za-z0-9_-]{8,75}$' THEN
   RAISE EXCEPTION 'invalid_ranked_review' USING ERRCODE='22023';
 END IF;
 ticket:=snake_lab._ranked_review_ticket_v1(p_account,p_match);
 IF ticket IS NOT NULL THEN RETURN jsonb_build_object('canSubmit',false,'ticket',ticket); END IF;
 settled:=snake_lab._ranked_review_settled_at_v1(p_account,p_match);
 RETURN jsonb_build_object('canSubmit',coalesce(settled<=at AND at<settled+interval '24 hours',false),
   'ticket',NULL);
END
$$;

CREATE FUNCTION snake_lab.submit_ranked_review_v1(p_account bigint,p_match text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $$
DECLARE ticket jsonb; settled timestamptz; at timestamptz:=statement_timestamp();
BEGIN
 IF p_account IS NULL OR p_account NOT BETWEEN 1 AND 9007199254740991 OR
    p_match IS NULL OR p_match !~ '^rank_[A-Za-z0-9_-]{8,75}$' OR
    p_reason IS NULL OR p_reason NOT IN ('connection','result','conduct') THEN
   RAISE EXCEPTION 'invalid_ranked_review' USING ERRCODE='22023';
 END IF;
 ticket:=snake_lab._ranked_review_ticket_v1(p_account,p_match);
 IF ticket IS NULL THEN
   settled:=snake_lab._ranked_review_settled_at_v1(p_account,p_match);
   IF settled IS NULL OR settled>at OR at>=settled+interval '24 hours' THEN
     RAISE EXCEPTION 'ranked_review_unavailable' USING ERRCODE='22023';
   END IF;
   INSERT INTO snake_lab.ranked_review_ticket_v1(account_id,match_id,reason,created_at)
   VALUES(p_account,p_match,p_reason,at) ON CONFLICT(account_id,match_id) DO NOTHING;
   -- Reading after the conflict (at normal READ COMMITTED runtime isolation)
   -- also handles two tabs submitting the same reason simultaneously.
   ticket:=snake_lab._ranked_review_ticket_v1(p_account,p_match);
   IF ticket IS NULL THEN RAISE EXCEPTION 'ranked_review_unavailable' USING ERRCODE='22023'; END IF;
 END IF;
 IF ticket->>'reason' IS DISTINCT FROM p_reason THEN
   RAISE EXCEPTION 'ranked_review_conflict' USING ERRCODE='23505';
 END IF;
 RETURN jsonb_build_object('canSubmit',false,'ticket',ticket);
END
$$;

REVOKE ALL ON TABLE snake_lab.ranked_review_ticket_v1 FROM PUBLIC,snake_runtime;
REVOKE ALL ON FUNCTION snake_lab._ranked_review_settled_at_v1(bigint,text),
 snake_lab._ranked_review_ticket_v1(bigint,text), snake_lab.read_ranked_review_v1(bigint,text),
 snake_lab.submit_ranked_review_v1(bigint,text,text) FROM PUBLIC,snake_runtime;
GRANT EXECUTE ON FUNCTION snake_lab.read_ranked_review_v1(bigint,text),
 snake_lab.submit_ranked_review_v1(bigint,text,text) TO snake_runtime;

COMMIT;
