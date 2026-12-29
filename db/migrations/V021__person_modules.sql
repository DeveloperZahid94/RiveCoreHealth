-- =============================================================================
-- V021: what one person sees (docs 1.8). A role brings its modules; for a single person the clinic
-- can switch one off or add one. Only the differences from the roles are stored.
-- Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '021') THEN
        RAISE EXCEPTION 'Migration V021 is already applied';
    END IF;
END $$;
CREATE TABLE core.modules (
    code           text     PRIMARY KEY CHECK (code ~ '^[a-z_]+$'),
    features       text[]   NOT NULL DEFAULT '{}', -- the plan must have one of them; empty: always there
    needs_patients boolean  NOT NULL DEFAULT false,
    position       smallint NOT NULL
);
CREATE TABLE core.module_permissions (
    module_code     text    NOT NULL REFERENCES core.modules (code) ON DELETE CASCADE,
    permission_code text    NOT NULL REFERENCES core.permissions (code) ON DELETE CASCADE,
    opens           boolean NOT NULL DEFAULT false, -- a role with this permission has the module
    given           boolean NOT NULL DEFAULT false, -- somebody to whom the module is added gets it
    PRIMARY KEY (module_code, permission_code)
);
GRANT SELECT ON core.modules, core.module_permissions TO rivecore_exec;

CREATE TABLE core.user_modules (
    tenant_id   uuid    NOT NULL,
    user_id     uuid    NOT NULL,
    module_code text    NOT NULL REFERENCES core.modules (code),
    allowed     boolean NOT NULL, -- true: added to what the roles bring; false: taken away
    PRIMARY KEY (tenant_id, user_id, module_code),
    FOREIGN KEY (tenant_id, user_id) REFERENCES core.users (tenant_id, id)
);
CALL core.isolate_table('core.user_modules');
-- Like roles: every change is in the audit log, so the row itself may go.
GRANT SELECT, INSERT, DELETE ON core.user_modules TO rivecore_exec;
INSERT INTO meta.schema_migrations (version, name) VALUES ('021', 'person_modules');
COMMIT;
