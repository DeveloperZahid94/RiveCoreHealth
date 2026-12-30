-- =============================================================================
-- V024: tools of the Super Admin console: maintenance (docs 9.6), the database page (9.7), opening a clinic as
-- one of its people (6.6), a backup or an Excel file at any time, and deletion with an automatic backup (10.7).
-- Run as rivecore_owner. Needs the role rivecore_sql: run db/bootstrap/00_roles.sql again as a superuser first.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '024') THEN
        RAISE EXCEPTION 'Migration V024 is already applied';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rivecore_sql') THEN
        RAISE EXCEPTION 'Role rivecore_sql is missing. Run db/bootstrap/00_roles.sql again as a superuser: it only adds what is missing.';
    END IF;
END $$;

-- ---- Maintenance: one row. starts_at NULL: everything is open ------------------------------------------------
CREATE TABLE core.service_stop (
    id         int         PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    starts_at  timestamptz,
    until      timestamptz,                    -- when it is expected to be over; only shown
    message    text        CHECK (length(message) BETWEEN 3 AND 500),
    patients   boolean     NOT NULL DEFAULT false, -- also the websites and the patient portal
    updated_at timestamptz NOT NULL DEFAULT now(),
    version    int         NOT NULL DEFAULT 1,
    CHECK (starts_at IS NULL OR message IS NOT NULL),
    CHECK (until > starts_at)
);
CREATE TRIGGER service_stop_touch BEFORE UPDATE ON core.service_stop FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
INSERT INTO core.service_stop DEFAULT VALUES;

-- ---- The database page -----------------------------------------------------------------------------------------
CREATE SCHEMA data; -- one view for each table that may be looked at (db/functions/R__63)
GRANT USAGE ON SCHEMA data TO rivecore_sql;
-- What was changed by hand, with the rows as they were before. Kept for 90 days.
CREATE TABLE core.sql_changes (
    id           uuid        PRIMARY KEY DEFAULT uuidv7(),
    admin_id     uuid        NOT NULL REFERENCES core.platform_admins (id),
    about_tenant uuid,       -- NULL: all clinics
    statement    text        NOT NULL,
    row_count    int         NOT NULL,
    rows_before  jsonb       NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now()
);

-- ---- Opening a clinic as one of its people ------------------------------------------------------------------------
ALTER TABLE core.support_grants
    ADD COLUMN view_as uuid,                       -- sees what this person sees, and still changes nothing
    ADD COLUMN direct  boolean NOT NULL DEFAULT false, -- opened by a Super Admin without asking; the owners are told
    ADD FOREIGN KEY (tenant_id, view_as) REFERENCES core.users (tenant_id, id),
    DROP CONSTRAINT support_grants_scope_check,
    ADD CONSTRAINT support_grants_scope_check CHECK (scope IN ('setup', 'records', 'person')),
    ADD CHECK ((scope = 'person') = (view_as IS NOT NULL));
CALL core.defer_foreign_keys('core.support_grants');
ALTER TABLE core.owner_mails
    DROP CONSTRAINT owner_mails_kind_check,
    ADD CONSTRAINT owner_mails_kind_check CHECK (kind IN ('next_step', 'status', 'support_request', 'support_opened', 'export_ready', 'ticket_reply'));

-- ---- Backups ----------------------------------------------------------------------------------------------------------
ALTER TABLE core.exports
    DROP CONSTRAINT exports_kind_check,
    ADD CONSTRAINT exports_kind_check CHECK (kind IN ('clinic', 'patient', 'backup', 'excel')),
    ADD COLUMN then_delete text CHECK (then_delete IS NULL OR (kind = 'backup' AND length(then_delete) BETWEEN 3 AND 500)), -- why the clinic is deleted when this backup is safe
    ADD COLUMN error       text CHECK (length(error) <= 60);

ALTER TABLE core.clinic_deletions ADD COLUMN backup_size bigint;

INSERT INTO meta.schema_migrations (version, name) VALUES ('024', 'console_tools');
COMMIT;
