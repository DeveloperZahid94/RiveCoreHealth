-- =============================================================================
-- V004: opening hours, rooms, services, practitioners, schedules, taxes, payment
-- methods, document numbers, category packs (docs 9.2, Phase 2).
-- Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '004') THEN
        RAISE EXCEPTION 'Migration V004 is already applied';
    END IF;
END $$;

-- ---- Branches: when they are open. Local time; weekday 1 = Monday. A break is a gap between two rows.
CREATE TABLE core.branch_hours (
    tenant_id   uuid     NOT NULL,
    branch_id   uuid     NOT NULL,
    weekday     smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
    opens       time     NOT NULL,
    closes      time     NOT NULL,
    CHECK (closes > opens),
    PRIMARY KEY (tenant_id, branch_id, weekday, opens),
    FOREIGN KEY (tenant_id, branch_id) REFERENCES core.branches (tenant_id, id)
);
CALL core.isolate_table('core.branch_hours');
CREATE TABLE core.branch_holidays (
    tenant_id   uuid NOT NULL,
    branch_id   uuid NOT NULL,
    day         date NOT NULL,
    name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
    PRIMARY KEY (tenant_id, branch_id, day),
    FOREIGN KEY (tenant_id, branch_id) REFERENCES core.branches (tenant_id, id)
);
CALL core.isolate_table('core.branch_holidays');

CREATE TABLE clinic.rooms (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL,
    branch_id   uuid        NOT NULL,
    name        text        NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
    kind        text        NOT NULL CHECK (kind IN ('consultation', 'dental_chair', 'procedure')),
    archived_at timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    version     int         NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, branch_id, id),
    FOREIGN KEY (tenant_id, branch_id) REFERENCES core.branches (tenant_id, id)
);
CREATE UNIQUE INDEX rooms_name_uq ON clinic.rooms (tenant_id, branch_id, lower(name)) WHERE archived_at IS NULL;
CREATE TRIGGER rooms_touch BEFORE UPDATE ON clinic.rooms FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('clinic.rooms');

-- ---- Money settings ---------------------------------------------------------------
CREATE TABLE bill.tax_rates (
    id          uuid         PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid         NOT NULL REFERENCES core.tenants (id),
    name        text         NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
    rate        numeric(5,2) NOT NULL CHECK (rate BETWEEN 0 AND 100), -- percent
    archived_at timestamptz,
    created_at  timestamptz  NOT NULL DEFAULT now(),
    updated_at  timestamptz  NOT NULL DEFAULT now(),
    version     int          NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX tax_rates_name_uq ON bill.tax_rates (tenant_id, lower(name)) WHERE archived_at IS NULL;
CREATE TRIGGER tax_rates_touch BEFORE UPDATE ON bill.tax_rates FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('bill.tax_rates');
CREATE TABLE bill.payment_methods (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL REFERENCES core.tenants (id),
    name        text        NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
    kind        text        NOT NULL CHECK (kind IN ('cash', 'card', 'transfer', 'other')),
    archived_at timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    version     int         NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX payment_methods_name_uq ON bill.payment_methods (tenant_id, lower(name)) WHERE archived_at IS NULL;
CREATE TRIGGER payment_methods_touch BEFORE UPDATE ON bill.payment_methods FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('bill.payment_methods');

-- Numbers without gaps (F-5): taken inside the transaction that uses them.
CREATE TABLE core.number_sequences (
    tenant_id   uuid     NOT NULL REFERENCES core.tenants (id),
    kind        text     NOT NULL CHECK (kind IN ('patient', 'invoice', 'receipt', 'purchase_order')),
    prefix      text     NOT NULL CHECK (prefix ~ '^[A-Z0-9/-]{0,10}$'),
    digits      smallint NOT NULL DEFAULT 5 CHECK (digits BETWEEN 3 AND 10),
    next_value  bigint   NOT NULL DEFAULT 1 CHECK (next_value > 0),
    PRIMARY KEY (tenant_id, kind)
);
CALL core.isolate_table('core.number_sequences');

-- ---- Services --------------------------------------------------------------------
CREATE TABLE clinic.service_categories (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL REFERENCES core.tenants (id),
    name        text        NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
    UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX service_categories_name_uq ON clinic.service_categories (tenant_id, lower(name));
CALL core.isolate_table('clinic.service_categories');
CREATE TABLE clinic.services (
    id              uuid          PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid          NOT NULL REFERENCES core.tenants (id),
    category_id     uuid          NOT NULL,
    name            text          NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
    duration_min    int           NOT NULL CHECK (duration_min BETWEEN 5 AND 480),
    price           numeric(12,2) CHECK (price >= 0), -- NULL: no price set yet
    tax_rate_id     uuid,
    portal_bookable boolean       NOT NULL DEFAULT false,
    archived_at     timestamptz,
    created_at      timestamptz   NOT NULL DEFAULT now(),
    updated_at      timestamptz   NOT NULL DEFAULT now(),
    version         int           NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, category_id) REFERENCES clinic.service_categories (tenant_id, id),
    FOREIGN KEY (tenant_id, tax_rate_id) REFERENCES bill.tax_rates (tenant_id, id)
);
CREATE UNIQUE INDEX services_name_uq ON clinic.services (tenant_id, lower(name)) WHERE archived_at IS NULL;
CREATE TRIGGER services_touch BEFORE UPDATE ON clinic.services FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('clinic.services');

-- ---- Practitioners: staff who see patients --------------------------------------------
CREATE TABLE clinic.specialties (
    code          text PRIMARY KEY CHECK (code ~ '^[a-z_]+$'),
    name          text NOT NULL
);
CREATE TABLE clinic.practitioners (
    id              uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid        NOT NULL,
    user_id         uuid        NOT NULL,
    title           text        CHECK (length(title) <= 40),
    registration_no text        CHECK (length(registration_no) <= 60),
    portal_visible  boolean     NOT NULL DEFAULT true,
    archived_at     timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    version         int         NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, user_id),
    FOREIGN KEY (tenant_id, user_id) REFERENCES core.users (tenant_id, id)
);
CREATE TRIGGER practitioners_touch BEFORE UPDATE ON clinic.practitioners FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('clinic.practitioners');
CREATE TABLE clinic.practitioner_specialties (
    tenant_id       uuid NOT NULL,
    practitioner_id uuid NOT NULL,
    specialty_code  text NOT NULL REFERENCES clinic.specialties (code),
    PRIMARY KEY (tenant_id, practitioner_id, specialty_code),
    FOREIGN KEY (tenant_id, practitioner_id) REFERENCES clinic.practitioners (tenant_id, id)
);
CALL core.isolate_table('clinic.practitioner_specialties');
CREATE TABLE clinic.practitioner_services (
    tenant_id       uuid          NOT NULL,
    practitioner_id uuid          NOT NULL,
    service_id      uuid          NOT NULL,
    price           numeric(12,2) CHECK (price >= 0), -- this person's fee; NULL: the service's price
    PRIMARY KEY (tenant_id, practitioner_id, service_id),
    FOREIGN KEY (tenant_id, practitioner_id) REFERENCES clinic.practitioners (tenant_id, id),
    FOREIGN KEY (tenant_id, service_id)      REFERENCES clinic.services (tenant_id, id)
);
CREATE INDEX practitioner_services_service_idx ON clinic.practitioner_services (tenant_id, service_id);
CALL core.isolate_table('clinic.practitioner_services');

-- The normal week, in the branch's local time.
CREATE TABLE clinic.schedules (
    tenant_id       uuid     NOT NULL,
    practitioner_id uuid     NOT NULL,
    branch_id       uuid     NOT NULL,
    weekday         smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
    starts          time     NOT NULL,
    ends            time     NOT NULL,
    room_id         uuid,
    CHECK (ends > starts),
    PRIMARY KEY (tenant_id, practitioner_id, weekday, starts),
    FOREIGN KEY (tenant_id, practitioner_id)    REFERENCES clinic.practitioners (tenant_id, id),
    FOREIGN KEY (tenant_id, branch_id)          REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, branch_id, room_id) REFERENCES clinic.rooms (tenant_id, branch_id, id)
);
CREATE INDEX schedules_branch_idx ON clinic.schedules (tenant_id, branch_id, weekday);
CALL core.isolate_table('clinic.schedules');
-- Differences from the normal week. `leave`: away, whole days or some hours. `extra`: an additional session.
CREATE TABLE clinic.schedule_exceptions (
    id              uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid        NOT NULL,
    practitioner_id uuid        NOT NULL,
    branch_id       uuid,       -- NULL: every branch
    kind            text        NOT NULL CHECK (kind IN ('leave', 'extra')),
    first_day       date        NOT NULL,
    last_day        date        NOT NULL,
    starts          time,       -- NULL: the whole day
    ends            time,
    note            text        CHECK (length(note) <= 200),
    cancelled_at    timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now(),
    created_by      uuid,
    CHECK (last_day BETWEEN first_day AND first_day + 366),
    CHECK ((starts IS NULL) = (ends IS NULL) AND (starts IS NULL OR ends > starts)),
    CHECK (kind <> 'extra' OR (branch_id IS NOT NULL AND starts IS NOT NULL AND first_day = last_day)),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, practitioner_id) REFERENCES clinic.practitioners (tenant_id, id),
    FOREIGN KEY (tenant_id, branch_id)       REFERENCES core.branches (tenant_id, id)
);
CREATE INDEX schedule_exceptions_day_idx ON clinic.schedule_exceptions (tenant_id, practitioner_id, last_day) WHERE cancelled_at IS NULL;
CALL core.isolate_table('clinic.schedule_exceptions');

-- ---- What each category brings. The clinic gets its own copy, which it edits freely. ------
CREATE TABLE clinic.pack_services (
    category_code text NOT NULL REFERENCES core.clinic_categories (code),
    position      int  NOT NULL,
    group_name    text NOT NULL,
    name          text NOT NULL,
    duration_min  int  NOT NULL,
    PRIMARY KEY (category_code, name)
);

-- ---- What the app functions may touch (still subject to RLS) -------------------------------
GRANT SELECT ON clinic.specialties TO rivecore_exec;
GRANT SELECT, INSERT, UPDATE ON clinic.rooms, bill.tax_rates, bill.payment_methods, clinic.services, clinic.practitioners,
                                clinic.schedule_exceptions, core.number_sequences TO rivecore_exec;
GRANT SELECT, INSERT ON clinic.service_categories TO rivecore_exec;
-- Lists that belong to one parent row and are replaced as a whole. The audit log keeps every version.
GRANT SELECT, INSERT, DELETE ON core.branch_hours, core.branch_holidays, clinic.practitioner_specialties,
                                clinic.practitioner_services, clinic.schedules TO rivecore_exec;

INSERT INTO meta.schema_migrations (version, name) VALUES ('004', 'clinic_setup');
COMMIT;
