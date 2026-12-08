-- Isolated synthetic schema only. Never apply to the game or run outside the guarded native harness.
BEGIN;
CREATE SCHEMA dev22_retry_fixture;
REVOKE ALL ON SCHEMA dev22_retry_fixture FROM PUBLIC;

CREATE TABLE dev22_retry_fixture.events (
  scope text NOT NULL,
  event_id uuid NOT NULL,
  payload bytea NOT NULL,
  payload_digest text NOT NULL CHECK (payload_digest ~ '^[0-9a-f]{64}$'),
  attempts integer NOT NULL CHECK (attempts >= 0),
  reward_rule text NOT NULL,
  queued_at timestamptz NOT NULL,
  retry_at timestamptz NOT NULL CHECK (retry_at >= queued_at),
  changed_at timestamptz NOT NULL CHECK (changed_at >= queued_at),
  blocked_reason text,
  blocked_at timestamptz,
  block_generation bigint NOT NULL CHECK (block_generation BETWEEN 0 AND 9007199254740991),
  settled_at timestamptz,
  CHECK ((blocked_reason IS NULL) = (blocked_at IS NULL)),
  CHECK (blocked_reason IS NULL OR blocked_reason IN ('final_integrity_conflict','unsupported_reward_policy','invalid_award_contract')),
  CHECK (blocked_at IS NULL OR (blocked_at >= queued_at AND block_generation > 0 AND settled_at IS NULL)),
  CHECK (settled_at IS NULL OR settled_at >= queued_at),
  PRIMARY KEY (scope,event_id)
);
CREATE INDEX fixture_due_order ON dev22_retry_fixture.events (scope,retry_at,queued_at,event_id)
 WHERE settled_at IS NULL AND blocked_at IS NULL AND blocked_reason IS NULL;

CREATE TABLE dev22_retry_fixture.operator_scope (
  actor name PRIMARY KEY,
  scope text NOT NULL
);
CREATE TABLE dev22_retry_fixture.commands (
  scope text NOT NULL,
  actor name NOT NULL,
  operation_id uuid NOT NULL,
  event_id uuid NOT NULL,
  expected_generation bigint NOT NULL CHECK (expected_generation > 0),
  decision text NOT NULL CHECK (decision='accepted'),
  acted_at timestamptz NOT NULL,
  PRIMARY KEY (scope,actor,operation_id),
  FOREIGN KEY (scope,event_id) REFERENCES dev22_retry_fixture.events (scope,event_id)
);
CREATE TABLE dev22_retry_fixture.wallets (
  scope text NOT NULL, wallet uuid NOT NULL, balance integer NOT NULL,
  PRIMARY KEY (scope,wallet)
);
CREATE TABLE dev22_retry_fixture.receipts (
  scope text NOT NULL, event_id uuid NOT NULL, payload bytea NOT NULL,
  PRIMARY KEY (scope,event_id),
  FOREIGN KEY (scope,event_id) REFERENCES dev22_retry_fixture.events(scope,event_id)
);
CREATE TABLE dev22_retry_fixture.ledger (
  scope text NOT NULL, event_id uuid NOT NULL, wallet uuid NOT NULL, coins integer NOT NULL,
  PRIMARY KEY (scope,event_id),
  FOREIGN KEY (scope,event_id) REFERENCES dev22_retry_fixture.receipts(scope,event_id),
  FOREIGN KEY (scope,wallet) REFERENCES dev22_retry_fixture.wallets(scope,wallet)
);

REVOKE ALL ON ALL TABLES IN SCHEMA dev22_retry_fixture FROM PUBLIC;
GRANT USAGE ON SCHEMA dev22_retry_fixture TO
 dev22_retry_definer,dev22_worker_definer,dev22_operator,dev22_worker;
GRANT SELECT(actor,scope), UPDATE(actor) ON dev22_retry_fixture.operator_scope TO dev22_retry_definer;
GRANT SELECT(scope,event_id,block_generation,settled_at,blocked_reason,blocked_at,queued_at,changed_at,retry_at),
 UPDATE(blocked_reason,blocked_at,retry_at,changed_at) ON dev22_retry_fixture.events TO dev22_retry_definer;
GRANT SELECT, INSERT ON dev22_retry_fixture.commands TO dev22_retry_definer;
-- PostgreSQL row locking requires UPDATE privilege on at least one column.
-- The fixture worker function never issues an UPDATE or credits a wallet.
GRANT SELECT(scope,event_id,retry_at,queued_at,settled_at,blocked_at,blocked_reason),
 UPDATE(event_id) ON dev22_retry_fixture.events TO dev22_worker_definer;

CREATE FUNCTION dev22_retry_fixture.retry_same_event(p_operation uuid,p_event uuid,p_generation bigint)
RETURNS TABLE(decision text, original_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,dev22_retry_fixture,pg_temp AS $f$
DECLARE
 v_scope text;
 v_record record;
 v_time timestamptz;
BEGIN
 IF p_operation IS NULL OR p_event IS NULL OR
    NOT coalesce(p_generation BETWEEN 1 AND 9007199254740991,false) THEN RETURN; END IF;
 -- Trusted direct login, no caller-supplied scope. Lock the actor binding
 -- first to serialize two commands for that actor, including policy changes.
 SELECT a.scope INTO v_scope
 FROM dev22_retry_fixture.operator_scope a WHERE a.actor=session_user FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;

 SELECT c.event_id,c.expected_generation,c.acted_at INTO v_record
 FROM dev22_retry_fixture.commands c
 WHERE c.scope=v_scope AND c.actor=session_user AND c.operation_id=p_operation;
 IF FOUND THEN
  IF v_record.event_id=p_event AND v_record.expected_generation=p_generation THEN
   RETURN QUERY SELECT 'accepted'::text,v_record.acted_at;
  END IF;
  RETURN;
 END IF;

 v_time:=clock_timestamp();
 UPDATE dev22_retry_fixture.events e
 SET blocked_reason=NULL,blocked_at=NULL,retry_at=v_time,changed_at=v_time
 WHERE e.scope=v_scope AND e.event_id=p_event AND e.block_generation=p_generation
   AND e.settled_at IS NULL AND e.blocked_reason IS NOT NULL AND e.blocked_at IS NOT NULL
   AND e.queued_at<=v_time AND e.changed_at<=v_time;
 IF NOT FOUND THEN RETURN; END IF;

 INSERT INTO dev22_retry_fixture.commands(scope,actor,operation_id,event_id,expected_generation,decision,acted_at)
 VALUES(v_scope,session_user,p_operation,p_event,p_generation,'accepted',v_time);
 RETURN QUERY SELECT 'accepted'::text,v_time;
END
$f$;

CREATE FUNCTION dev22_retry_fixture.worker_due_one()
RETURNS TABLE(id uuid) LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,dev22_retry_fixture,pg_temp AS $f$
 SELECT e.event_id
 FROM dev22_retry_fixture.events e
 WHERE e.scope='alpha' AND e.settled_at IS NULL AND e.blocked_at IS NULL
   AND e.blocked_reason IS NULL AND e.retry_at<=clock_timestamp()
 ORDER BY e.retry_at,e.queued_at,e.event_id LIMIT 1 FOR UPDATE SKIP LOCKED
$f$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA dev22_retry_fixture FROM PUBLIC;
GRANT CREATE ON SCHEMA dev22_retry_fixture TO dev22_retry_definer,dev22_worker_definer;
ALTER FUNCTION dev22_retry_fixture.retry_same_event(uuid,uuid,bigint) OWNER TO dev22_retry_definer;
ALTER FUNCTION dev22_retry_fixture.worker_due_one() OWNER TO dev22_worker_definer;
REVOKE CREATE ON SCHEMA dev22_retry_fixture FROM dev22_retry_definer,dev22_worker_definer;
GRANT EXECUTE ON FUNCTION dev22_retry_fixture.retry_same_event(uuid,uuid,bigint) TO dev22_operator;
GRANT EXECUTE ON FUNCTION dev22_retry_fixture.worker_due_one() TO dev22_worker;
COMMIT;
