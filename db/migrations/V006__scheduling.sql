-- =============================================================================
-- V006: appointments, queue, recalls, and the email queue (docs 9.2, Phase 4).
-- Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '006') THEN
        RAISE EXCEPTION 'Migration V006 is already applied';
    END IF;
END $$;

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public; -- uuid and time range in one exclusion constraint

-- Time to clean up or write notes after this service; nobody can be booked in it.
ALTER TABLE clinic.services ADD COLUMN buffer_min int NOT NULL DEFAULT 0 CHECK (buffer_min BETWEEN 0 AND 120);

CREATE TABLE sched.appointment_series (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL REFERENCES core.tenants (id),
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id)
);
CALL core.isolate_table('sched.appointment_series');

CREATE TABLE sched.appointments (
    id              uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid        NOT NULL,
    branch_id       uuid        NOT NULL,
    patient_id      uuid,       -- NULL only while a portal visitor holds the time (Phase 9)
    practitioner_id uuid        NOT NULL,
    service_id      uuid        NOT NULL,
    room_id         uuid,
    series_id       uuid,
    starts_at       timestamptz NOT NULL,
    ends_at         timestamptz NOT NULL,
    busy            tstzrange   NOT NULL, -- the visit and the time after it that the service needs
    status          text        NOT NULL DEFAULT 'booked'
                                CHECK (status IN ('held', 'expired', 'booked', 'confirmed', 'checked_in', 'in_consultation', 'completed', 'cancelled', 'no_show')),
    source          text        NOT NULL DEFAULT 'staff' CHECK (source IN ('staff', 'portal')),
    overbooked      boolean     NOT NULL DEFAULT false, -- somebody permitted chose to double-book
    note            text        CHECK (length(note) <= 300),
    cancel_reason   text        CHECK (length(cancel_reason) <= 200),
    idempotency_key uuid,
    created_by      uuid,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    version         int         NOT NULL DEFAULT 1,
    CHECK (patient_id IS NOT NULL OR status IN ('held', 'expired')),
    CHECK (ends_at > starts_at AND lower(busy) = starts_at AND upper(busy) >= ends_at),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, idempotency_key),
    FOREIGN KEY (tenant_id, branch_id)          REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, patient_id)         REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, practitioner_id)    REFERENCES clinic.practitioners (tenant_id, id),
    FOREIGN KEY (tenant_id, service_id)         REFERENCES clinic.services (tenant_id, id),
    FOREIGN KEY (tenant_id, branch_id, room_id) REFERENCES clinic.rooms (tenant_id, branch_id, id),
    FOREIGN KEY (tenant_id, series_id)          REFERENCES sched.appointment_series (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)         REFERENCES core.users (tenant_id, id),
    -- AP-3: whoever commits first has the time. Everything else is a courtesy check.
    CONSTRAINT appointments_practitioner_free EXCLUDE USING gist (tenant_id WITH =, practitioner_id WITH =, busy WITH &&)
        WHERE (status IN ('held', 'booked', 'confirmed', 'checked_in', 'in_consultation') AND NOT overbooked),
    CONSTRAINT appointments_room_free EXCLUDE USING gist (tenant_id WITH =, room_id WITH =, busy WITH &&)
        WHERE (room_id IS NOT NULL AND status IN ('held', 'booked', 'confirmed', 'checked_in', 'in_consultation') AND NOT overbooked)
);
CREATE INDEX appointments_day_idx          ON sched.appointments (tenant_id, branch_id, starts_at);
CREATE INDEX appointments_practitioner_idx ON sched.appointments (tenant_id, practitioner_id, starts_at);
CREATE INDEX appointments_room_idx         ON sched.appointments (tenant_id, room_id, starts_at) WHERE room_id IS NOT NULL;
CREATE INDEX appointments_patient_idx      ON sched.appointments (tenant_id, patient_id, starts_at DESC);
CREATE INDEX appointments_series_idx       ON sched.appointments (tenant_id, series_id) WHERE series_id IS NOT NULL;
CREATE INDEX appointments_upcoming_idx     ON sched.appointments (starts_at) WHERE status IN ('booked', 'confirmed'); -- the reminder job, all clinics
CREATE TRIGGER appointments_touch BEFORE UPDATE ON sched.appointments FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('sched.appointments');

-- Who changed what, when (AP-9).
CREATE TABLE sched.appointment_events (
    id             uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id      uuid        NOT NULL,
    appointment_id uuid        NOT NULL,
    kind           text        NOT NULL CHECK (kind IN ('booked', 'moved', 'changed', 'confirmed', 'cancelled', 'no_show', 'checked_in', 'check_in_undone', 'started', 'completed', 'left', 'no_answer')),
    details        jsonb       NOT NULL DEFAULT '{}',
    via            text        NOT NULL DEFAULT 'staff' CHECK (via IN ('staff', 'link', 'portal', 'system')),
    created_by     uuid,
    created_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, appointment_id) REFERENCES sched.appointments (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)     REFERENCES core.users (tenant_id, id)
);
CREATE INDEX appointment_events_idx ON sched.appointment_events (tenant_id, appointment_id);
CREATE TRIGGER appointment_events_append_only BEFORE UPDATE OR DELETE ON sched.appointment_events FOR EACH ROW EXECUTE FUNCTION core.tg_append_only();
CALL core.isolate_table('sched.appointment_events');

-- A place in today's queue. A walk-in is a ticket without an appointment: it has no agreed time.
CREATE TABLE sched.queue_tickets (
    id              uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid        NOT NULL,
    branch_id       uuid        NOT NULL,
    day             date        NOT NULL, -- the branch's day
    number          int         NOT NULL,
    patient_id      uuid        NOT NULL,
    practitioner_id uuid,       -- NULL: whoever is free first
    service_id      uuid,
    appointment_id  uuid,
    status          text        NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'called', 'skipped', 'in_consultation', 'done', 'left', 'undone')),
    note            text        CHECK (length(note) <= 300),
    idempotency_key uuid,
    called_at       timestamptz,
    started_at      timestamptz,
    ended_at        timestamptz,
    created_by      uuid        NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    version         int         NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, branch_id, day, number),
    UNIQUE (tenant_id, idempotency_key),
    FOREIGN KEY (tenant_id, branch_id)       REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, patient_id)      REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, practitioner_id) REFERENCES clinic.practitioners (tenant_id, id),
    FOREIGN KEY (tenant_id, service_id)      REFERENCES clinic.services (tenant_id, id),
    FOREIGN KEY (tenant_id, appointment_id)  REFERENCES sched.appointments (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)      REFERENCES core.users (tenant_id, id)
);
CREATE UNIQUE INDEX queue_tickets_appointment_uq ON sched.queue_tickets (tenant_id, appointment_id) WHERE appointment_id IS NOT NULL AND status <> 'undone';
CREATE INDEX queue_tickets_patient_idx ON sched.queue_tickets (tenant_id, patient_id);
CREATE TRIGGER queue_tickets_touch BEFORE UPDATE ON sched.queue_tickets FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('sched.queue_tickets');

CREATE TABLE sched.recalls (
    id              uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid        NOT NULL,
    branch_id       uuid        NOT NULL,
    patient_id      uuid        NOT NULL,
    practitioner_id uuid,
    reason          text        NOT NULL CHECK (length(reason) BETWEEN 1 AND 200),
    due_on          date        NOT NULL,
    status          text        NOT NULL DEFAULT 'due' CHECK (status IN ('due', 'contacted', 'booked', 'dismissed')),
    appointment_id  uuid,
    created_by      uuid        NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    version         int         NOT NULL DEFAULT 1,
    CHECK ((status = 'booked') = (appointment_id IS NOT NULL)),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, branch_id)       REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, patient_id)      REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, practitioner_id) REFERENCES clinic.practitioners (tenant_id, id),
    FOREIGN KEY (tenant_id, appointment_id)  REFERENCES sched.appointments (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)      REFERENCES core.users (tenant_id, id)
);
CREATE INDEX recalls_due_idx     ON sched.recalls (tenant_id, branch_id, due_on) WHERE status IN ('due', 'contacted');
CREATE INDEX recalls_patient_idx ON sched.recalls (tenant_id, patient_id);
CREATE TRIGGER recalls_touch BEFORE UPDATE ON sched.recalls FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('sched.recalls');

-- ---- Email about appointments: what to send, never the text or the address (P-1). The text is
-- written when it is sent, so it always says the current time.
CREATE TABLE core.notifications (
    id             uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id      uuid        NOT NULL,
    branch_id      uuid        NOT NULL,
    kind           text        NOT NULL CHECK (kind IN ('booked', 'moved', 'cancelled', 'reminder', 'day_sheet')),
    appointment_id uuid,
    starts_at      timestamptz, -- the time the message is about
    hours_before   int,         -- reminders
    day             date,       -- the morning message to a practitioner
    practitioner_id uuid,
    status         text        NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
    attempts       int         NOT NULL DEFAULT 0,
    next_try_at    timestamptz NOT NULL DEFAULT now(),
    link_hash      bytea       UNIQUE CHECK (length(link_hash) = 32), -- "I will come"
    created_at     timestamptz NOT NULL DEFAULT now(),
    finished_at    timestamptz,
    CHECK ((kind = 'day_sheet') = (day IS NOT NULL) AND (day IS NULL) = (practitioner_id IS NULL) AND (kind = 'day_sheet') = (appointment_id IS NULL) AND (appointment_id IS NULL) = (starts_at IS NULL)),
    CHECK ((kind = 'reminder') = (hours_before IS NOT NULL)),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, branch_id)       REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, practitioner_id) REFERENCES clinic.practitioners (tenant_id, id),
    FOREIGN KEY (tenant_id, appointment_id) REFERENCES sched.appointments (tenant_id, id)
);
CREATE INDEX notifications_pending_idx     ON core.notifications (next_try_at) WHERE status = 'queued';
CREATE INDEX notifications_appointment_idx ON core.notifications (tenant_id, appointment_id);
-- Made at most once, however often the job runs and on however many servers.
CREATE UNIQUE INDEX notifications_reminder_uq  ON core.notifications (tenant_id, appointment_id, starts_at, hours_before) WHERE kind = 'reminder';
CREATE UNIQUE INDEX notifications_day_sheet_uq ON core.notifications (tenant_id, branch_id, day, practitioner_id) WHERE kind = 'day_sheet';
CALL core.isolate_table('core.notifications');

-- Account emails (invitations, password links) that the mail server did not take at once. They
-- hold a secret link, so they are encrypted by the API and emptied as soon as they are sent.
CREATE TABLE core.mail_retries (
    id          uuid        PRIMARY KEY,
    sealed      text,
    attempts    int         NOT NULL DEFAULT 1,
    next_try_at timestamptz NOT NULL DEFAULT now() + interval '1 minute',
    expires_at  timestamptz NOT NULL, -- when its link stops working
    created_at  timestamptz NOT NULL DEFAULT now(),
    sent_at     timestamptz
);
CREATE INDEX mail_retries_pending_idx ON core.mail_retries (next_try_at) WHERE sealed IS NOT NULL;

-- ---- What the app functions may touch (still subject to RLS) -------------------------------
GRANT SELECT, INSERT ON sched.appointment_series, sched.appointment_events, core.notifications TO rivecore_exec;
GRANT SELECT, INSERT, UPDATE ON sched.appointments, sched.queue_tickets, sched.recalls TO rivecore_exec;

INSERT INTO meta.schema_migrations (version, name) VALUES ('006', 'scheduling');
COMMIT;
