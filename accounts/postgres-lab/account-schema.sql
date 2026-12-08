-- Local integration candidate; apply only after schema.sql on a fresh lab.
CREATE SEQUENCE snake_lab.account_ids AS bigint;
CREATE TABLE snake_lab.account_profile(
 id bigint PRIMARY KEY REFERENCES snake_lab.players(id),
 name text NOT NULL,
 name_key text NOT NULL UNIQUE,
 salt text NOT NULL CHECK(salt ~ '^[0-9a-f]{32}$'),
 verifier text NOT NULL CHECK(verifier ~ '^[0-9a-f]{128}$'),
 password_kdf text,
 auth_epoch bigint NOT NULL DEFAULT 0 CHECK(auth_epoch BETWEEN 0 AND 9007199254740991),
 created_at bigint NOT NULL,
 equipped text
);
CREATE TABLE snake_lab.login_session(
 digest text PRIMARY KEY CHECK(digest ~ '^[0-9a-f]{64}$'),
 account_id bigint NOT NULL REFERENCES snake_lab.account_profile(id) ON DELETE CASCADE,
 expires_at bigint NOT NULL
);
CREATE INDEX login_session_expiry ON snake_lab.login_session(expires_at);
CREATE INDEX login_session_account ON snake_lab.login_session(account_id);
CREATE TABLE snake_lab.owned_cosmetic(
 account_id bigint NOT NULL REFERENCES snake_lab.account_profile(id) ON DELETE CASCADE,
 item text NOT NULL, PRIMARY KEY(account_id,item)
);
CREATE TABLE snake_lab.account_event(
 account_id bigint NOT NULL REFERENCES snake_lab.account_profile(id) ON DELETE CASCADE,
 event_key text NOT NULL, delta integer NOT NULL,
 item text, time_ms bigint NOT NULL, PRIMARY KEY(account_id,event_key)
);
