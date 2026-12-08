-- Explicit optional local runtime grants; no access to wallet/match tables.
BEGIN;
GRANT SELECT, INSERT, DELETE ON snake_lab.clan_scrimmage_v1 TO snake_runtime;
GRANT UPDATE(state,accepted_at) ON snake_lab.clan_scrimmage_v1 TO snake_runtime;
GRANT SELECT, INSERT ON snake_lab.clan_scrimmage_hold_v1,snake_lab.clan_scrimmage_slot_v1 TO snake_runtime;
GRANT SELECT ON snake_lab.clan_scrimmage_contract_v1 TO snake_runtime;
COMMIT;
