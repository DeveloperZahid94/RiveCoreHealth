-- =============================================================================
-- V017: attendance with a selfie and the place, leave, and salaries that follow from both
-- (docs 1.7 AT, LV, PY). Holidays are the days a branch is closed (core.branch_holidays).
-- Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '017') THEN
        RAISE EXCEPTION 'Migration V017 is already applied';
    END IF;
END $$;
CREATE SCHEMA hr; -- the people who work here
GRANT USAGE ON SCHEMA hr TO rivecore_exec;

-- Who takes part and how they work. NULL: as the whole clinic (settings, section "attendance").
CREATE TABLE hr.people (
    tenant_id   uuid        NOT NULL,
    user_id     uuid        NOT NULL,
    branch_id   uuid        NOT NULL,                   -- whose holidays and payroll
    attendance  boolean     NOT NULL DEFAULT true,
    again       boolean     NOT NULL DEFAULT true,      -- may check in more than once a day
    started_on  date        NOT NULL,
    ended_on    date        CHECK (ended_on >= started_on),
    weekly_off  smallint[]  CHECK (weekly_off <@ ARRAY[1,2,3,4,5,6,7]::smallint[]), -- 1 is Monday
    work_from   time,
    work_to     time,
    agreed_at   timestamptz,                            -- read what is stored, before the first check-in
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    version     int         NOT NULL DEFAULT 1,
    CHECK ((work_from IS NULL) = (work_to IS NULL) AND (work_from IS NULL OR work_to > work_from)),
    PRIMARY KEY (tenant_id, user_id),
    FOREIGN KEY (tenant_id, user_id)   REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, branch_id) REFERENCES core.branches (tenant_id, id)
);
CREATE INDEX people_branch_idx ON hr.people (tenant_id, branch_id);
CREATE TRIGGER people_touch BEFORE UPDATE ON hr.people FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('hr.people');

-- Where a branch is, so that a check-in from somewhere else stands out. It never stops anybody.
CREATE TABLE hr.places (
    tenant_id  uuid         NOT NULL,
    branch_id  uuid         NOT NULL,
    lat        numeric(8,5) NOT NULL CHECK (lat BETWEEN -90 AND 90),
    lng        numeric(8,5) NOT NULL CHECK (lng BETWEEN -180 AND 180),
    radius_m   int          NOT NULL DEFAULT 200 CHECK (radius_m BETWEEN 50 AND 5000),
    updated_at timestamptz  NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, branch_id),
    FOREIGN KEY (tenant_id, branch_id) REFERENCES core.branches (tenant_id, id)
);
CALL core.isolate_table('hr.places');

-- From a check-in to a check-out. The time is always the server's.
CREATE TABLE hr.shifts (
    id           uuid         PRIMARY KEY DEFAULT uuidv7(),
    tenant_id    uuid         NOT NULL,
    user_id      uuid         NOT NULL,
    branch_id    uuid         NOT NULL,
    day          date         NOT NULL, -- of the check-in, on the clock of the branch
    in_at        timestamptz  NOT NULL,
    out_at       timestamptz,
    missed_out   boolean      NOT NULL DEFAULT false, -- forgot to check out: a manager writes the time
    in_lat       numeric(8,5), in_lng numeric(8,5), in_accuracy int, in_away_m int,
    out_lat      numeric(8,5), out_lng numeric(8,5), out_accuracy int, out_away_m int,
    in_photo     uuid, out_photo uuid,
    in_note      text         CHECK (length(in_note) <= 200), -- why without a picture or a place
    out_note     text         CHECK (length(out_note) <= 200),
    traces_gone  boolean      NOT NULL DEFAULT false, -- pictures and places deleted after the time the clinic set
    changed_by   uuid,        -- entered or corrected by a manager
    change_note  text         CHECK (length(change_note) <= 300),
    cancelled_at timestamptz,
    created_at   timestamptz  NOT NULL DEFAULT now(),
    updated_at   timestamptz  NOT NULL DEFAULT now(),
    version      int          NOT NULL DEFAULT 1,
    CHECK (out_at > in_at AND out_at < in_at + interval '24 hours'),
    CHECK (NOT (missed_out AND out_at IS NOT NULL)),
    CHECK ((changed_by IS NULL) = (change_note IS NULL)),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, user_id)    REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, branch_id)  REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, in_photo)   REFERENCES core.media_files (tenant_id, id),
    FOREIGN KEY (tenant_id, out_photo)  REFERENCES core.media_files (tenant_id, id),
    FOREIGN KEY (tenant_id, changed_by) REFERENCES core.users (tenant_id, id)
);
CREATE UNIQUE INDEX shifts_open_uq ON hr.shifts (tenant_id, user_id) WHERE out_at IS NULL AND NOT missed_out AND cancelled_at IS NULL;
CREATE INDEX shifts_day_idx ON hr.shifts (tenant_id, user_id, day) WHERE cancelled_at IS NULL;
CREATE INDEX shifts_traces_idx ON hr.shifts (in_at) WHERE NOT traces_gone;
CREATE TRIGGER shifts_touch BEFORE UPDATE ON hr.shifts FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('hr.shifts');

CREATE TABLE hr.leave_types (
    id            uuid         PRIMARY KEY DEFAULT uuidv7(),
    tenant_id     uuid         NOT NULL REFERENCES core.tenants (id),
    name          text         NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
    paid          boolean      NOT NULL,
    days_per_year numeric(4,1) CHECK (days_per_year BETWEEN 0 AND 366), -- NULL: without a limit
    archived_at   timestamptz,
    created_at    timestamptz  NOT NULL DEFAULT now(),
    updated_at    timestamptz  NOT NULL DEFAULT now(),
    version       int          NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX leave_types_name_uq ON hr.leave_types (tenant_id, lower(name)) WHERE archived_at IS NULL;
CREATE TRIGGER leave_types_touch BEFORE UPDATE ON hr.leave_types FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('hr.leave_types');
INSERT INTO hr.leave_types (tenant_id, name, paid, days_per_year)
SELECT t.id, x.name, x.paid, x.days FROM core.tenants t CROSS JOIN (VALUES ('Annual leave', true, 12), ('Sick leave', true, 8), ('Unpaid leave', false, NULL)) x (name, paid, days);

-- Another number of days for one person in one year.
CREATE TABLE hr.leave_allowances (
    tenant_id  uuid         NOT NULL,
    user_id    uuid         NOT NULL,
    type_id    uuid         NOT NULL,
    year       int          NOT NULL CHECK (year BETWEEN 2020 AND 2100),
    days       numeric(4,1) NOT NULL CHECK (days BETWEEN 0 AND 366),
    updated_at timestamptz  NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, user_id, type_id, year),
    FOREIGN KEY (tenant_id, user_id) REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, type_id) REFERENCES hr.leave_types (tenant_id, id)
);
CALL core.isolate_table('hr.leave_allowances');

CREATE TABLE hr.leaves (
    id            uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id     uuid        NOT NULL,
    user_id       uuid        NOT NULL,
    type_id       uuid        NOT NULL,
    first_day     date        NOT NULL,
    last_day      date        NOT NULL,
    half_day      boolean     NOT NULL DEFAULT false,
    note          text        CHECK (length(note) <= 300),
    status        text        NOT NULL DEFAULT 'asked' CHECK (status IN ('asked', 'approved', 'refused', 'cancelled')),
    decided_by    uuid,
    decided_at    timestamptz,
    answer        text        CHECK (length(answer) <= 300),
    exception_id  uuid,       -- in the schedule of a practitioner, so that nobody is booked
    created_by    uuid        NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    version       int         NOT NULL DEFAULT 1,
    CHECK (last_day BETWEEN first_day AND first_day + 366),
    CHECK (NOT half_day OR first_day = last_day),
    CHECK (extract(year FROM first_day) = extract(year FROM last_day)), -- days are counted by year
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, user_id)      REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, type_id)      REFERENCES hr.leave_types (tenant_id, id),
    FOREIGN KEY (tenant_id, decided_by)   REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, exception_id) REFERENCES clinic.schedule_exceptions (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)   REFERENCES core.users (tenant_id, id)
);
CREATE INDEX leaves_person_idx ON hr.leaves (tenant_id, user_id, first_day);
CREATE INDEX leaves_asked_idx ON hr.leaves (tenant_id) WHERE status = 'asked';
CREATE TRIGGER leaves_touch BEFORE UPDATE ON hr.leaves FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('hr.leaves');

-- ---- Salaries -------------------------------------------------------------------------------------
CREATE TABLE hr.pay (
    tenant_id     uuid          NOT NULL,
    user_id       uuid          NOT NULL,
    kind          text          NOT NULL CHECK (kind IN ('monthly', 'daily', 'hourly')),
    rate          numeric(12,2) NOT NULL CHECK (rate >= 0),
    overtime_rate numeric(12,2) CHECK (overtime_rate >= 0),        -- for an hour above the clinic's full day. NULL: not paid
    extra_days    boolean       NOT NULL DEFAULT false,            -- a day worked on a day off is paid on top of a monthly salary
    additions     jsonb         NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(additions) = 'array'),   -- every month: [{name, amount}]
    deductions    jsonb         NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(deductions) = 'array'),
    updated_at    timestamptz   NOT NULL DEFAULT now(),
    version       int           NOT NULL DEFAULT 1,
    PRIMARY KEY (tenant_id, user_id),
    FOREIGN KEY (tenant_id, user_id) REFERENCES hr.people (tenant_id, user_id)
);
CREATE TRIGGER pay_touch BEFORE UPDATE ON hr.pay FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('hr.pay');

CREATE TABLE hr.pay_extras (
    id              uuid          PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid          NOT NULL,
    user_id         uuid          NOT NULL,
    month           date          NOT NULL CHECK (extract(day FROM month) = 1),
    kind            text          NOT NULL CHECK (kind IN ('bonus', 'deduction', 'advance')), -- an advance is money given now
    amount          numeric(12,2) NOT NULL CHECK (amount > 0),
    note            text          CHECK (length(note) <= 200),
    expense_id      uuid,
    idempotency_key uuid          NOT NULL,
    created_by      uuid          NOT NULL,
    created_at      timestamptz   NOT NULL DEFAULT now(),
    cancelled_at    timestamptz,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, idempotency_key),
    FOREIGN KEY (tenant_id, user_id)    REFERENCES hr.pay (tenant_id, user_id),
    FOREIGN KEY (tenant_id, expense_id) REFERENCES bill.expenses (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by) REFERENCES core.users (tenant_id, id)
);
CREATE INDEX pay_extras_month_idx ON hr.pay_extras (tenant_id, user_id, month) WHERE cancelled_at IS NULL;
CALL core.isolate_table('hr.pay_extras');

-- A month of a branch. Until it is approved it is worked out live; then the slips do not change any more.
CREATE TABLE hr.pay_runs (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL,
    branch_id   uuid        NOT NULL,
    month       date        NOT NULL CHECK (extract(day FROM month) = 1),
    approved_by uuid        NOT NULL,
    approved_at timestamptz NOT NULL DEFAULT now(),
    reopened_at timestamptz, -- its slips are history; the month gets a new run
    reopened_by uuid,
    reason      text        CHECK (length(reason) <= 300),
    paid_on     date,
    paid_by     uuid,
    method_id   uuid,
    expense_id  uuid,        -- one for the whole branch: single salaries are not in the expenses
    updated_at  timestamptz NOT NULL DEFAULT now(),
    version     int         NOT NULL DEFAULT 1,
    CHECK ((paid_on IS NULL) = (paid_by IS NULL) AND (paid_on IS NULL OR reopened_at IS NULL)),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, branch_id)   REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, approved_by) REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, reopened_by) REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, paid_by)     REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, method_id)   REFERENCES bill.payment_methods (tenant_id, id),
    FOREIGN KEY (tenant_id, expense_id)  REFERENCES bill.expenses (tenant_id, id)
);
CREATE UNIQUE INDEX pay_runs_month_uq ON hr.pay_runs (tenant_id, branch_id, month) WHERE reopened_at IS NULL;
CREATE TRIGGER pay_runs_touch BEFORE UPDATE ON hr.pay_runs FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('hr.pay_runs');

CREATE TABLE hr.pay_slips (
    id        uuid          PRIMARY KEY DEFAULT uuidv7(),
    tenant_id uuid          NOT NULL,
    run_id    uuid          NOT NULL,
    user_id   uuid          NOT NULL,
    gross     numeric(12,2) NOT NULL,
    net       numeric(12,2) NOT NULL CHECK (net >= 0),
    detail    jsonb         NOT NULL, -- as core.pay_calc answered that day
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, run_id, user_id),
    FOREIGN KEY (tenant_id, run_id)  REFERENCES hr.pay_runs (tenant_id, id),
    FOREIGN KEY (tenant_id, user_id) REFERENCES core.users (tenant_id, id)
);
CREATE INDEX pay_slips_person_idx ON hr.pay_slips (tenant_id, user_id);
CREATE TRIGGER pay_slips_append_only BEFORE UPDATE OR DELETE ON hr.pay_slips FOR EACH ROW EXECUTE FUNCTION core.tg_append_only();
CALL core.isolate_table('hr.pay_slips');

GRANT SELECT, INSERT, UPDATE ON hr.people, hr.places, hr.shifts, hr.leave_types, hr.leave_allowances, hr.leaves, hr.pay, hr.pay_runs TO rivecore_exec;
GRANT DELETE ON hr.places, hr.leave_allowances TO rivecore_exec;
GRANT SELECT, INSERT ON hr.pay_extras, hr.pay_slips TO rivecore_exec;
GRANT UPDATE (cancelled_at) ON hr.pay_extras TO rivecore_exec;

INSERT INTO meta.schema_migrations (version, name) VALUES ('017', 'team');
COMMIT;
