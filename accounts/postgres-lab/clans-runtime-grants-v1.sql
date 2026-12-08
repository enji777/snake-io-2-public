-- Explicit optional lab runtime grants. Not an ordinary hosted migration.
BEGIN;
GRANT SELECT, INSERT ON snake_lab.clan_v1 TO snake_runtime;
GRANT UPDATE(owner_id) ON snake_lab.clan_v1 TO snake_runtime;
GRANT SELECT, INSERT, DELETE ON snake_lab.clan_member_v1,snake_lab.clan_invite_v1 TO snake_runtime;
GRANT SELECT ON snake_lab.clan_contract_v1 TO snake_runtime;
GRANT EXECUTE ON FUNCTION snake_lab.clan_lock_session_v1(text,bigint) TO snake_runtime;
COMMIT;
