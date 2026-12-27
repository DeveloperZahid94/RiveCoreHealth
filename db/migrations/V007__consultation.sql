-- =============================================================================
-- V007: visits, vitals, clinical templates, prescriptions, letters, and the first part of the
-- item list (docs 9.2, Phase 5).
-- Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '007') THEN
        RAISE EXCEPTION 'Migration V007 is already applied';
    END IF;
END $$;

-- ---- Wider lists in earlier tables --------------------------------------------------------
ALTER TABLE core.number_sequences DROP CONSTRAINT number_sequences_kind_check,
    ADD CONSTRAINT number_sequences_kind_check CHECK (kind IN ('patient', 'invoice', 'receipt', 'purchase_order', 'prescription'));
INSERT INTO core.number_sequences (tenant_id, kind, prefix) SELECT id, 'prescription', 'RX-' FROM core.tenants;
ALTER TABLE core.media_files DROP CONSTRAINT media_files_used_as_check,
    ADD CONSTRAINT media_files_used_as_check CHECK (used_as IN ('document', 'photo', 'logo', 'signature'));
ALTER TABLE core.access_log DROP CONSTRAINT access_log_purpose_check,
    ADD CONSTRAINT access_log_purpose_check CHECK (purpose IN ('record', 'document', 'visit', 'prescription'));
ALTER TABLE clinic.practitioners ADD COLUMN signature_file_id uuid,
    ADD FOREIGN KEY (tenant_id, signature_file_id) REFERENCES core.media_files (tenant_id, id);

-- ---- Medicines ---------------------------------------------------------------------------------
-- The platform's list: generic medicines and the allergy groups they belong to. No doses (C-9).
CREATE TABLE inv.allergy_groups (
    code    text   PRIMARY KEY CHECK (code ~ '^[a-z_]+$'),
    words   text[] NOT NULL -- lower case; how the group or its members are written in an allergy
);
CREATE TABLE inv.medicines (
    code              text    PRIMARY KEY CHECK (code ~ '^[a-z0-9_-]+$'),
    generic_name      text    NOT NULL,
    strength          text,
    form              text    NOT NULL,
    allergy_groups    text[]  NOT NULL DEFAULT '{}',
    prescription_only boolean NOT NULL DEFAULT true
);
-- What the clinic uses. Phase 7 adds stock to it.
CREATE TABLE inv.items (
    id                uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id         uuid        NOT NULL REFERENCES core.tenants (id),
    kind              text        NOT NULL DEFAULT 'medicine' CHECK (kind IN ('medicine', 'consumable', 'material', 'retail')),
    name              text        NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
    generic_name      text        CHECK (length(generic_name) <= 160),
    strength          text        CHECK (length(strength) <= 60),
    form              text        CHECK (length(form) <= 60),
    medicine_code     text        REFERENCES inv.medicines (code), -- makes the allergy check reliable
    prescription_only boolean     NOT NULL DEFAULT false,
    archived_at       timestamptz,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now(),
    version           int         NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX items_name_uq ON inv.items (tenant_id, lower(name), lower(coalesce(strength, '')), lower(coalesce(form, ''))) WHERE archived_at IS NULL;
CREATE TRIGGER items_touch BEFORE UPDATE ON inv.items FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('inv.items');

-- ---- Clinical templates ---------------------------------------------------------------------------
CREATE TABLE emr.icd10 (
    code text PRIMARY KEY,
    name text NOT NULL
);
CREATE TABLE clinic.pack_templates (
    category_code text  NOT NULL REFERENCES core.clinic_categories (code),
    name          text  NOT NULL,
    position      int   NOT NULL,
    definition    jsonb NOT NULL,
    PRIMARY KEY (category_code, name)
);
CREATE TABLE emr.form_templates (
    id             uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id      uuid        NOT NULL REFERENCES core.tenants (id),
    name           text        NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
    category_code  text        REFERENCES core.clinic_categories (code), -- the pack it came from
    current_number int         NOT NULL DEFAULT 1,
    archived_at    timestamptz,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    version        int         NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX form_templates_name_uq ON emr.form_templates (tenant_id, lower(name)) WHERE archived_at IS NULL;
CREATE TRIGGER form_templates_touch BEFORE UPDATE ON emr.form_templates FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('emr.form_templates');
-- An answer stays with the questions it was given to (C-6), so a version never changes.
CREATE TABLE emr.form_template_versions (
    tenant_id   uuid        NOT NULL,
    template_id uuid        NOT NULL,
    number      int         NOT NULL,
    definition  jsonb       NOT NULL CHECK (jsonb_typeof(definition -> 'sections') = 'array' AND length(definition::text) <= 60000),
    created_by  uuid,       -- NULL: from the pack
    created_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, template_id, number),
    FOREIGN KEY (tenant_id, template_id) REFERENCES emr.form_templates (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)  REFERENCES core.users (tenant_id, id)
);
CREATE TRIGGER form_template_versions_append_only BEFORE UPDATE OR DELETE ON emr.form_template_versions FOR EACH ROW EXECUTE FUNCTION core.tg_append_only();
CALL core.isolate_table('emr.form_template_versions');

-- ---- Visits -----------------------------------------------------------------------------------------
CREATE TABLE emr.encounters (
    id               uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id        uuid        NOT NULL,
    branch_id        uuid        NOT NULL,
    patient_id       uuid        NOT NULL,
    practitioner_id  uuid        NOT NULL,
    ticket_id        uuid,
    visit_at         timestamptz NOT NULL, -- when it took place; created_at is when it was entered (C-12)
    status           text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'signed', 'discarded')),
    writer_id        uuid        NOT NULL, -- the one person who may write now (C-13)
    template_id      uuid,
    template_number  int,
    answers          jsonb       NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(answers) = 'object' AND length(answers::text) <= 200000),
    signed_at        timestamptz,
    signed_by        uuid,
    created_by       uuid        NOT NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    version          int         NOT NULL DEFAULT 1,
    CHECK ((status = 'signed') = (signed_at IS NOT NULL) AND (signed_at IS NULL) = (signed_by IS NULL)),
    CHECK ((template_id IS NULL) = (template_number IS NULL)),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, branch_id)       REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, patient_id)      REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, practitioner_id) REFERENCES clinic.practitioners (tenant_id, id),
    FOREIGN KEY (tenant_id, ticket_id)       REFERENCES sched.queue_tickets (tenant_id, id),
    FOREIGN KEY (tenant_id, template_id, template_number) REFERENCES emr.form_template_versions (tenant_id, template_id, number),
    FOREIGN KEY (tenant_id, writer_id)       REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, signed_by)       REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)      REFERENCES core.users (tenant_id, id)
);
CREATE UNIQUE INDEX encounters_ticket_uq     ON emr.encounters (tenant_id, ticket_id) WHERE ticket_id IS NOT NULL AND status <> 'discarded';
CREATE INDEX encounters_patient_idx          ON emr.encounters (tenant_id, patient_id, visit_at DESC);
CREATE INDEX encounters_open_idx             ON emr.encounters (tenant_id, practitioner_id) WHERE status = 'open';

-- C-1: once signed or discarded, nothing changes. Only a patient merge may move it to the other record.
CREATE FUNCTION emr.tg_encounter_locked() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF TG_OP = 'DELETE' OR (OLD.status <> 'open' AND to_jsonb(NEW) - 'patient_id' IS DISTINCT FROM to_jsonb(OLD) - 'patient_id') THEN
        RAISE EXCEPTION 'This visit is signed. Write an addendum instead.' USING ERRCODE = 'RC422', HINT = 'encounter_signed';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER encounters_locked BEFORE UPDATE OR DELETE ON emr.encounters FOR EACH ROW EXECUTE FUNCTION emr.tg_encounter_locked();
CREATE TRIGGER encounters_touch  BEFORE UPDATE ON emr.encounters FOR EACH ROW WHEN (OLD.status = 'open') EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('emr.encounters');

-- What belongs to the note follows its lock.
CREATE FUNCTION emr.tg_part_locked() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_encounter uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.encounter_id ELSE NEW.encounter_id END;
BEGIN
    IF (SELECT status FROM emr.encounters WHERE id = v_encounter) <> 'open' OR (TG_OP = 'UPDATE' AND OLD.encounter_id <> NEW.encounter_id) THEN
        RAISE EXCEPTION 'This visit is signed. Write an addendum instead.' USING ERRCODE = 'RC422', HINT = 'encounter_signed';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

CREATE TABLE emr.diagnoses (
    id           uuid     PRIMARY KEY DEFAULT uuidv7(),
    tenant_id    uuid     NOT NULL,
    encounter_id uuid     NOT NULL,
    position     smallint NOT NULL, -- 1 is the main one
    name         text     NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
    icd10_code   text     REFERENCES emr.icd10 (code),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, encounter_id, position),
    FOREIGN KEY (tenant_id, encounter_id) REFERENCES emr.encounters (tenant_id, id)
);
CREATE TRIGGER diagnoses_locked BEFORE INSERT OR UPDATE OR DELETE ON emr.diagnoses FOR EACH ROW EXECUTE FUNCTION emr.tg_part_locked();
CALL core.isolate_table('emr.diagnoses');

-- What was done, as services, so that it can be billed (Phase 6).
CREATE TABLE emr.encounter_procedures (
    id           uuid     PRIMARY KEY DEFAULT uuidv7(),
    tenant_id    uuid     NOT NULL,
    encounter_id uuid     NOT NULL,
    position     smallint NOT NULL,
    service_id   uuid     NOT NULL,
    quantity     smallint NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 99),
    note         text     CHECK (length(note) <= 300),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, encounter_id, position),
    FOREIGN KEY (tenant_id, encounter_id) REFERENCES emr.encounters (tenant_id, id),
    FOREIGN KEY (tenant_id, service_id)   REFERENCES clinic.services (tenant_id, id)
);
CREATE TRIGGER encounter_procedures_locked BEFORE INSERT OR UPDATE OR DELETE ON emr.encounter_procedures FOR EACH ROW EXECUTE FUNCTION emr.tg_part_locked();
CALL core.isolate_table('emr.encounter_procedures');

CREATE TABLE emr.addenda (
    id           uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id    uuid        NOT NULL,
    encounter_id uuid        NOT NULL,
    body         text        NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
    created_by   uuid        NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, encounter_id) REFERENCES emr.encounters (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)   REFERENCES core.users (tenant_id, id)
);
CREATE INDEX addenda_encounter_idx ON emr.addenda (tenant_id, encounter_id);
CREATE TRIGGER addenda_append_only BEFORE UPDATE OR DELETE ON emr.addenda FOR EACH ROW EXECUTE FUNCTION core.tg_append_only();
CALL core.isolate_table('emr.addenda');

-- Certificates and referrals, as they were given out.
CREATE TABLE emr.letters (
    id           uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id    uuid        NOT NULL,
    encounter_id uuid        NOT NULL,
    kind         text        NOT NULL CHECK (kind IN ('certificate', 'referral')),
    recipient    text        CHECK (length(recipient) <= 200),
    body         text        NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
    first_day    date,       -- unfit from, to
    last_day     date,
    practitioner_id uuid     NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    CHECK ((first_day IS NULL) = (last_day IS NULL) AND last_day >= first_day),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, encounter_id)    REFERENCES emr.encounters (tenant_id, id),
    FOREIGN KEY (tenant_id, practitioner_id) REFERENCES clinic.practitioners (tenant_id, id)
);
CREATE INDEX letters_encounter_idx ON emr.letters (tenant_id, encounter_id);
CREATE TRIGGER letters_append_only BEFORE UPDATE OR DELETE ON emr.letters FOR EACH ROW EXECUTE FUNCTION core.tg_append_only();
CALL core.isolate_table('emr.letters');

-- One measuring. Taken by a nurse, often before the visit starts, so it stands on its own.
CREATE TABLE emr.vitals (
    id            uuid         PRIMARY KEY DEFAULT uuidv7(),
    tenant_id     uuid         NOT NULL,
    branch_id     uuid         NOT NULL,
    patient_id    uuid         NOT NULL,
    encounter_id  uuid,
    measured_at   timestamptz  NOT NULL DEFAULT now(),
    systolic      smallint     CHECK (systolic BETWEEN 40 AND 300),       -- mmHg
    diastolic     smallint     CHECK (diastolic BETWEEN 20 AND 200),
    pulse         smallint     CHECK (pulse BETWEEN 20 AND 300),          -- per minute
    temperature_c numeric(3,1) CHECK (temperature_c BETWEEN 30 AND 45),
    breaths       smallint     CHECK (breaths BETWEEN 4 AND 120),         -- per minute
    spo2          smallint     CHECK (spo2 BETWEEN 40 AND 100),           -- percent
    weight_kg     numeric(5,2) CHECK (weight_kg BETWEEN 0.3 AND 500),
    height_cm     numeric(4,1) CHECK (height_cm BETWEEN 20 AND 260),
    head_cm       numeric(3,1) CHECK (head_cm BETWEEN 20 AND 70),
    glucose       numeric(4,1) CHECK (glucose BETWEEN 0.5 AND 60),        -- mmol/L
    pain          smallint     CHECK (pain BETWEEN 0 AND 10),
    voided_at     timestamptz, -- entered by mistake
    voided_by     uuid,
    created_by    uuid         NOT NULL,
    CHECK (num_nonnulls(systolic, diastolic, pulse, temperature_c, breaths, spo2, weight_kg, height_cm, head_cm, glucose, pain) > 0),
    CHECK ((systolic IS NULL) = (diastolic IS NULL) AND systolic > diastolic),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, branch_id)    REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, patient_id)   REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, encounter_id) REFERENCES emr.encounters (tenant_id, id),
    FOREIGN KEY (tenant_id, voided_by)    REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)   REFERENCES core.users (tenant_id, id)
);
CREATE INDEX vitals_patient_idx   ON emr.vitals (tenant_id, patient_id, measured_at DESC);
CREATE INDEX vitals_encounter_idx ON emr.vitals (tenant_id, encounter_id) WHERE encounter_id IS NOT NULL;
CALL core.isolate_table('emr.vitals');

-- ---- Prescriptions -----------------------------------------------------------------------------------
CREATE TABLE emr.prescriptions (
    id              uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid        NOT NULL,
    branch_id       uuid        NOT NULL,
    encounter_id    uuid        NOT NULL,
    patient_id      uuid        NOT NULL,
    practitioner_id uuid        NOT NULL,
    number          text,       -- when issued
    status          text        NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'partly_dispensed', 'dispensed', 'cancelled')),
    note            text        CHECK (length(note) <= 500),
    issued_at       timestamptz,
    valid_until     date,       -- the last day it can be dispensed
    cancel_reason   text        CHECK (length(cancel_reason) BETWEEN 1 AND 200),
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    version         int         NOT NULL DEFAULT 1,
    CHECK ((status = 'draft') = (number IS NULL) AND (number IS NULL) = (issued_at IS NULL) AND (number IS NULL) = (valid_until IS NULL)),
    CHECK ((status = 'cancelled') = (cancel_reason IS NOT NULL)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, number),
    FOREIGN KEY (tenant_id, branch_id)       REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, encounter_id)    REFERENCES emr.encounters (tenant_id, id),
    FOREIGN KEY (tenant_id, patient_id)      REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, practitioner_id) REFERENCES clinic.practitioners (tenant_id, id)
);
CREATE UNIQUE INDEX prescriptions_draft_uq ON emr.prescriptions (tenant_id, encounter_id) WHERE status = 'draft';
CREATE INDEX prescriptions_encounter_idx   ON emr.prescriptions (tenant_id, encounter_id);
CREATE INDEX prescriptions_patient_idx     ON emr.prescriptions (tenant_id, patient_id, issued_at DESC);
CREATE INDEX prescriptions_issued_idx      ON emr.prescriptions (tenant_id, issued_at) WHERE issued_at IS NOT NULL;
CREATE INDEX prescriptions_to_dispense_idx ON emr.prescriptions (tenant_id, branch_id, issued_at) WHERE status IN ('issued', 'partly_dispensed');
-- An issued prescription is a document: only its status goes on.
CREATE FUNCTION emr.tg_prescription_locked() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_moving text[] := ARRAY['status', 'cancel_reason', 'patient_id', 'updated_at', 'version'];
BEGIN
    IF TG_OP = 'DELETE' OR (OLD.status <> 'draft' AND to_jsonb(NEW) - v_moving IS DISTINCT FROM to_jsonb(OLD) - v_moving) THEN
        RAISE EXCEPTION 'An issued prescription cannot be changed. Cancel it and write a new one.' USING ERRCODE = 'RC422', HINT = 'prescription_issued';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER prescriptions_locked BEFORE UPDATE OR DELETE ON emr.prescriptions FOR EACH ROW EXECUTE FUNCTION emr.tg_prescription_locked();
CREATE TRIGGER prescriptions_touch  BEFORE UPDATE ON emr.prescriptions FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('emr.prescriptions');

CREATE TABLE emr.prescription_items (
    id              uuid          PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid          NOT NULL,
    prescription_id uuid          NOT NULL,
    position        smallint      NOT NULL,
    item_id         uuid,         -- from the clinic's list
    medicine_code   text          REFERENCES inv.medicines (code), -- from the platform's list
    name            text          NOT NULL CHECK (length(name) BETWEEN 1 AND 240), -- as it was prescribed
    dose            text          NOT NULL CHECK (length(dose) BETWEEN 1 AND 80),
    route           text          NOT NULL CHECK (route IN ('oral', 'sublingual', 'mouthwash', 'topical', 'inhaled', 'nasal', 'eye', 'ear', 'rectal', 'vaginal', 'injection')),
    frequency       text          NOT NULL CHECK (frequency IN ('once_daily', 'twice_daily', 'three_daily', 'four_daily', 'every_4_hours', 'every_6_hours', 'every_8_hours', 'at_night', 'alternate_days', 'weekly', 'as_needed', 'single_dose')),
    duration_days   smallint      CHECK (duration_days BETWEEN 1 AND 365),
    quantity        numeric(8,2)  NOT NULL CHECK (quantity > 0),
    instructions    text          CHECK (length(instructions) <= 300),
    override_reason text          CHECK (length(override_reason) <= 300), -- given despite an allergy (C-4)
    allergies       text[],       -- the allergies it was given despite, set when issued
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, prescription_id, position),
    FOREIGN KEY (tenant_id, prescription_id) REFERENCES emr.prescriptions (tenant_id, id),
    FOREIGN KEY (tenant_id, item_id)         REFERENCES inv.items (tenant_id, id)
);
CREATE INDEX prescription_items_item_idx ON emr.prescription_items (tenant_id, item_id) WHERE item_id IS NOT NULL;
CREATE FUNCTION emr.tg_prescription_item_locked() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF (SELECT status FROM emr.prescriptions WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.prescription_id ELSE NEW.prescription_id END) <> 'draft'
       OR (TG_OP = 'UPDATE' AND OLD.prescription_id <> NEW.prescription_id) THEN
        RAISE EXCEPTION 'An issued prescription cannot be changed. Cancel it and write a new one.' USING ERRCODE = 'RC422', HINT = 'prescription_issued';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER prescription_items_locked BEFORE INSERT OR UPDATE OR DELETE ON emr.prescription_items FOR EACH ROW EXECUTE FUNCTION emr.tg_prescription_item_locked();
CALL core.isolate_table('emr.prescription_items');

-- One line a practitioner writes often.
CREATE TABLE emr.rx_favourites (
    id              uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid        NOT NULL,
    practitioner_id uuid        NOT NULL,
    line            jsonb       NOT NULL CHECK (length(line::text) <= 2000),
    archived_at     timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, practitioner_id) REFERENCES clinic.practitioners (tenant_id, id)
);
CREATE INDEX rx_favourites_idx ON emr.rx_favourites (tenant_id, practitioner_id) WHERE archived_at IS NULL;
CALL core.isolate_table('emr.rx_favourites');

-- ---- What the app functions may touch (still subject to RLS) -------------------------------
GRANT SELECT ON inv.allergy_groups, inv.medicines, emr.icd10 TO rivecore_exec;
GRANT SELECT, INSERT, UPDATE ON inv.items, emr.form_templates, emr.encounters, emr.vitals, emr.prescriptions, emr.rx_favourites TO rivecore_exec;
GRANT SELECT, INSERT ON emr.form_template_versions, emr.addenda, emr.letters TO rivecore_exec;
-- Lists that belong to a draft and are replaced as a whole (D-6). Locked by triggers afterwards.
GRANT SELECT, INSERT, UPDATE, DELETE ON emr.prescription_items TO rivecore_exec;
GRANT SELECT, INSERT, DELETE ON emr.diagnoses, emr.encounter_procedures TO rivecore_exec;

INSERT INTO meta.schema_migrations (version, name) VALUES ('007', 'consultation');
COMMIT;
