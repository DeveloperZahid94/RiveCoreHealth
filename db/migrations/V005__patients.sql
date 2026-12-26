-- =============================================================================
-- V005: files, clinical access log, patients and what belongs to them (docs 9.2, Phase 3).
-- Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '005') THEN
        RAISE EXCEPTION 'Migration V005 is already applied';
    END IF;
END $$;

-- ---- Files. The bytes are in the file store under <tenant_id>/<id>; here is what they are.
CREATE TABLE core.media_files (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL REFERENCES core.tenants (id),
    mime        text        NOT NULL CHECK (mime IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
    size_bytes  int         NOT NULL CHECK (size_bytes > 0),
    sha256      bytea       NOT NULL CHECK (length(sha256) = 32),
    -- NULL: uploaded, not used yet. Set once, by the record that uses the file.
    used_as     text        CHECK (used_as IN ('document', 'photo', 'logo')),
    created_by  uuid        NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by) REFERENCES core.users (tenant_id, id)
);
CALL core.isolate_table('core.media_files');
ALTER TABLE core.tenants ADD COLUMN logo_file_id uuid;
ALTER TABLE core.tenants ADD FOREIGN KEY (id, logo_file_id) REFERENCES core.media_files (tenant_id, id);

-- ---- Patients: one record in the whole clinic, whichever branch registered them ------------
CREATE TABLE patient.patients (
    id                 uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id          uuid        NOT NULL,
    branch_id          uuid        NOT NULL, -- where they were registered
    mrn                text        NOT NULL,
    full_name          text        NOT NULL CHECK (length(full_name) BETWEEN 1 AND 160),
    sex                text        NOT NULL CHECK (sex IN ('female', 'male', 'other', 'unknown')),
    birth_date         date        NOT NULL CHECK (birth_date >= '1880-01-01'),
    birth_estimated    boolean     NOT NULL DEFAULT false, -- worked out from an age
    phone              text        NOT NULL CHECK (length(phone) BETWEEN 5 AND 40),
    phone_digits       text        NOT NULL GENERATED ALWAYS AS (regexp_replace(phone, '\D', '', 'g')) STORED,
    email              text        CHECK (length(email) <= 254),
    address            text        CHECK (length(address) <= 500),
    status             text        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'deceased')),
    no_known_allergies boolean     NOT NULL DEFAULT false, -- asked, and there are none
    restricted         boolean     NOT NULL DEFAULT false,
    photo_file_id      uuid,
    merged_into        uuid,
    created_by         uuid        NOT NULL,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    version            int         NOT NULL DEFAULT 1,
    CHECK (merged_into <> id),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, mrn),
    FOREIGN KEY (tenant_id, branch_id)     REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, photo_file_id) REFERENCES core.media_files (tenant_id, id),
    FOREIGN KEY (tenant_id, merged_into)   REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)    REFERENCES core.users (tenant_id, id)
);
CREATE INDEX patients_name_idx   ON patient.patients (tenant_id, lower(full_name), birth_date);
CREATE INDEX patients_phone_idx  ON patient.patients (tenant_id, right(phone_digits, 9));
CREATE INDEX patients_merged_idx ON patient.patients (tenant_id, merged_into) WHERE merged_into IS NOT NULL;
CREATE TRIGGER patients_touch BEFORE UPDATE ON patient.patients FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('patient.patients');

CREATE TABLE patient.identifiers (
    tenant_id   uuid NOT NULL,
    patient_id  uuid NOT NULL,
    kind        text NOT NULL CHECK (kind IN ('national_id', 'passport', 'insurance', 'other')),
    value       text NOT NULL CHECK (length(value) BETWEEN 1 AND 60),
    PRIMARY KEY (tenant_id, patient_id, kind),
    FOREIGN KEY (tenant_id, patient_id) REFERENCES patient.patients (tenant_id, id)
);
CREATE UNIQUE INDEX identifiers_value_uq ON patient.identifiers (tenant_id, kind, lower(value)) WHERE kind IN ('national_id', 'passport');
CREATE INDEX identifiers_search_idx ON patient.identifiers (tenant_id, lower(value));
CALL core.isolate_table('patient.identifiers');

-- Emergency contacts, next of kin, guardians.
CREATE TABLE patient.contacts (
    tenant_id   uuid     NOT NULL,
    patient_id  uuid     NOT NULL,
    position    smallint NOT NULL,
    full_name   text     NOT NULL CHECK (length(full_name) BETWEEN 1 AND 160),
    relation    text     NOT NULL CHECK (length(relation) BETWEEN 1 AND 60),
    phone       text     CHECK (length(phone) <= 40),
    guardian    boolean  NOT NULL DEFAULT false, -- may decide for the patient
    PRIMARY KEY (tenant_id, patient_id, position),
    FOREIGN KEY (tenant_id, patient_id) REFERENCES patient.patients (tenant_id, id)
);
CALL core.isolate_table('patient.contacts');

-- Medical background. `allergy` and `alert` are on the banner for everyone who sees the
-- patient; the other kinds are clinical and need emr.view.
CREATE TABLE patient.health_items (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL,
    patient_id  uuid        NOT NULL,
    kind        text        NOT NULL CHECK (kind IN ('allergy', 'alert', 'condition', 'medication', 'surgery', 'family', 'social')),
    name        text        NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
    detail      text        CHECK (length(detail) <= 500), -- reaction, dose, when, who
    severity    text        CHECK (severity IN ('mild', 'moderate', 'severe', 'unknown')),
    ended_at    timestamptz, -- resolved, stopped or entered by mistake; never deleted
    created_by  uuid        NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    version     int         NOT NULL DEFAULT 1,
    CHECK ((kind = 'allergy') = (severity IS NOT NULL)),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, patient_id) REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by) REFERENCES core.users (tenant_id, id)
);
CREATE INDEX health_items_patient_idx ON patient.health_items (tenant_id, patient_id);
CREATE TRIGGER health_items_touch BEFORE UPDATE ON patient.health_items FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('patient.health_items');

-- `clinical`, `lab_result`, `imaging` and `referral` need emr.view.
CREATE TABLE patient.documents (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL,
    patient_id  uuid        NOT NULL,
    file_id     uuid        NOT NULL,
    category    text        NOT NULL CHECK (category IN ('clinical', 'lab_result', 'imaging', 'referral', 'consent', 'identification', 'insurance', 'other')),
    title       text        NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
    dated       date        NOT NULL,
    archived_at timestamptz,
    created_by  uuid        NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, file_id),
    FOREIGN KEY (tenant_id, patient_id) REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, file_id)    REFERENCES core.media_files (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by) REFERENCES core.users (tenant_id, id)
);
CREATE INDEX documents_patient_idx ON patient.documents (tenant_id, patient_id);
CALL core.isolate_table('patient.documents');

CREATE TABLE patient.consents (
    id           uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id    uuid        NOT NULL,
    patient_id   uuid        NOT NULL,
    kind         text        NOT NULL CHECK (kind IN ('treatment', 'data_processing', 'marketing', 'photography')),
    given_on     date        NOT NULL,
    given_by     text        CHECK (length(given_by) <= 160), -- a guardian, when not the patient
    document_id  uuid,       -- the signed form
    created_by   uuid        NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    withdrawn_at timestamptz,
    withdrawn_by uuid,
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, patient_id)   REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, document_id)  REFERENCES patient.documents (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)   REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, withdrawn_by) REFERENCES core.users (tenant_id, id)
);
CREATE UNIQUE INDEX consents_current_uq ON patient.consents (tenant_id, patient_id, kind) WHERE withdrawn_at IS NULL;
CREATE INDEX consents_patient_idx ON patient.consents (tenant_id, patient_id);
CALL core.isolate_table('patient.consents');

-- Who may open a restricted record, besides the owners.
CREATE TABLE patient.restricted_to (
    tenant_id   uuid NOT NULL,
    patient_id  uuid NOT NULL,
    user_id     uuid NOT NULL,
    PRIMARY KEY (tenant_id, patient_id, user_id),
    FOREIGN KEY (tenant_id, patient_id) REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, user_id)    REFERENCES core.users (tenant_id, id)
);
CALL core.isolate_table('patient.restricted_to');

-- What a merge moved, so that it can be taken back (C-8).
CREATE TABLE patient.merges (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL,
    source_id   uuid        NOT NULL,
    target_id   uuid        NOT NULL,
    moved       jsonb       NOT NULL,
    created_by  uuid        NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    undone_at   timestamptz,
    undone_by   uuid,
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, source_id)  REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, target_id)  REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by) REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, undone_by)  REFERENCES core.users (tenant_id, id)
);
CREATE UNIQUE INDEX merges_current_uq ON patient.merges (tenant_id, source_id) WHERE undone_at IS NULL;
CALL core.isolate_table('patient.merges');

-- ---- Who opened which patient's record (C-5): append-only -----------------------------------
CREATE TABLE core.access_log (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL,
    patient_id  uuid        NOT NULL,
    user_id     uuid        NOT NULL,
    purpose     text        NOT NULL CHECK (purpose IN ('record', 'document')),
    entity_id   uuid,
    restricted  boolean     NOT NULL,
    ip          inet,
    request_id  text,
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, patient_id) REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, user_id)    REFERENCES core.users (tenant_id, id)
);
CREATE INDEX access_log_patient_idx ON core.access_log (tenant_id, patient_id, created_at DESC);
CREATE INDEX access_log_time_idx    ON core.access_log (tenant_id, created_at DESC);
CREATE TRIGGER access_log_append_only BEFORE UPDATE OR DELETE ON core.access_log
    FOR EACH ROW EXECUTE FUNCTION core.tg_append_only();
CALL core.isolate_table('core.access_log');

-- ---- What the app functions may touch (still subject to RLS) -------------------------------
GRANT UPDATE (logo_file_id) ON core.tenants TO rivecore_exec;
GRANT SELECT, INSERT, UPDATE ON core.media_files, patient.patients, patient.health_items, patient.documents, patient.consents, patient.merges TO rivecore_exec;
GRANT INSERT ON core.access_log TO rivecore_exec;
-- Lists that belong to one patient and are replaced as a whole (D-6).
GRANT SELECT, INSERT, DELETE ON patient.identifiers, patient.contacts, patient.restricted_to TO rivecore_exec;

INSERT INTO meta.schema_migrations (version, name) VALUES ('005', 'patients');
COMMIT;
