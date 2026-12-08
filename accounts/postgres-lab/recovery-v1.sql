-- Proposed local DEV-18 foundation only. Do not apply to a live database.
-- Disposable lab order: schema.sql, account-schema.sql, runtime-grants.sql,
-- password-kdf-v1.sql + session-epoch-v1.sql (already in a fresh base), then
-- this one-time migration as a local DBA allowed to transfer functions to a
-- role without any memberships (a disposable superuser in the native test).
-- Precreate snake_recovery_owner and snake_recovery_runtime as fresh NOLOGIN,
-- NOINHERIT, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, NOBYPASSRLS
-- roles. Neither is the normal snake_runtime. Do not grant the execute role
-- to any login in this slice. pg_temp must follow trusted schemas.
BEGIN;

DO $check$
BEGIN
 IF (SELECT count(*) FROM pg_catalog.pg_roles
     WHERE rolname IN ('snake_recovery_owner','snake_recovery_runtime') AND
       NOT (rolcanlogin OR rolinherit OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))<>2
    OR pg_catalog.pg_has_role('snake_runtime','snake_recovery_owner','MEMBER')
    OR pg_catalog.pg_has_role('snake_runtime','snake_recovery_runtime','MEMBER')
    OR pg_catalog.pg_has_role('snake_recovery_runtime','snake_recovery_owner','MEMBER')
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles r
         ON r.oid IN (m.member,m.roleid)
         WHERE r.rolname IN ('snake_recovery_owner','snake_recovery_runtime')) THEN
  RAISE EXCEPTION 'recovery_isolated_roles_required';
 END IF;
END
$check$;

CREATE TABLE snake_lab.account_recovery_control_v1 (
 singleton boolean PRIMARY KEY CHECK(singleton),
 incarnation uuid,
 enabled boolean NOT NULL DEFAULT false,
 CHECK(NOT enabled OR incarnation IS NOT NULL)
);
INSERT INTO snake_lab.account_recovery_control_v1(singleton,incarnation,enabled)
 VALUES(true,NULL,false);

CREATE TABLE snake_lab.account_recovery_v1 (
 account_id bigint PRIMARY KEY REFERENCES snake_lab.account_profile(id) ON DELETE CASCADE
   CHECK(account_id BETWEEN 1 AND 9007199254740991),
 generation bigint NOT NULL CHECK(generation BETWEEN 1 AND 9007199254740991),
 UNIQUE(account_id,generation)
);
CREATE TABLE snake_lab.account_recovery_codes_v1 (
 account_id bigint NOT NULL,
 generation bigint NOT NULL,
 digest bytea NOT NULL CHECK(pg_catalog.octet_length(digest)=32),
 used_at timestamptz,
 PRIMARY KEY(account_id,generation,digest),
 FOREIGN KEY(account_id,generation) REFERENCES snake_lab.account_recovery_v1(account_id,generation) ON DELETE CASCADE
);
REVOKE ALL ON TABLE snake_lab.account_recovery_control_v1,snake_lab.account_recovery_v1,snake_lab.account_recovery_codes_v1
 FROM PUBLIC,snake_runtime,snake_recovery_runtime;
GRANT USAGE ON SCHEMA snake_lab TO snake_recovery_owner,snake_recovery_runtime;
-- PostgreSQL row locks require an UPDATE grant on at least one column.
-- The gate can lock singleton but cannot change enabled or incarnation.
GRANT SELECT,UPDATE(singleton) ON snake_lab.account_recovery_control_v1 TO snake_recovery_owner;
GRANT SELECT,INSERT,UPDATE(generation) ON snake_lab.account_recovery_v1 TO snake_recovery_owner;
GRANT SELECT,INSERT,DELETE,UPDATE(used_at) ON snake_lab.account_recovery_codes_v1 TO snake_recovery_owner;
GRANT SELECT(id,name_key,salt,verifier,password_kdf,auth_epoch),UPDATE(salt,verifier,password_kdf,auth_epoch)
 ON snake_lab.account_profile TO snake_recovery_owner;
GRANT SELECT(digest,account_id,expires_at),DELETE,UPDATE(expires_at)
 ON snake_lab.login_session TO snake_recovery_owner;

CREATE FUNCTION snake_lab._recovery_allowed_v1(p_incarnation uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,snake_lab,pg_temp AS $f$
BEGIN
 -- Serialize disable/epoch change with in-flight recovery transactions.
 PERFORM 1 FROM snake_lab.account_recovery_control_v1
  WHERE singleton AND enabled AND incarnation=p_incarnation FOR SHARE;
 RETURN FOUND;
END
$f$;

CREATE FUNCTION snake_lab.recovery_issue_snapshot_v1(p_incarnation uuid,p_session_digest text)
RETURNS TABLE(id bigint,salt text,verifier text,password_kdf text,auth_epoch bigint,generation bigint)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $f$
BEGIN
 IF NOT snake_lab._recovery_allowed_v1(p_incarnation) OR
    NOT coalesce(p_session_digest ~ '^[0-9a-f]{64}$',false) THEN RETURN; END IF;
 RETURN QUERY
  SELECT a.id,a.salt,a.verifier,a.password_kdf,a.auth_epoch,coalesce(g.generation,0::bigint)
  FROM snake_lab.login_session s JOIN snake_lab.account_profile a ON a.id=s.account_id
  LEFT JOIN snake_lab.account_recovery_v1 g ON g.account_id=a.id
  WHERE s.digest=p_session_digest AND s.expires_at>floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
END
$f$;

CREATE FUNCTION snake_lab.recovery_redeem_snapshot_v1(p_incarnation uuid,p_name text)
RETURNS TABLE(id bigint,name_key text,auth_epoch bigint,generation bigint)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $f$
BEGIN
 IF NOT snake_lab._recovery_allowed_v1(p_incarnation) OR
    NOT coalesce(p_name ~ '^[a-z0-9_]{3,24}$',false) THEN RETURN; END IF;
 RETURN QUERY SELECT a.id,a.name_key,a.auth_epoch,g.generation
  FROM snake_lab.account_profile a JOIN snake_lab.account_recovery_v1 g ON g.account_id=a.id
  WHERE a.name_key=p_name;
END
$f$;

CREATE FUNCTION snake_lab.recovery_code_ready_v1(p_incarnation uuid,p_account bigint,p_generation bigint,p_digest bytea)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $f$
BEGIN
 IF NOT snake_lab._recovery_allowed_v1(p_incarnation) OR
    NOT coalesce(pg_catalog.octet_length(p_digest)=32,false) THEN RETURN false; END IF;
 RETURN EXISTS (SELECT 1 FROM snake_lab.account_recovery_codes_v1 c
  WHERE c.account_id=p_account AND c.generation=p_generation AND c.digest=p_digest AND c.used_at IS NULL);
END
$f$;

CREATE FUNCTION snake_lab.recovery_issue_v1(p_incarnation uuid,p_account bigint,p_session_digest text,
 p_expected_epoch bigint,p_expected_generation bigint,p_expected_salt text,p_expected_verifier text,
 p_expected_kdf text,p_digests bytea[]) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $f$
DECLARE
 a record;
 expiry bigint;
 current_generation bigint;
 next_generation bigint;
 supported_kdf constant text:='scrypt-v1:n=16384,r=8,p=1,dk=64,salt=16';
BEGIN
 IF NOT snake_lab._recovery_allowed_v1(p_incarnation)
    OR NOT coalesce(p_account BETWEEN 1 AND 9007199254740991,false)
    OR NOT coalesce(p_expected_generation BETWEEN 0 AND 9007199254740990,false)
    OR NOT coalesce(p_expected_epoch BETWEEN 0 AND 9007199254740991,false)
    OR NOT coalesce(p_session_digest ~ '^[0-9a-f]{64}$',false)
    OR (p_expected_kdf IS NOT NULL AND p_expected_kdf<>supported_kdf)
    OR NOT coalesce(pg_catalog.array_ndims(p_digests)=1 AND pg_catalog.cardinality(p_digests)=10,false)
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(p_digests) AS d(digest)
         WHERE d.digest IS NULL OR pg_catalog.octet_length(d.digest)<>32)
    OR (SELECT count(DISTINCT d.digest) FROM pg_catalog.unnest(p_digests) AS d(digest))<>10
 THEN RETURN NULL; END IF;

 -- Same stable parent-row lock used by versioned login and logout-all.
 SELECT ap.id,ap.salt,ap.verifier,ap.password_kdf,ap.auth_epoch INTO a
  FROM snake_lab.account_profile ap WHERE ap.id=p_account FOR UPDATE;
 IF NOT FOUND OR a.auth_epoch IS DISTINCT FROM p_expected_epoch OR
    a.salt IS DISTINCT FROM p_expected_salt OR a.verifier IS DISTINCT FROM p_expected_verifier OR
    NOT (a.password_kdf IS NOT DISTINCT FROM p_expected_kdf OR
         (p_expected_kdf IS NULL AND a.password_kdf IS NOT DISTINCT FROM supported_kdf))
 THEN RETURN NULL; END IF;
 -- A plain logout/expiry delete does not use account_profile's lock.
 SELECT s.expires_at INTO expiry FROM snake_lab.login_session s
  WHERE s.account_id=p_account AND s.digest=p_session_digest FOR SHARE;
 IF NOT FOUND OR expiry<=floor(extract(epoch FROM clock_timestamp())*1000)::bigint
 THEN RETURN NULL; END IF;
 SELECT g.generation INTO current_generation FROM snake_lab.account_recovery_v1 g WHERE g.account_id=p_account;
 IF coalesce(current_generation,0)<>p_expected_generation THEN RETURN NULL; END IF;
 next_generation:=p_expected_generation+1;
 DELETE FROM snake_lab.account_recovery_codes_v1 c WHERE c.account_id=p_account;
 INSERT INTO snake_lab.account_recovery_v1(account_id,generation) VALUES(p_account,next_generation)
  ON CONFLICT(account_id) DO UPDATE SET generation=excluded.generation;
 INSERT INTO snake_lab.account_recovery_codes_v1(account_id,generation,digest)
  SELECT p_account,next_generation,d.digest FROM pg_catalog.unnest(p_digests) AS d(digest);
 RETURN next_generation;
END
$f$;

CREATE FUNCTION snake_lab.recovery_consume_v1(p_incarnation uuid,p_account bigint,p_name text,
 p_expected_epoch bigint,p_generation bigint,p_digest bytea,p_salt text,p_verifier text,p_kdf text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $f$
DECLARE
 a record;
 current_generation bigint;
BEGIN
 IF NOT snake_lab._recovery_allowed_v1(p_incarnation)
    OR NOT coalesce(p_account BETWEEN 1 AND 9007199254740991,false)
    OR NOT coalesce(p_generation BETWEEN 1 AND 9007199254740991,false)
    OR NOT coalesce(p_expected_epoch BETWEEN 0 AND 9007199254740990,false)
    OR NOT coalesce(p_name ~ '^[a-z0-9_]{3,24}$',false)
    OR NOT coalesce(pg_catalog.octet_length(p_digest)=32,false)
    OR NOT coalesce(p_salt ~ '^[0-9a-f]{32}$' AND p_verifier ~ '^[0-9a-f]{128}$',false)
    OR p_kdf IS DISTINCT FROM 'scrypt-v1:n=16384,r=8,p=1,dk=64,salt=16'
 THEN RETURN false; END IF;
 SELECT ap.id,ap.name_key,ap.auth_epoch INTO a FROM snake_lab.account_profile ap WHERE ap.id=p_account FOR UPDATE;
 IF NOT FOUND OR a.name_key IS DISTINCT FROM p_name OR a.auth_epoch IS DISTINCT FROM p_expected_epoch
 THEN RETURN false; END IF;
 SELECT g.generation INTO current_generation FROM snake_lab.account_recovery_v1 g WHERE g.account_id=p_account;
 IF current_generation IS DISTINCT FROM p_generation THEN RETURN false; END IF;
 UPDATE snake_lab.account_recovery_codes_v1 c SET used_at=clock_timestamp()
  WHERE c.account_id=p_account AND c.generation=p_generation AND c.digest=p_digest AND c.used_at IS NULL;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE snake_lab.account_profile ap SET salt=p_salt,verifier=p_verifier,password_kdf=p_kdf,auth_epoch=ap.auth_epoch+1
  WHERE ap.id=p_account AND ap.auth_epoch=p_expected_epoch;
 -- Throw (and roll back use of the code), never fake a successful reset.
 IF NOT FOUND THEN RAISE EXCEPTION 'recovery_write_conflict'; END IF;
 DELETE FROM snake_lab.login_session s WHERE s.account_id=p_account;
 RETURN true;
END
$f$;

-- Transfer only these procedure objects to the restricted NOLOGIN owner.
-- Temporary schema CREATE is not visible outside this transaction.
GRANT CREATE ON SCHEMA snake_lab TO snake_recovery_owner;
ALTER FUNCTION snake_lab._recovery_allowed_v1(uuid) OWNER TO snake_recovery_owner;
ALTER FUNCTION snake_lab.recovery_issue_snapshot_v1(uuid,text) OWNER TO snake_recovery_owner;
ALTER FUNCTION snake_lab.recovery_redeem_snapshot_v1(uuid,text) OWNER TO snake_recovery_owner;
ALTER FUNCTION snake_lab.recovery_code_ready_v1(uuid,bigint,bigint,bytea) OWNER TO snake_recovery_owner;
ALTER FUNCTION snake_lab.recovery_issue_v1(uuid,bigint,text,bigint,bigint,text,text,text,bytea[]) OWNER TO snake_recovery_owner;
ALTER FUNCTION snake_lab.recovery_consume_v1(uuid,bigint,text,bigint,bigint,bytea,text,text,text) OWNER TO snake_recovery_owner;
REVOKE CREATE ON SCHEMA snake_lab FROM snake_recovery_owner;
REVOKE ALL ON FUNCTION snake_lab._recovery_allowed_v1(uuid),
 snake_lab.recovery_issue_snapshot_v1(uuid,text),snake_lab.recovery_redeem_snapshot_v1(uuid,text),
 snake_lab.recovery_code_ready_v1(uuid,bigint,bigint,bytea),
 snake_lab.recovery_issue_v1(uuid,bigint,text,bigint,bigint,text,text,text,bytea[]),
 snake_lab.recovery_consume_v1(uuid,bigint,text,bigint,bigint,bytea,text,text,text)
 FROM PUBLIC,snake_runtime,snake_recovery_runtime;
GRANT EXECUTE ON FUNCTION snake_lab.recovery_issue_snapshot_v1(uuid,text),snake_lab.recovery_redeem_snapshot_v1(uuid,text),
 snake_lab.recovery_code_ready_v1(uuid,bigint,bigint,bytea),
 snake_lab.recovery_issue_v1(uuid,bigint,text,bigint,bigint,text,text,text,bytea[]),
 snake_lab.recovery_consume_v1(uuid,bigint,text,bigint,bigint,bytea,text,text,text)
 TO snake_recovery_runtime;

COMMIT;

-- Next native test (DISPOSABLE loopback cluster only; not run by this file):
-- 1. Apply as DBA with fresh isolated roles; prove ordinary snake_runtime,
--    PUBLIC and a foreign login cannot SELECT recovery tables, execute these
--    functions, update the gate, or replace a credential. Assume the execution
--    role only via the lab DBA in fixtures; do not attach it to app logins.
-- 2. Try all calls against the disabled gate and with a mismatched incarnation.
--    For positive cases only, the fixture owner initializes the test gate.
--    Use separate connections in READ COMMITTED; never do the Node KDF or
--    generate/canonicalize raw recovery codes in these locked transactions.
-- 3. Race issue/issue, same-code and different-code consume, ordinary logout,
--    expiry during lock wait, prior-password login and logout-all. Test fresh
--    eligibility after stale failure, legacy NULL -> scrypt-v1 tagging, exact
--    max bigint, and role/search_path behavior with a temporary lookalike.
-- 4. Inject a failure after some inserts, after marking a code used, and after
--    revocation but before COMMIT. Verify rollback of every effect. Drop the
--    response after a real commit and prove the same code cannot be retried.
--
-- Restore rule (design only): never copy SQLite sessions or recovery batches.
-- A restored PG copy is not ready to serve credentials even when its gate was
-- enabled at snapshot time. An environment incarnation rotatable outside the
-- restored data and an independently reconciled/non-rollback credential state
-- are required; do not permit default auth on old passwords in quarantine.
-- Purge/rotation and independent credential reconciliation belong to a
-- separately authorized offline restore policy; no such action is in this SQL.
