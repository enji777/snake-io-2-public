-- Optional local development lab only. Run explicitly as schema owner after
-- account-schema.sql. This is intentionally not in the hosted migration chain.
BEGIN;
CREATE TABLE snake_lab.clan_v1(
 id uuid PRIMARY KEY,
 name text NOT NULL CHECK(char_length(name) BETWEEN 3 AND 32),
 name_key text COLLATE "C" NOT NULL UNIQUE,
 tag text COLLATE "C" NOT NULL UNIQUE CHECK(tag ~ '^[A-Z0-9]{2,6}$'),
 owner_id bigint NOT NULL UNIQUE
);
CREATE TABLE snake_lab.clan_member_v1(
 account_id bigint PRIMARY KEY REFERENCES snake_lab.account_profile(id) ON DELETE CASCADE,
 clan_id uuid NOT NULL REFERENCES snake_lab.clan_v1(id) ON DELETE CASCADE,
 joined_at bigint NOT NULL CHECK(joined_at>=0),
 UNIQUE(clan_id,account_id)
);
ALTER TABLE snake_lab.clan_v1 ADD CONSTRAINT clan_owner_is_member_v1
 FOREIGN KEY(id,owner_id) REFERENCES snake_lab.clan_member_v1(clan_id,account_id)
 DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX clan_member_order_v1 ON snake_lab.clan_member_v1(clan_id,joined_at,account_id);
CREATE TABLE snake_lab.clan_invite_v1(
 id uuid PRIMARY KEY,
 clan_id uuid NOT NULL REFERENCES snake_lab.clan_v1(id) ON DELETE CASCADE,
 recipient_id bigint NOT NULL REFERENCES snake_lab.account_profile(id) ON DELETE CASCADE,
 expires_at bigint NOT NULL CHECK(expires_at>=0),
 UNIQUE(clan_id,recipient_id)
);
CREATE INDEX clan_invite_recipient_v1 ON snake_lab.clan_invite_v1(recipient_id,expires_at,id);
CREATE INDEX clan_invite_expiry_v1 ON snake_lab.clan_invite_v1(expires_at,id);

-- The normal account role intentionally cannot UPDATE login_session. With
-- the live session row locked until commit, normal logout or session
-- revocation must either win before this clan mutation or follow it.
CREATE FUNCTION snake_lab.clan_lock_session_v1(p_digest text,p_now bigint)
RETURNS bigint
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT account_id
 FROM snake_lab.login_session
 WHERE digest=p_digest AND expires_at>p_now
 FOR KEY SHARE
$$;
REVOKE ALL ON FUNCTION snake_lab.clan_lock_session_v1(text,bigint) FROM PUBLIC;
REVOKE ALL ON TABLE snake_lab.clan_v1,snake_lab.clan_member_v1,snake_lab.clan_invite_v1 FROM PUBLIC;

CREATE TABLE snake_lab.clan_contract_v1(
 version integer PRIMARY KEY CHECK(version=1)
);
INSERT INTO snake_lab.clan_contract_v1(version) VALUES(1);
REVOKE ALL ON TABLE snake_lab.clan_contract_v1 FROM PUBLIC;
COMMIT;
