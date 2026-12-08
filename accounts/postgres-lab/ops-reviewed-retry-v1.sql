-- Optional owned PostgreSQL rehearsal. Apply after the receipt fence as a
-- database provisioner; never installed by a launcher. Do not mount to HTTP.
-- Prerequisites: separate NOLOGIN NOINHERIT roles snake_ops_retry_owner
-- and snake_ops_retry_caller, no membership of snake_runtime in either.
BEGIN;
CREATE TABLE snake_lab.ops_retry_actor_v1(
 actor name PRIMARY KEY,
 enabled boolean NOT NULL DEFAULT false
);
CREATE TABLE snake_lab.ops_retry_clearance_v1(
 match_id text NOT NULL REFERENCES snake_lab.match_receipts(match_id),
 generation bigint NOT NULL CHECK (generation>0),
 expires_at timestamptz NOT NULL,
 PRIMARY KEY(match_id,generation)
);
CREATE TABLE snake_lab.ops_retry_audit_v1(
 actor name NOT NULL,
 operation_id uuid NOT NULL,
 match_id text NOT NULL,
 generation bigint NOT NULL,
 accepted_at timestamptz NOT NULL,
 PRIMARY KEY(actor,operation_id),
 UNIQUE(match_id,generation),
 FOREIGN KEY(match_id,generation) REFERENCES snake_lab.ops_retry_clearance_v1(match_id,generation)
);
REVOKE ALL ON snake_lab.ops_retry_actor_v1,snake_lab.ops_retry_clearance_v1,snake_lab.ops_retry_audit_v1
 FROM PUBLIC,snake_runtime,snake_ops_retry_caller;
GRANT USAGE ON SCHEMA snake_lab TO snake_ops_retry_owner,snake_ops_retry_caller;
GRANT SELECT(actor,enabled), UPDATE(enabled) ON snake_lab.ops_retry_actor_v1 TO snake_ops_retry_owner;
GRANT SELECT(match_id,generation,expires_at), UPDATE(expires_at)
 ON snake_lab.ops_retry_clearance_v1 TO snake_ops_retry_owner;
GRANT SELECT, INSERT ON snake_lab.ops_retry_audit_v1 TO snake_ops_retry_owner;
GRANT SELECT(match_id,retry_at,settled_at,ops_block_generation,ops_block_reason),
 UPDATE(retry_at,ops_block_reason) ON snake_lab.match_receipts TO snake_ops_retry_owner;

CREATE FUNCTION snake_lab.ops_retry_reviewed_v1(p_operation uuid,p_match text,p_generation bigint)
 RETURNS timestamptz LANGUAGE plpgsql VOLATILE SECURITY DEFINER
 SET search_path=pg_catalog,snake_lab,pg_temp AS $cmd$
DECLARE
 v_actor name:=session_user;
 v_enabled boolean;
 v_old record;
 v_clearance timestamptz;
 v_now timestamptz;
BEGIN
 IF p_operation IS NULL OR p_match IS NULL OR p_match !~ '^[A-Za-z0-9_-]{8,80}$' OR
    NOT coalesce(p_generation BETWEEN 1 AND 9007199254740991,false) THEN RETURN NULL; END IF;
 SELECT enabled INTO v_enabled FROM ops_retry_actor_v1 WHERE actor=v_actor FOR UPDATE;
 IF v_enabled IS DISTINCT FROM true THEN RETURN NULL; END IF;
 SELECT match_id,generation,accepted_at INTO v_old
 FROM ops_retry_audit_v1 WHERE actor=v_actor AND operation_id=p_operation;
 IF FOUND THEN
  IF v_old.match_id=p_match AND v_old.generation=p_generation THEN RETURN v_old.accepted_at; END IF;
  RETURN NULL;
 END IF;
 -- Review clearance is administered by the provisioner, independent of the
 -- caller. No clearances are available for invariant violations in this command.
 SELECT expires_at INTO v_clearance FROM ops_retry_clearance_v1
 WHERE match_id=p_match AND generation=p_generation FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM match_receipts WHERE match_id=p_match AND ops_block_generation=p_generation
   AND ops_block_reason='dependency_review' AND settled_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT clock_timestamp() INTO v_now;
 IF v_clearance<=v_now OR EXISTS(SELECT 1 FROM ops_retry_audit_v1 WHERE match_id=p_match AND generation=p_generation)
 THEN RETURN NULL; END IF;
 UPDATE match_receipts SET ops_block_reason=NULL,retry_at=v_now WHERE match_id=p_match;
 INSERT INTO ops_retry_audit_v1(actor,operation_id,match_id,generation,accepted_at)
 VALUES(v_actor,p_operation,p_match,p_generation,v_now);
 RETURN v_now;
END
$cmd$;

CREATE FUNCTION snake_lab.ops_retry_readback_v1(p_operation uuid,p_match text,p_generation bigint)
 RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,snake_lab,pg_temp AS $read$
 SELECT audit.accepted_at FROM ops_retry_audit_v1 audit
 JOIN ops_retry_actor_v1 actor ON actor.actor=audit.actor AND actor.enabled
 WHERE audit.actor=session_user AND audit.operation_id=p_operation
 AND audit.match_id=p_match AND audit.generation=p_generation
$read$;
ALTER FUNCTION snake_lab.ops_retry_reviewed_v1(uuid,text,bigint) OWNER TO snake_ops_retry_owner;
ALTER FUNCTION snake_lab.ops_retry_readback_v1(uuid,text,bigint) OWNER TO snake_ops_retry_owner;
REVOKE ALL ON FUNCTION snake_lab.ops_retry_reviewed_v1(uuid,text,bigint),
 snake_lab.ops_retry_readback_v1(uuid,text,bigint) FROM PUBLIC,snake_runtime;
GRANT EXECUTE ON FUNCTION snake_lab.ops_retry_reviewed_v1(uuid,text,bigint),
 snake_lab.ops_retry_readback_v1(uuid,text,bigint) TO snake_ops_retry_caller;
COMMIT;
