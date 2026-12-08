-- Optional local 2v2 roster reservation. Apply explicitly as schema owner
-- after clans-v1.sql. Not a game room, queue, match or production migration.
BEGIN;
ALTER TABLE snake_lab.clan_member_v1
 ADD COLUMN membership_nonce uuid NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
 ADD CONSTRAINT clan_member_nonce_unique_v1 UNIQUE(membership_nonce);
CREATE TABLE snake_lab.clan_scrimmage_v1 (
 id uuid PRIMARY KEY,
 proposer_clan uuid NOT NULL REFERENCES snake_lab.clan_v1(id) ON DELETE CASCADE,
 challenged_clan uuid NOT NULL REFERENCES snake_lab.clan_v1(id) ON DELETE CASCADE,
 proposer_leader bigint NOT NULL CHECK(proposer_leader>0),
 challenged_leader bigint NOT NULL CHECK(challenged_leader>0),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','ready')),
 created_at bigint NOT NULL CHECK(created_at>=0),
 expires_at bigint NOT NULL CHECK(expires_at-created_at=86400000),
 accepted_at bigint,
 CHECK(proposer_clan<>challenged_clan AND proposer_leader<>challenged_leader),
 CHECK((state='pending' AND accepted_at IS NULL) OR
       (state='ready' AND accepted_at IS NOT NULL AND accepted_at>=created_at AND accepted_at<expires_at))
);
CREATE INDEX clan_scrimmage_expiry_v1 ON snake_lab.clan_scrimmage_v1(expires_at,id);
CREATE TABLE snake_lab.clan_scrimmage_hold_v1 (
 clan_id uuid PRIMARY KEY REFERENCES snake_lab.clan_v1(id) ON DELETE CASCADE,
 challenge_id uuid NOT NULL REFERENCES snake_lab.clan_scrimmage_v1(id) ON DELETE CASCADE
);
CREATE INDEX clan_scrimmage_hold_id_v1 ON snake_lab.clan_scrimmage_hold_v1(challenge_id);
CREATE TABLE snake_lab.clan_scrimmage_slot_v1 (
 challenge_id uuid NOT NULL REFERENCES snake_lab.clan_scrimmage_v1(id) ON DELETE CASCADE,
 side text NOT NULL CHECK(side IN ('proposer','challenged')),
 position integer NOT NULL CHECK(position IN (0,1)),
 account_id bigint NOT NULL CHECK(account_id>0),
 account_name text NOT NULL CHECK(account_name ~ '^[A-Za-z0-9_]{3,24}$'),
 role text NOT NULL CHECK(role IN ('owner','member')),
 joined_at bigint NOT NULL CHECK(joined_at>=0),
 membership_nonce uuid NOT NULL,
 PRIMARY KEY(challenge_id,side,position),
 UNIQUE(challenge_id,account_id)
);
CREATE TABLE snake_lab.clan_scrimmage_contract_v1 (
 version integer PRIMARY KEY CHECK(version=1)
);
INSERT INTO snake_lab.clan_scrimmage_contract_v1(version) VALUES(1);
REVOKE ALL ON TABLE snake_lab.clan_scrimmage_v1,snake_lab.clan_scrimmage_hold_v1,
 snake_lab.clan_scrimmage_slot_v1,snake_lab.clan_scrimmage_contract_v1 FROM PUBLIC;
COMMIT;
