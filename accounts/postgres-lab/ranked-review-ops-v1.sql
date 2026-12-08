-- Optional operator review workflow. Install after ranked-review-v1.sql as
-- schema owner. Provision a separate NOLOGIN snake_review_operator group
-- and grant it to individually named non-game login roles out of band.
BEGIN;

DO $$
BEGIN
 IF NOT EXISTS (
   SELECT 1 FROM pg_catalog.pg_roles
   WHERE rolname='snake_review_operator' AND NOT (
    rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
 ) THEN RAISE EXCEPTION 'ranked_review_operator_group_required' USING ERRCODE='42501'; END IF;
 IF pg_has_role('snake_runtime','snake_review_operator','MEMBER') OR
    pg_has_role('snake_review_operator','snake_runtime','MEMBER') THEN
   RAISE EXCEPTION 'ranked_review_operator_role_conflict' USING ERRCODE='42501';
 END IF;
END
$$;

-- An opaque UUID is earned by each actual stored intake (including existing
-- open cases) and is never part of the player's projection.
ALTER TABLE snake_lab.ranked_review_ticket_v1
 ADD COLUMN case_id uuid NOT NULL DEFAULT gen_random_uuid(),
 ADD CONSTRAINT ranked_review_case_id_v1 UNIQUE(case_id);
CREATE INDEX ranked_review_case_fifo_v1 ON snake_lab.ranked_review_ticket_v1(created_at,case_id);

-- Append-only through the operator API. A decision does not update the
-- original intake or any game/rating data, and replay cannot change its audit.
CREATE TABLE snake_lab.ranked_review_resolution_v1(
 case_id uuid PRIMARY KEY REFERENCES snake_lab.ranked_review_ticket_v1(case_id) ON DELETE CASCADE,
 decision text NOT NULL CHECK(decision IN ('reviewed_no_change','needs_escalation')),
 resolved_at timestamptz NOT NULL,
 actor name NOT NULL
);

CREATE FUNCTION snake_lab._require_ranked_review_operator_v1() RETURNS void
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,snake_lab,pg_temp AS $$
BEGIN
 -- Check the actual named login, not CURRENT_USER (function owner) or a
 -- SET ROLE target. Even accidentally shared game/admin roles fail closed.
 IF session_user IN ('snake_runtime','snake_review_operator') OR
    NOT pg_has_role(session_user,'snake_review_operator','MEMBER') OR
    pg_has_role(session_user,'snake_runtime','MEMBER') OR
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=session_user AND rolcanlogin AND NOT (
      rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls))
 THEN RAISE EXCEPTION 'ranked_review_operator_required' USING ERRCODE='42501'; END IF;
END
$$;

-- Existing owner-scoped intake reads gain a reviewed projection when this
-- optional migration is installed. No operator data, case ID, or match ID
-- is exposed to the player. Original v1 functions work unchanged without it.
CREATE OR REPLACE FUNCTION snake_lab._ranked_review_ticket_v1(p_account bigint,p_match text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,snake_lab,pg_temp AS $$
 SELECT jsonb_build_object('reason',t.reason,'status',CASE WHEN r.case_id IS NULL THEN 'open' ELSE 'reviewed' END,
   'createdAt',floor(extract(epoch FROM t.created_at)*1000)::bigint)
   || CASE WHEN r.case_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('decision',r.decision,
       'resolvedAt',floor(extract(epoch FROM r.resolved_at)*1000)::bigint) END
 FROM snake_lab.ranked_review_ticket_v1 t
 LEFT JOIN snake_lab.ranked_review_resolution_v1 r USING(case_id)
 WHERE t.account_id=p_account AND t.match_id=p_match
$$;

CREATE FUNCTION snake_lab.list_ranked_review_cases_v1(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $$
DECLARE projection jsonb;
BEGIN
 PERFORM snake_lab._require_ranked_review_operator_v1();
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN
   RAISE EXCEPTION 'invalid_ranked_review_case_limit' USING ERRCODE='22023';
 END IF;
 SELECT jsonb_build_object('rows',coalesce(jsonb_agg(jsonb_build_object(
   'caseId',q.case_id,'matchId',q.match_id,'reason',q.reason,'status','open',
   'createdAt',floor(extract(epoch FROM q.created_at)*1000)::bigint,'decision',NULL,'resolvedAt',NULL)
   ORDER BY q.created_at,q.case_id),'[]'::jsonb)) INTO projection
 FROM (
   SELECT t.case_id,t.match_id,t.reason,t.created_at FROM snake_lab.ranked_review_ticket_v1 t
   WHERE NOT EXISTS (SELECT 1 FROM snake_lab.ranked_review_resolution_v1 r WHERE r.case_id=t.case_id)
   ORDER BY t.created_at,t.case_id LIMIT p_limit
 ) q;
 RETURN projection;
END
$$;

CREATE FUNCTION snake_lab.resolve_ranked_review_case_v1(p_case uuid,p_decision text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $$
DECLARE
 t snake_lab.ranked_review_ticket_v1%ROWTYPE;
 r snake_lab.ranked_review_resolution_v1%ROWTYPE;
 at timestamptz:=statement_timestamp();
BEGIN
 PERFORM snake_lab._require_ranked_review_operator_v1();
 IF p_case IS NULL OR p_decision IS NULL OR p_decision NOT IN ('reviewed_no_change','needs_escalation') THEN
   RAISE EXCEPTION 'invalid_ranked_review_resolution' USING ERRCODE='22023';
 END IF;
 SELECT * INTO t FROM snake_lab.ranked_review_ticket_v1 WHERE case_id=p_case FOR KEY SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ranked_review_case_unavailable' USING ERRCODE='22023'; END IF;

 SELECT * INTO r FROM snake_lab.ranked_review_resolution_v1 WHERE case_id=p_case;
 IF NOT FOUND THEN
   IF at<t.created_at THEN RAISE EXCEPTION 'ranked_review_clock_unavailable' USING ERRCODE='55000'; END IF;
   INSERT INTO snake_lab.ranked_review_resolution_v1(case_id,decision,resolved_at,actor)
   VALUES(p_case,p_decision,at,session_user)
   ON CONFLICT(case_id) DO NOTHING;
   SELECT * INTO STRICT r FROM snake_lab.ranked_review_resolution_v1 WHERE case_id=p_case;
 END IF;
 IF r.decision IS DISTINCT FROM p_decision THEN
   RAISE EXCEPTION 'ranked_review_resolution_conflict' USING ERRCODE='23505';
 END IF;
 RETURN jsonb_build_object('caseId',t.case_id,'matchId',t.match_id,'reason',t.reason,'status','reviewed',
   'createdAt',floor(extract(epoch FROM t.created_at)*1000)::bigint,'decision',r.decision,
   'resolvedAt',floor(extract(epoch FROM r.resolved_at)*1000)::bigint);
END
$$;

REVOKE ALL ON TABLE snake_lab.ranked_review_ticket_v1,snake_lab.ranked_review_resolution_v1
 FROM PUBLIC,snake_runtime,snake_review_operator;
REVOKE ALL ON FUNCTION snake_lab._ranked_review_ticket_v1(bigint,text),
 snake_lab._require_ranked_review_operator_v1(),snake_lab.list_ranked_review_cases_v1(integer),
 snake_lab.resolve_ranked_review_case_v1(uuid,text) FROM PUBLIC,snake_runtime,snake_review_operator;
GRANT USAGE ON SCHEMA snake_lab TO snake_review_operator;
GRANT EXECUTE ON FUNCTION snake_lab.list_ranked_review_cases_v1(integer),
 snake_lab.resolve_ranked_review_case_v1(uuid,text) TO snake_review_operator;

COMMIT;
