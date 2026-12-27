-- =============================================================================
-- V010: tooth chart, treatment plans, images on teeth (docs 1.7 DN, Phase 8).
-- Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '010') THEN
        RAISE EXCEPTION 'Migration V010 is already applied';
    END IF;
END $$;

ALTER TABLE core.access_log DROP CONSTRAINT access_log_purpose_check,
    ADD CONSTRAINT access_log_purpose_check CHECK (purpose IN ('record', 'document', 'visit', 'prescription', 'dental'));

-- ---- What a tooth can have. The platform's list -------------------------------------------------
-- slot: a newer mark in the same slot (and surface) takes the place of the older one.
-- covers: hides everything recorded on the tooth before it, as an extraction does.
CREATE TABLE emr.dental_conditions (
    code      text    PRIMARY KEY CHECK (code ~ '^[a-z_]+$'),
    name      text    NOT NULL,
    slot      text    NOT NULL CHECK (slot IN ('surface', 'crown', 'root', 'presence', 'fracture', 'mobility')),
    symbol    text    NOT NULL CHECK (symbol IN ('fill', 'dots', 'ring', 'line', 'circle', 'cross', 'screw', 'bridge', 'up', 'lock', 'bolt', 'wave', 'check')),
    treatment boolean NOT NULL, -- the result of something that was done
    covers    boolean NOT NULL DEFAULT false,
    position  int     NOT NULL
);
INSERT INTO emr.dental_conditions (code, name, slot, symbol, treatment, covers, position) VALUES
    ('caries',        'Caries',                  'surface',  'dots',   false, false, 1),
    ('filling',       'Filling',                 'surface',  'fill',   true,  false, 2),
    ('sealant',       'Sealant',                 'surface',  'line',   true,  false, 3),
    ('fracture',      'Fracture',                'fracture', 'bolt',   false, false, 4),
    ('mobile',        'Loose',                   'mobility', 'wave',   false, false, 5),
    ('apical_lesion', 'Inflammation at the root','root',     'circle', false, false, 6),
    ('root_canal',    'Root canal filled',       'root',     'line',   true,  false, 7),
    ('crown',         'Crown',                   'crown',    'ring',   true,  false, 8),
    ('veneer',        'Veneer',                  'crown',    'line',   true,  false, 9),
    ('missing',       'Missing',                 'presence', 'cross',  false, true,  10),
    ('extracted',     'Extracted',               'presence', 'cross',  true,  true,  11),
    ('bridge',        'Part of a bridge',        'presence', 'bridge', true,  true,  12),
    ('implant',       'Implant',                 'presence', 'screw',  true,  true,  13),
    ('unerupted',     'Not yet through',         'presence', 'up',     false, false, 14),
    ('impacted',      'Impacted',                'presence', 'lock',   false, false, 15),
    ('sound',         'Sound',                   'presence', 'check',  false, true,  16);
GRANT SELECT ON emr.dental_conditions TO rivecore_exec;

-- What a treatment leaves on the chart. NULL: nothing, like a cleaning.
ALTER TABLE clinic.pack_services ADD COLUMN chart_code text REFERENCES emr.dental_conditions (code);
ALTER TABLE clinic.services      ADD COLUMN chart_code text REFERENCES emr.dental_conditions (code);
-- Clinics that have the dental pack already. The pack itself is in db/seed/R__20.
UPDATE clinic.services s SET chart_code = x.code
  FROM (VALUES ('filling', 'filling'), ('root canal treatment', 'root_canal'), ('crown', 'crown'), ('extraction', 'extracted'), ('surgical extraction', 'extracted')) x (name, code)
 WHERE lower(s.name) = x.name AND EXISTS (SELECT 1 FROM core.tenant_categories c WHERE c.tenant_id = s.tenant_id AND c.category_code = 'dental');

-- ---- Treatment plans ----------------------------------------------------------------------------
-- Teeth are always stored in FDI numbers; how they are shown is a setting.
-- "In progress" and "completed" follow from the items, so they are not stored.
CREATE TABLE emr.treatment_plans (
    id              uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid        NOT NULL,
    branch_id       uuid        NOT NULL,
    patient_id      uuid        NOT NULL,
    practitioner_id uuid        NOT NULL,
    name            text        NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
    status          text        NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'presented', 'accepted', 'declined', 'stopped', 'replaced', 'void')),
    note            text        CHECK (length(note) <= 1000),
    taxes_included  boolean     NOT NULL,
    discount_by     uuid,       -- who allowed prices below the clinic's limit
    presented_on    date,
    decided_on      date,
    decided_by      text        CHECK (length(decided_by) <= 160), -- a guardian, when not the patient
    document_id     uuid,       -- the signed estimate
    end_reason      text        CHECK (length(end_reason) <= 300),
    ended_on        date,       -- declined, stopped or replaced
    replaces_id     uuid,       -- the accepted plan this is a new version of
    idempotency_key uuid        NOT NULL,
    created_by      uuid        NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    version         int         NOT NULL DEFAULT 1,
    CHECK (status IN ('draft', 'void') OR presented_on IS NOT NULL),
    CHECK (status NOT IN ('accepted', 'stopped', 'replaced') OR decided_on IS NOT NULL),
    CHECK ((ended_on IS NOT NULL) = (status IN ('declined', 'stopped', 'replaced'))),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, idempotency_key),
    FOREIGN KEY (tenant_id, branch_id)       REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, patient_id)      REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, practitioner_id) REFERENCES clinic.practitioners (tenant_id, id),
    FOREIGN KEY (tenant_id, discount_by)     REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, document_id)     REFERENCES patient.documents (tenant_id, id),
    FOREIGN KEY (tenant_id, replaces_id)     REFERENCES emr.treatment_plans (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)      REFERENCES core.users (tenant_id, id)
);
CREATE INDEX treatment_plans_patient_idx ON emr.treatment_plans (tenant_id, patient_id, id DESC);
CREATE UNIQUE INDEX treatment_plans_revision_uq ON emr.treatment_plans (tenant_id, replaces_id) WHERE status IN ('draft', 'presented');
-- What the patient was shown and agreed to stays as it was.
CREATE FUNCTION emr.tg_plan_locked() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_free text[] := '{patient_id,status,decided_on,decided_by,document_id,end_reason,ended_on,presented_on,updated_at,version}';
BEGIN
    IF TG_OP = 'DELETE' OR (OLD.status <> 'draft' AND to_jsonb(NEW) - v_free IS DISTINCT FROM to_jsonb(OLD) - v_free)
       OR (OLD.status IN ('declined', 'stopped', 'replaced', 'void') AND to_jsonb(NEW) - '{patient_id,updated_at,version}'::text[] IS DISTINCT FROM to_jsonb(OLD) - '{patient_id,updated_at,version}'::text[]) THEN
        RAISE EXCEPTION 'This plan was shown to the patient. Make a new version.' USING ERRCODE = 'RC422', HINT = 'plan_locked';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER treatment_plans_locked BEFORE UPDATE OR DELETE ON emr.treatment_plans FOR EACH ROW EXECUTE FUNCTION emr.tg_plan_locked();
CREATE TRIGGER treatment_plans_touch  BEFORE UPDATE ON emr.treatment_plans FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('emr.treatment_plans');

CREATE TABLE emr.treatment_plan_items (
    id           uuid          PRIMARY KEY DEFAULT uuidv7(),
    tenant_id    uuid          NOT NULL,
    plan_id      uuid          NOT NULL,
    position     smallint      NOT NULL,
    phase        smallint      NOT NULL CHECK (phase BETWEEN 1 AND 9),
    service_id   uuid          NOT NULL,
    name         text          NOT NULL, -- of the service, as it was shown
    chart_code   text          REFERENCES emr.dental_conditions (code),
    tooth        smallint      CHECK (tooth / 10 BETWEEN 1 AND 8 AND tooth % 10 BETWEEN 1 AND CASE WHEN tooth < 50 THEN 8 ELSE 5 END),
    surfaces     text[]        NOT NULL DEFAULT '{}' CHECK (surfaces <@ '{M,O,D,B,L}'::text[]),
    quantity     smallint      NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 99),
    list_price   numeric(12,2) CHECK (list_price >= 0),
    price        numeric(12,2) CHECK (price >= 0), -- NULL: still to be filled in
    tax_rate     numeric(5,2)  NOT NULL DEFAULT 0,
    note         text          CHECK (length(note) <= 300),
    from_item_id uuid,         -- the same item in the plan this one replaces
    done_in      uuid,         -- the visit
    done_on      date,
    CHECK (tooth IS NOT NULL OR surfaces = '{}'),
    CHECK (tooth IS NULL OR quantity = 1),
    CHECK ((done_in IS NULL) = (done_on IS NULL)),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, plan_id)      REFERENCES emr.treatment_plans (tenant_id, id),
    FOREIGN KEY (tenant_id, service_id)   REFERENCES clinic.services (tenant_id, id),
    FOREIGN KEY (tenant_id, from_item_id) REFERENCES emr.treatment_plan_items (tenant_id, id),
    FOREIGN KEY (tenant_id, done_in)      REFERENCES emr.encounters (tenant_id, id)
);
CREATE INDEX treatment_plan_items_plan_idx ON emr.treatment_plan_items (tenant_id, plan_id);
CREATE FUNCTION emr.tg_plan_item_locked() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_status text := (SELECT status FROM emr.treatment_plans WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.plan_id ELSE NEW.plan_id END);
BEGIN
    IF v_status = 'draft' AND (TG_OP <> 'UPDATE' OR NEW.done_in IS NULL) THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
    IF v_status = 'accepted' AND TG_OP = 'UPDATE' AND OLD.done_in IS NULL AND to_jsonb(NEW) - '{done_in,done_on}'::text[] = to_jsonb(OLD) - '{done_in,done_on}'::text[] THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'This plan was shown to the patient. Make a new version.' USING ERRCODE = 'RC422', HINT = 'plan_locked';
END $$;
CREATE TRIGGER treatment_plan_items_locked BEFORE INSERT OR UPDATE OR DELETE ON emr.treatment_plan_items FOR EACH ROW EXECUTE FUNCTION emr.tg_plan_item_locked();
CALL core.isolate_table('emr.treatment_plan_items');

-- ---- The chart ------------------------------------------------------------------------------------
-- Append-only (C-7): what the chart shows on a day follows from the rows up to that day. A mark
-- made by mistake is taken off by another row, so the chart of an earlier day stays true.
CREATE TABLE emr.dental_records (
    id             uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id      uuid        NOT NULL,
    branch_id      uuid        NOT NULL,
    patient_id     uuid        NOT NULL,
    encounter_id   uuid,
    tooth          smallint    CHECK (tooth / 10 BETWEEN 1 AND 8 AND tooth % 10 BETWEEN 1 AND CASE WHEN tooth < 50 THEN 8 ELSE 5 END),
    surfaces       text[]      NOT NULL DEFAULT '{}' CHECK (surfaces <@ '{M,O,D,B,L}'::text[]),
    condition_code text        REFERENCES emr.dental_conditions (code),
    status         text        CHECK (status IN ('existing', 'completed')),
    removes_id     uuid,
    note           text        CHECK (length(note) <= 300),
    day            date        NOT NULL, -- on the branch's calendar
    created_by     uuid        NOT NULL,
    created_at     timestamptz NOT NULL DEFAULT now(),
    CHECK (num_nulls(tooth, condition_code, status) IN (0, 3) AND (tooth IS NULL) = (removes_id IS NOT NULL)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, removes_id),
    FOREIGN KEY (tenant_id, branch_id)    REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, patient_id)   REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, encounter_id) REFERENCES emr.encounters (tenant_id, id),
    FOREIGN KEY (tenant_id, removes_id)   REFERENCES emr.dental_records (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)   REFERENCES core.users (tenant_id, id)
);
CREATE INDEX dental_records_patient_idx ON emr.dental_records (tenant_id, patient_id, id);
CREATE FUNCTION emr.tg_dental_record_locked() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF TG_OP = 'DELETE' OR to_jsonb(NEW) - 'patient_id' IS DISTINCT FROM to_jsonb(OLD) - 'patient_id' THEN
        RAISE EXCEPTION 'The chart is never changed. Take the mark off instead.' USING ERRCODE = 'RC403', HINT = 'append_only';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER dental_records_locked BEFORE UPDATE OR DELETE ON emr.dental_records FOR EACH ROW EXECUTE FUNCTION emr.tg_dental_record_locked();
CALL core.isolate_table('emr.dental_records');

-- ---- Where the visit, the file and the invoice meet the tooth -----------------------------------------
ALTER TABLE emr.encounter_procedures
    ADD COLUMN tooth smallint CHECK (tooth / 10 BETWEEN 1 AND 8 AND tooth % 10 BETWEEN 1 AND CASE WHEN tooth < 50 THEN 8 ELSE 5 END),
    ADD COLUMN surfaces text[] NOT NULL DEFAULT '{}' CHECK (surfaces <@ '{M,O,D,B,L}'::text[]),
    ADD COLUMN plan_item_id uuid,
    ADD CONSTRAINT encounter_procedures_tooth_surfaces_check CHECK (tooth IS NOT NULL OR surfaces = '{}'),
    ADD CONSTRAINT encounter_procedures_once_check CHECK (tooth IS NULL OR quantity = 1),
    ADD CONSTRAINT encounter_procedures_plan_uq UNIQUE (tenant_id, encounter_id, plan_item_id),
    ADD CONSTRAINT encounter_procedures_plan_fk FOREIGN KEY (tenant_id, plan_item_id) REFERENCES emr.treatment_plan_items (tenant_id, id);
CREATE INDEX encounter_procedures_plan_idx ON emr.encounter_procedures (tenant_id, plan_item_id) WHERE plan_item_id IS NOT NULL;
ALTER TABLE patient.documents
    ADD COLUMN teeth smallint[] NOT NULL DEFAULT '{}' CHECK (cardinality(teeth) <= 32),
    ADD COLUMN encounter_id uuid,
    ADD CONSTRAINT documents_encounter_fk FOREIGN KEY (tenant_id, encounter_id) REFERENCES emr.encounters (tenant_id, id);
ALTER TABLE bill.invoice_items ADD COLUMN procedure_id uuid,
    ADD CONSTRAINT invoice_items_procedure_check CHECK (procedure_id IS NULL OR service_id IS NOT NULL),
    ADD CONSTRAINT invoice_items_procedure_fk FOREIGN KEY (tenant_id, procedure_id) REFERENCES emr.encounter_procedures (tenant_id, id);

GRANT SELECT, INSERT, UPDATE ON emr.treatment_plans TO rivecore_exec;
GRANT SELECT, INSERT, DELETE ON emr.treatment_plan_items TO rivecore_exec; -- a draft's items are replaced as a whole (D-6)
GRANT UPDATE (done_in, done_on) ON emr.treatment_plan_items TO rivecore_exec;
GRANT SELECT, INSERT ON emr.dental_records TO rivecore_exec;
GRANT UPDATE (patient_id) ON emr.dental_records TO rivecore_exec;

INSERT INTO meta.schema_migrations (version, name) VALUES ('010', 'dental');
COMMIT;
