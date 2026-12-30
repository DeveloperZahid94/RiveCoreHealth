-- =============================================================================
-- V026: reviews by patients (docs 5.12). On the website only after the clinic allowed them.
-- Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '026') THEN
        RAISE EXCEPTION 'Migration V026 is already applied';
    END IF;
END $$;

CREATE TABLE patient.reviews (
    id             uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id      uuid        NOT NULL,
    patient_id     uuid        NOT NULL,
    appointment_id uuid        NOT NULL,                -- only somebody who was there, once for each visit
    stars          smallint    NOT NULL CHECK (stars BETWEEN 1 AND 5),
    comment        text        CHECK (length(comment) BETWEEN 1 AND 1000),
    show_name      boolean     NOT NULL DEFAULT false,  -- first name and one letter; otherwise "A patient"
    status         text        NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'published', 'hidden')),
    reply          text        CHECK (length(reply) BETWEEN 1 AND 500),
    decided_by     uuid,
    decided_at     timestamptz,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    version        int         NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, appointment_id),
    CHECK ((status = 'waiting') = (decided_at IS NULL)),
    FOREIGN KEY (tenant_id, patient_id)     REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, appointment_id) REFERENCES sched.appointments (tenant_id, id),
    FOREIGN KEY (tenant_id, decided_by)     REFERENCES core.users (tenant_id, id)
);
CREATE INDEX reviews_status_idx ON patient.reviews (tenant_id, status, id DESC);
CREATE INDEX reviews_patient_idx ON patient.reviews (tenant_id, patient_id);
CREATE TRIGGER reviews_touch BEFORE UPDATE ON patient.reviews FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('patient.reviews');
GRANT SELECT, INSERT, UPDATE ON patient.reviews TO rivecore_exec;

INSERT INTO meta.schema_migrations (version, name) VALUES ('026', 'reviews');
COMMIT;
