-- =============================================================================
-- V023: a day of attendance that a manager does not accept (docs 1.7, AT-12). Every day counts until somebody
-- rejects it, with a reason; taking the rejection back deletes the row (the audit log keeps both).
-- Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '023') THEN
        RAISE EXCEPTION 'Migration V023 is already applied';
    END IF;
END $$;

CREATE TABLE hr.rejected_days (
    tenant_id   uuid        NOT NULL,
    user_id     uuid        NOT NULL,
    day         date        NOT NULL,
    reason      text        NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
    rejected_by uuid        NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, user_id, day),
    FOREIGN KEY (tenant_id, user_id)     REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, rejected_by) REFERENCES core.users (tenant_id, id)
);
CALL core.isolate_table('hr.rejected_days');
GRANT SELECT, INSERT, UPDATE, DELETE ON hr.rejected_days TO rivecore_exec;

INSERT INTO meta.schema_migrations (version, name) VALUES ('023', 'rejected_days');
COMMIT;
