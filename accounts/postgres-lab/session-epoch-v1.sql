-- Owner-only migration for the existing PostgreSQL lab, after password-kdf-v1.sql.
BEGIN;
ALTER TABLE snake_lab.account_profile ADD COLUMN IF NOT EXISTS auth_epoch bigint NOT NULL DEFAULT 0 CHECK(auth_epoch BETWEEN 0 AND 9007199254740991);
CREATE INDEX IF NOT EXISTS login_session_account ON snake_lab.login_session(account_id);
GRANT UPDATE(auth_epoch) ON snake_lab.account_profile TO snake_runtime;
COMMIT;
