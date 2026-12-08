-- Requires an existing login role named snake_runtime. Run as the table owner.
REVOKE ALL ON SCHEMA snake_lab FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA snake_lab FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA snake_lab FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA snake_lab FROM PUBLIC;
ALTER FUNCTION snake_lab.record_match(text,text) SECURITY DEFINER;
ALTER FUNCTION snake_lab.settle_next() SECURITY DEFINER;
GRANT USAGE ON SCHEMA snake_lab TO snake_runtime;
GRANT USAGE ON SEQUENCE snake_lab.account_ids TO snake_runtime;
GRANT EXECUTE ON FUNCTION snake_lab.record_match(text,text),snake_lab.settle_next() TO snake_runtime;
GRANT SELECT,INSERT ON snake_lab.players TO snake_runtime;
GRANT UPDATE(balance) ON snake_lab.players TO snake_runtime;
GRANT SELECT,INSERT ON snake_lab.account_profile TO snake_runtime;
GRANT UPDATE(equipped,password_kdf,auth_epoch) ON snake_lab.account_profile TO snake_runtime;
GRANT SELECT,INSERT,DELETE ON snake_lab.login_session TO snake_runtime;
GRANT SELECT,INSERT ON snake_lab.owned_cosmetic,snake_lab.account_event TO snake_runtime;
GRANT SELECT ON snake_lab.match_history,snake_lab.match_receipts TO snake_runtime;
