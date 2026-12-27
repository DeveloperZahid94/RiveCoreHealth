-- =============================================================================
-- Patient portal (docs 5): accounts and who they may see, one-time codes, online booking
-- with holds, what staff release to patients, recall emails, the waiting-room screen.
-- Run as rivecore_owner. Never edit after it has been applied.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

-- ---- Records that patients make themselves have no staff member behind them ----------------
ALTER TABLE patient.patients ALTER COLUMN created_by DROP NOT NULL, -- NULL: registered online
    ADD COLUMN wants_reminders boolean NOT NULL DEFAULT true,
    ADD COLUMN wants_recalls   boolean NOT NULL DEFAULT true;
ALTER TABLE patient.consents ALTER COLUMN created_by DROP NOT NULL; -- NULL: given online

-- ---- One account for each clinic and email address (docs 5.5) -------------------------------
CREATE TABLE patient.portal_accounts (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL REFERENCES core.tenants (id),
    email       text        NOT NULL CHECK (email = lower(email) AND length(email) <= 254 AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
    -- The person behind the address. They may only ever book for somebody else.
    full_name   text        CHECK (length(full_name) BETWEEN 1 AND 160),
    phone       text        CHECK (length(phone) BETWEEN 5 AND 40),
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, email)
);
CALL core.isolate_table('patient.portal_accounts');

-- Whose record an account may see. Ended, never deleted.
CREATE TABLE patient.portal_links (
    id           uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id    uuid        NOT NULL,
    account_id   uuid        NOT NULL,
    patient_id   uuid        NOT NULL,
    relation     text        NOT NULL CHECK (relation IN ('self', 'child', 'parent', 'partner', 'other')),
    -- Somebody else's record stays closed until staff have confirmed the relationship.
    verified_at  timestamptz,
    verified_by  uuid,       -- NULL: the system, for the account holder's own record
    needs_review boolean     NOT NULL DEFAULT false, -- may already be registered; staff look and merge
    created_at   timestamptz NOT NULL DEFAULT now(),
    ended_at     timestamptz,
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, account_id)  REFERENCES patient.portal_accounts (tenant_id, id),
    FOREIGN KEY (tenant_id, patient_id)  REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, verified_by) REFERENCES core.users (tenant_id, id)
);
CREATE UNIQUE INDEX portal_links_current_uq ON patient.portal_links (tenant_id, account_id, patient_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX portal_links_self_uq    ON patient.portal_links (tenant_id, account_id) WHERE ended_at IS NULL AND relation = 'self';
CREATE INDEX portal_links_patient_idx       ON patient.portal_links (tenant_id, patient_id);
CREATE INDEX portal_links_open_idx          ON patient.portal_links (tenant_id, created_at) WHERE ended_at IS NULL AND (verified_at IS NULL OR needs_review);
CALL core.isolate_table('patient.portal_links');

-- ---- Signing in with a code ---------------------------------------------------------------------
ALTER TABLE auth.accounts ADD COLUMN patient_account_id uuid UNIQUE REFERENCES patient.portal_accounts (id),
    DROP CONSTRAINT accounts_check,
    ADD CONSTRAINT accounts_owner_check CHECK (num_nonnulls(user_id, admin_id, patient_account_id) = 1);
ALTER TABLE auth.sessions ADD COLUMN code_at timestamptz; -- portal: when a code was last entered

-- Six digits, kept as a keyed hash: the key is not in the database.
CREATE TABLE auth.email_codes (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL REFERENCES core.tenants (id),
    email       text        NOT NULL CHECK (length(email) <= 254),
    code_hash   bytea       NOT NULL CHECK (length(code_hash) = 32),
    attempts    int         NOT NULL DEFAULT 0,
    created_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL,
    used_at     timestamptz,
    UNIQUE (tenant_id, id)
);
CREATE INDEX email_codes_email_idx ON auth.email_codes (tenant_id, email, created_at DESC);
CREATE INDEX email_codes_time_idx  ON auth.email_codes (created_at);
CALL core.isolate_table('auth.email_codes');

-- ---- Booking online --------------------------------------------------------------------------------
ALTER TABLE sched.appointments
    ADD COLUMN hold_hash       bytea CHECK (length(hold_hash) = 32),
    ADD COLUMN hold_expires_at timestamptz,
    ADD COLUMN hold_ip         inet,
    ADD COLUMN needs_approval  boolean NOT NULL DEFAULT false, -- asked for online; staff have not answered
    ADD CONSTRAINT appointments_hold_check CHECK (status <> 'held' OR num_nulls(hold_hash, hold_expires_at) = 0);
CREATE UNIQUE INDEX appointments_hold_uq     ON sched.appointments (tenant_id, hold_hash) WHERE status = 'held';
CREATE INDEX appointments_held_idx           ON sched.appointments (hold_expires_at) WHERE status = 'held';
CREATE INDEX appointments_approval_idx       ON sched.appointments (tenant_id, branch_id, starts_at) WHERE status = 'booked' AND needs_approval;
ALTER TABLE sched.appointment_events DROP CONSTRAINT appointment_events_kind_check,
    ADD CONSTRAINT appointment_events_kind_check CHECK (kind IN ('requested', 'approved', 'booked', 'moved', 'changed', 'confirmed', 'cancelled', 'no_show', 'checked_in', 'check_in_undone', 'started', 'completed', 'left', 'no_answer'));

-- ---- What patients see ------------------------------------------------------------------------------
ALTER TABLE patient.documents
    ADD COLUMN released_at timestamptz, -- "visible to patient"
    ADD COLUMN released_by uuid,
    ADD CHECK ((released_at IS NULL) = (released_by IS NULL)),
    ADD FOREIGN KEY (tenant_id, released_by) REFERENCES core.users (tenant_id, id);
ALTER TABLE core.media_files DROP CONSTRAINT media_files_used_as_check,
    ADD CONSTRAINT media_files_used_as_check CHECK (used_as IN ('document', 'photo', 'logo', 'signature', 'staff_photo'));
ALTER TABLE clinic.practitioners
    ADD COLUMN photo_file_id uuid,
    ADD COLUMN about         text CHECK (length(about) <= 600), -- shown on the booking page
    ADD FOREIGN KEY (tenant_id, photo_file_id) REFERENCES core.media_files (tenant_id, id);
ALTER TABLE core.branches
    ADD COLUMN portal_open boolean NOT NULL DEFAULT true, -- can be booked online
    ADD COLUMN screen_hash bytea   UNIQUE CHECK (length(screen_hash) = 32); -- the link of the waiting-room screen

-- ---- Two more emails: "we have your request" and "time for your next visit" ------------------------
ALTER TABLE core.notifications ADD COLUMN recall_id uuid,
    DROP CONSTRAINT notifications_kind_check, DROP CONSTRAINT notifications_about_check,
    ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('booked', 'requested', 'moved', 'cancelled', 'reminder', 'day_sheet', 'stock', 'recall')),
    ADD CONSTRAINT notifications_about_check CHECK (CASE kind
        WHEN 'day_sheet' THEN num_nulls(day, practitioner_id) = 0 AND num_nonnulls(appointment_id, starts_at, user_id, recall_id) = 0
        WHEN 'stock'     THEN num_nulls(day, user_id) = 0 AND num_nonnulls(appointment_id, starts_at, practitioner_id, recall_id) = 0
        WHEN 'recall'    THEN num_nulls(recall_id, day) = 0 AND num_nonnulls(appointment_id, starts_at, practitioner_id, user_id) = 0
        ELSE num_nulls(appointment_id, starts_at) = 0 AND num_nonnulls(day, practitioner_id, user_id, recall_id) = 0 END),
    ADD CONSTRAINT notifications_recall_fk FOREIGN KEY (tenant_id, recall_id) REFERENCES sched.recalls (tenant_id, id);
-- Once for each date a recall is due.
CREATE UNIQUE INDEX notifications_recall_uq ON core.notifications (tenant_id, recall_id, day) WHERE kind = 'recall';

GRANT SELECT, INSERT, UPDATE ON patient.portal_accounts, patient.portal_links TO rivecore_exec;

INSERT INTO meta.schema_migrations (version, name) VALUES ('011', 'portal');
COMMIT;
