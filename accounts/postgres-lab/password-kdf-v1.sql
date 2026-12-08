-- Run as schema owner on the local, existing account database before new code.
-- Original app versions ignore the nullable column and use identical scrypt.
BEGIN;
ALTER TABLE snake_lab.account_profile ADD COLUMN IF NOT EXISTS password_kdf text;
GRANT UPDATE(password_kdf) ON snake_lab.account_profile TO snake_runtime;
COMMIT;
