-- Optional owned PostgreSQL profile evidence, applied by the schema owner.
-- This records the expected registration profile; it does not change wallets.
BEGIN;
SELECT pg_advisory_xact_lock(1397637451,20261205);
CREATE TABLE snake_lab.account_economy_config_v1 (
 only_record boolean PRIMARY KEY DEFAULT true CHECK(only_record),
 profile text NOT NULL CHECK(profile IN ('demo-v1','public-v1'))
);
INSERT INTO snake_lab.account_economy_config_v1(profile) VALUES('demo-v1');
REVOKE ALL ON snake_lab.account_economy_config_v1 FROM PUBLIC,snake_runtime;

CREATE FUNCTION snake_lab.account_economy_selected_v1() RETURNS text
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $read$
 SELECT profile FROM account_economy_config_v1 WHERE only_record
$read$;
REVOKE ALL ON FUNCTION snake_lab.account_economy_selected_v1() FROM PUBLIC,snake_runtime;
GRANT EXECUTE ON FUNCTION snake_lab.account_economy_selected_v1() TO snake_runtime;

-- Join the same advisory lock as every registration, before a catalog owner
-- changes (or explicitly removes) the recorded profile.
CREATE FUNCTION snake_lab.account_economy_lock_change_v1() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog AS $lock$
 BEGIN
  PERFORM pg_advisory_xact_lock(1397637451,20261205);
  RETURN NULL;
 END
$lock$;
REVOKE ALL ON FUNCTION snake_lab.account_economy_lock_change_v1() FROM PUBLIC,snake_runtime;
CREATE TRIGGER account_economy_change_v1
 BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON snake_lab.account_economy_config_v1
 FOR EACH STATEMENT EXECUTE FUNCTION snake_lab.account_economy_lock_change_v1();
COMMIT;
