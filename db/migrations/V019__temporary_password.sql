-- =============================================================================
-- V019: a temporary password (docs 6.3). Somebody of the clinic gives it by hand; it opens nothing
-- but the page where the person chooses their own. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '019') THEN
        RAISE EXCEPTION 'Migration V019 is already applied';
    END IF;
END $$;
-- Set: the password was given by somebody else and works until then. NULL: the person chose it.
ALTER TABLE auth.accounts ADD COLUMN password_temporary_until timestamptz,
    ADD CHECK (password_temporary_until IS NULL OR (password_hash IS NOT NULL AND user_id IS NOT NULL));
ALTER TABLE auth.one_time_tokens DROP CONSTRAINT one_time_tokens_kind_check;
ALTER TABLE auth.one_time_tokens ADD CONSTRAINT one_time_tokens_kind_check CHECK (kind IN ('invitation', 'password_reset', 'sign_in', 'support', 'new_password'));
INSERT INTO meta.schema_migrations (version, name) VALUES ('019', 'temporary_password');
COMMIT;
