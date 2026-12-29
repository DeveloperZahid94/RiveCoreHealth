-- =============================================================================
-- V020: a clinic may change its own currency (CS-12). app.currency_set is the only function that does.
-- Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '020') THEN
        RAISE EXCEPTION 'Migration V020 is already applied';
    END IF;
END $$;
GRANT UPDATE (currency) ON core.tenants TO rivecore_exec;
INSERT INTO meta.schema_migrations (version, name) VALUES ('020', 'clinic_currency');
COMMIT;
