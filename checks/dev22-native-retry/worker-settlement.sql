-- Additive, synthetic native QA fixture only. Do not mount in the application.
BEGIN;
CREATE TABLE dev22_retry_fixture.worker_authority (
  scope text PRIMARY KEY,
  worker_role name NOT NULL,
  epoch uuid NOT NULL,
  active boolean NOT NULL
);
REVOKE ALL ON dev22_retry_fixture.worker_authority FROM PUBLIC;
GRANT SELECT ON dev22_retry_fixture.worker_authority TO dev22_worker_definer;

GRANT SELECT(payload,payload_digest,reward_rule,changed_at),
 UPDATE(settled_at,changed_at) ON dev22_retry_fixture.events TO dev22_worker_definer;
GRANT INSERT ON dev22_retry_fixture.receipts,dev22_retry_fixture.ledger TO dev22_worker_definer;
GRANT SELECT(scope,wallet,balance), UPDATE(balance) ON dev22_retry_fixture.wallets TO dev22_worker_definer;

-- Atomic fixture worker: claim due row, produce one receipt and ledger entry,
-- credit one fixed synthetic wallet once, and publish the terminal state.
-- The event and award amount are not operator/worker parameters.
CREATE FUNCTION dev22_retry_fixture.worker_settle_one(p_epoch uuid)
RETURNS TABLE(event_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,dev22_retry_fixture,pg_temp AS $f$
DECLARE
 v_event uuid;
 v_payload bytea;
 v_time timestamptz;
 v_wallet constant uuid := '00000000-0000-4000-8000-000000000004';
BEGIN
 IF NOT EXISTS (
   SELECT 1 FROM dev22_retry_fixture.worker_authority a
   WHERE a.scope='alpha' AND a.active AND a.worker_role=session_user AND a.epoch=p_epoch
 ) THEN RETURN; END IF;
 v_time:=clock_timestamp();
 SELECT e.event_id,e.payload INTO v_event,v_payload
 FROM dev22_retry_fixture.events e
 WHERE e.scope='alpha' AND e.settled_at IS NULL AND e.blocked_at IS NULL
   AND e.blocked_reason IS NULL AND e.retry_at<=v_time AND e.changed_at<=v_time
   AND e.reward_rule='synthetic-rule-v1'
   AND e.payload_digest=pg_catalog.encode(pg_catalog.sha256(e.payload),'hex')
 ORDER BY e.retry_at,e.queued_at,e.event_id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN; END IF;

 -- No conflict recovery bypass: a duplicate or inconsistency aborts the
 -- transaction rather than recording extra money or erasing an older fact.
 INSERT INTO dev22_retry_fixture.receipts(scope,event_id,payload) VALUES('alpha',v_event,v_payload);
 INSERT INTO dev22_retry_fixture.ledger(scope,event_id,wallet,coins) VALUES('alpha',v_event,v_wallet,10);
 UPDATE dev22_retry_fixture.wallets w SET balance=w.balance+10 WHERE w.scope='alpha' AND w.wallet=v_wallet;
 IF NOT FOUND THEN RAISE EXCEPTION 'fixture_wallet_missing'; END IF;
 UPDATE dev22_retry_fixture.events e SET settled_at=v_time,changed_at=v_time
 WHERE e.scope='alpha' AND e.event_id=v_event AND e.settled_at IS NULL
   AND e.blocked_at IS NULL AND e.blocked_reason IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'fixture_event_changed'; END IF;
 RETURN QUERY SELECT v_event;
END
$f$;
REVOKE ALL ON FUNCTION dev22_retry_fixture.worker_settle_one(uuid) FROM PUBLIC;
GRANT CREATE ON SCHEMA dev22_retry_fixture TO dev22_worker_definer;
ALTER FUNCTION dev22_retry_fixture.worker_settle_one(uuid) OWNER TO dev22_worker_definer;
REVOKE CREATE ON SCHEMA dev22_retry_fixture FROM dev22_worker_definer;
GRANT EXECUTE ON FUNCTION dev22_retry_fixture.worker_settle_one(uuid) TO dev22_worker;
COMMIT;
