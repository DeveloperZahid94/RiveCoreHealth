-- =============================================================================
-- V028: the key every table of a clinic has (rule T-2), for the two parts of a request. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '028') THEN
        RAISE EXCEPTION 'Migration V028 is already applied';
    END IF;
END $$;
ALTER TABLE core.ticket_messages ADD UNIQUE (tenant_id, id);
ALTER TABLE core.ticket_notes ADD UNIQUE (tenant_id, id);
INSERT INTO meta.schema_migrations (version, name) VALUES ('028', 'ticket_keys');
COMMIT;
