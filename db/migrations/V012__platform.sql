-- =============================================================================
-- V012: subscriptions, support access, announcements, exports, deletion of a clinic,
-- background job health, and what the platform team edits (docs 9.2, Phase 10).
-- Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '012') THEN
        RAISE EXCEPTION 'Migration V012 is already applied';
    END IF;
END $$;

-- ---- Subscription (docs 10.3) ----------------------------------------------------------------
ALTER TABLE core.tenants
    ADD COLUMN paid_until     date,                           -- the last day that is paid; NULL: no end agreed
    ADD COLUMN status_by_hand boolean NOT NULL DEFAULT false, -- a person set read-only or suspended: the calendar does not move it on, a payment does not lift it
    ADD COLUMN is_demo        boolean NOT NULL DEFAULT false,
    ADD COLUMN demo_ends_at   timestamptz,                    -- then it is removed
    ADD CHECK (is_demo = (demo_ends_at IS NOT NULL));
UPDATE core.tenants SET status_by_hand = true WHERE status IN ('read_only', 'suspended', 'closed');

-- What a clinic paid us. A mistake is corrected with a second, negative entry.
CREATE TABLE core.subscription_payments (
    id          uuid          PRIMARY KEY,                    -- made by the page: pressing twice records once
    tenant_id   uuid          NOT NULL REFERENCES core.tenants (id),
    amount      numeric(12,2) NOT NULL CHECK (amount <> 0),
    currency    text          NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    paid_on     date          NOT NULL,
    paid_until  date          NOT NULL,
    reference   text          CHECK (length(reference) <= 120),
    admin_id    uuid          NOT NULL,
    created_at  timestamptz   NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id)
);
CREATE TRIGGER subscription_payments_append_only BEFORE UPDATE OR DELETE ON core.subscription_payments FOR EACH ROW EXECUTE FUNCTION core.tg_append_only();
CALL core.isolate_table('core.subscription_payments');

-- Email to a clinic's owners about their account. Once for each occasion ("about").
CREATE TABLE core.owner_mails (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL REFERENCES core.tenants (id),
    user_id     uuid        NOT NULL,
    kind        text        NOT NULL CHECK (kind IN ('next_step', 'status', 'support_request', 'export_ready')),
    about       text        NOT NULL,
    data        jsonb       NOT NULL DEFAULT '{}',
    status      text        NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
    attempts    int         NOT NULL DEFAULT 0,
    next_try_at timestamptz NOT NULL DEFAULT now(),
    created_at  timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, user_id, kind, about),
    FOREIGN KEY (tenant_id, user_id) REFERENCES core.users (tenant_id, id)
);
CREATE INDEX owner_mails_queue_idx ON core.owner_mails (next_try_at) WHERE status = 'queued';
CALL core.isolate_table('core.owner_mails');

-- ---- Support access (docs 6.6) ------------------------------------------------------------------
-- While it lasts, a platform admin has a guest place in the clinic that can only look. It is a row of
-- core.users, so every check and the access log work as for anyone; after support_until it can do nothing.
ALTER TABLE core.users
    ADD COLUMN support_admin uuid,
    ADD COLUMN support_until timestamptz,
    ADD CHECK ((support_admin IS NULL) = (support_until IS NULL));
CREATE UNIQUE INDEX users_support_uq ON core.users (tenant_id, support_admin) WHERE support_admin IS NOT NULL;

CREATE TABLE core.support_grants (
    id           uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id    uuid        NOT NULL REFERENCES core.tenants (id),
    admin_id     uuid        NOT NULL REFERENCES core.platform_admins (id),
    admin_name   text        NOT NULL,
    reason       text        NOT NULL CHECK (length(reason) BETWEEN 10 AND 500),
    scope        text        NOT NULL CHECK (scope IN ('setup', 'records')), -- records: also patients
    minutes      int         NOT NULL CHECK (minutes BETWEEN 15 AND 240),
    status       text        NOT NULL DEFAULT 'asked' CHECK (status IN ('asked', 'given', 'refused', 'ended')),
    user_id      uuid,       -- the guest place, once given
    answered_by  uuid,       -- an owner, or
    answered_by_admin uuid,  -- another platform admin, where the clinic chose that
    answered_at  timestamptz,
    expires_at   timestamptz NOT NULL, -- of the question, then of the access
    created_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    CHECK (answered_by_admin IS DISTINCT FROM admin_id),
    FOREIGN KEY (tenant_id, user_id)     REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, answered_by) REFERENCES core.users (tenant_id, id)
);
CREATE UNIQUE INDEX support_grants_open_uq ON core.support_grants (tenant_id, admin_id) WHERE status IN ('asked', 'given');
CALL core.isolate_table('core.support_grants');
ALTER TABLE auth.one_time_tokens DROP CONSTRAINT one_time_tokens_kind_check,
    ADD CONSTRAINT one_time_tokens_kind_check CHECK (kind IN ('invitation', 'password_reset', 'sign_in', 'support'));

-- ---- Announcements ---------------------------------------------------------------------------------
CREATE TABLE core.announcements (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    title       text        NOT NULL CHECK (length(title) BETWEEN 3 AND 120),
    body        text        NOT NULL CHECK (length(body) BETWEEN 3 AND 1000),
    important   boolean     NOT NULL DEFAULT false, -- cannot be put away
    owners_only boolean     NOT NULL DEFAULT false,
    starts_at   timestamptz NOT NULL,
    ends_at     timestamptz NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    version     int         NOT NULL DEFAULT 1,
    CHECK (ends_at > starts_at)
);
CREATE TRIGGER announcements_touch BEFORE UPDATE ON core.announcements FOR EACH ROW EXECUTE FUNCTION core.tg_touch();

-- ---- Copies of a clinic's data, and its deletion (docs 10.7) ------------------------------------------
CREATE TABLE core.exports (
    id            uuid        PRIMARY KEY DEFAULT uuidv7(), -- also the name of the file, under the clinic
    tenant_id     uuid        NOT NULL REFERENCES core.tenants (id),
    kind          text        NOT NULL CHECK (kind IN ('clinic', 'patient', 'backup')), -- backup: complete, before deletion
    patient_id    uuid,
    requested_by  uuid,
    requested_by_admin uuid,
    status        text        NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'working', 'ready', 'failed', 'gone')),
    attempts      int         NOT NULL DEFAULT 0,
    working_until timestamptz, -- a worker that stopped loses the job
    rows          jsonb,       -- how many of each table
    size_bytes    bigint,
    sha256        bytea       CHECK (length(sha256) = 32),
    created_at    timestamptz NOT NULL DEFAULT now(),
    ready_at      timestamptz,
    downloaded_at timestamptz,
    expires_at    timestamptz,
    UNIQUE (tenant_id, id),
    CHECK ((kind = 'patient') = (patient_id IS NOT NULL)),
    CHECK (num_nonnulls(requested_by, requested_by_admin) = 1),
    CHECK (status <> 'ready' OR num_nonnulls(rows, size_bytes, sha256, ready_at, expires_at) = 5),
    FOREIGN KEY (tenant_id, patient_id)   REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, requested_by) REFERENCES core.users (tenant_id, id)
);
CREATE UNIQUE INDEX exports_running_uq ON core.exports (tenant_id, kind, coalesce(patient_id, tenant_id)) WHERE status IN ('queued', 'working');
CALL core.isolate_table('core.exports');

-- Clinics that no longer exist. Kept for good, without any of their data.
CREATE TABLE core.clinic_deletions (
    clinic_id   uuid        PRIMARY KEY,
    name        text        NOT NULL,
    slug        text        NOT NULL,
    was_demo    boolean     NOT NULL,
    reason      text        NOT NULL,
    admin_id    uuid,       -- NULL: a demo clinic whose time was over
    backup_id   uuid,       -- its file is kept for 30 more days
    backup_sha256 bytea,
    rows        jsonb       NOT NULL,
    deleted_at  timestamptz NOT NULL DEFAULT now(),
    files       text        NOT NULL DEFAULT 'all' CHECK (files IN ('all', 'backup', 'none')) -- what is still in the file store
);

-- ---- Background jobs: did each one work, and when ----------------------------------------------------------
CREATE TABLE core.job_runs (
    name       text        PRIMARY KEY,
    ok_at      timestamptz,
    failed_at  timestamptz,
    error_code text,
    failures   int         NOT NULL DEFAULT 0 -- in a row
);

-- ---- What the platform team edits. A release then leaves it alone (edited_at) --------------------------------
ALTER TABLE core.clinic_categories
    ADD COLUMN edited_at  timestamptz, -- also of its list of services
    ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN version    int         NOT NULL DEFAULT 1;
CREATE TRIGGER clinic_categories_touch BEFORE UPDATE ON core.clinic_categories FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
ALTER TABLE inv.medicines
    ADD COLUMN is_active  boolean     NOT NULL DEFAULT true, -- off: no longer offered; items that use it keep it
    ADD COLUMN edited_at  timestamptz,
    ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN version    int         NOT NULL DEFAULT 1;
CREATE TRIGGER medicines_touch BEFORE UPDATE ON inv.medicines FOR EACH ROW EXECUTE FUNCTION core.tg_touch();

-- ---- Moving a whole clinic out or back in -----------------------------------------------------------------------
-- Records are locked by triggers. Only the deletion of a clinic (and its restore) steps past them: a function
-- owned by rivecore_owner that switched this on for its own transaction. No app or portal function can.
CREATE FUNCTION core.moving_clinic() RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT current_user = 'rivecore_owner' AND coalesce(current_setting('app.moving_clinic', true), '') = 'on' $$;

DO $$
DECLARE t record;
BEGIN
    FOR t IN SELECT tg.tgname, tg.tgrelid::regclass AS rel, pg_get_triggerdef(tg.oid) AS def FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid
              WHERE NOT tg.tgisinternal AND tg.tgqual IS NULL AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
                AND ((tg.tgtype & 8) > 0 OR tg.tgname = 'branches_first_location') -- those on DELETE, and the one that adds a store room
    LOOP
        EXECUTE format('DROP TRIGGER %I ON %s', t.tgname, t.rel);
        EXECUTE replace(t.def, ' EXECUTE FUNCTION ', ' WHEN (NOT core.moving_clinic()) EXECUTE FUNCTION ');
    END LOOP;
END $$;

-- Foreign keys between a clinic's tables can wait until the end of the transaction, so the order does not matter.
CREATE PROCEDURE core.defer_foreign_keys(p_table regclass)
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE k name;
BEGIN
    FOR k IN SELECT conname FROM pg_constraint WHERE conrelid = p_table AND contype = 'f' AND NOT condeferrable LOOP
        EXECUTE format('ALTER TABLE %s ALTER CONSTRAINT %I DEFERRABLE INITIALLY IMMEDIATE', p_table, k);
    END LOOP;
END $$;
CREATE OR REPLACE PROCEDURE core.isolate_table(p_table regclass, p_column name DEFAULT 'tenant_id')
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', p_table);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', p_table);
    EXECUTE format('CREATE POLICY tenant_isolation ON %s TO rivecore_exec USING (%I = core.current_tenant()) WITH CHECK (%I = core.current_tenant())',
                   p_table, p_column, p_column);
    EXECUTE format('CREATE POLICY owner_access ON %s TO rivecore_owner USING (true) WITH CHECK (true)', p_table);
    CALL core.defer_foreign_keys(p_table);
END $$;
DO $$
DECLARE t regclass;
BEGIN
    FOR t IN SELECT c.oid::regclass FROM pg_class c WHERE c.relkind = 'r' AND (c.oid = 'core.tenants'::regclass OR EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)) LOOP
        CALL core.defer_foreign_keys(t);
    END LOOP;
END $$;

-- ---- What the app functions may touch (still subject to RLS) ------------------------------------------------------
GRANT SELECT ON core.announcements TO rivecore_exec;
GRANT SELECT, INSERT, UPDATE ON core.exports TO rivecore_exec;
GRANT SELECT, UPDATE ON core.support_grants TO rivecore_exec;
GRANT INSERT ON core.owner_mails TO rivecore_exec;
GRANT SELECT ON core.access_log TO rivecore_exec;
GRANT SELECT ON clinic.pack_services TO rivecore_exec;

INSERT INTO meta.schema_migrations (version, name) VALUES ('012', 'platform');
COMMIT;
