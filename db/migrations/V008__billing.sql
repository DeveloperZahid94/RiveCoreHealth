-- =============================================================================
-- V008: invoices, payments, credit notes, refunds, expenses (docs 1.7 BL, Phase 6).
-- Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '008') THEN
        RAISE EXCEPTION 'Migration V008 is already applied';
    END IF;
END $$;

ALTER TABLE core.number_sequences DROP CONSTRAINT number_sequences_kind_check,
    ADD CONSTRAINT number_sequences_kind_check CHECK (kind IN ('patient', 'invoice', 'receipt', 'purchase_order', 'prescription', 'credit_note'));
INSERT INTO core.number_sequences (tenant_id, kind, prefix) SELECT id, 'credit_note', 'CN-' FROM core.tenants;

-- ---- Invoices ----------------------------------------------------------------------------------
-- draft: a working paper. issued: numbered and locked. void: a draft that was thrown away; it never
-- had a number. "Partly paid" and "paid" follow from the amounts, so they are not stored.
CREATE TABLE bill.invoices (
    id              uuid          PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid          NOT NULL,
    branch_id       uuid          NOT NULL,
    patient_id      uuid          NOT NULL,
    kind            text          NOT NULL DEFAULT 'other' CHECK (kind IN ('visit', 'pharmacy', 'other')),
    encounter_id    uuid,
    practitioner_id uuid,
    status          text          NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'void')),
    number          text,
    day             date,         -- of issue, on the branch's calendar (F-8)
    issued_at       timestamptz,
    issued_by       uuid,
    head            jsonb,        -- clinic and patient as printed on the day of issue
    taxes_included  boolean       NOT NULL,
    gross           numeric(12,2) NOT NULL DEFAULT 0 CHECK (gross >= 0),    -- quantity x price
    discount        numeric(12,2) NOT NULL DEFAULT 0 CHECK (discount >= 0), -- as printed
    reduction       numeric(12,2) NOT NULL DEFAULT 0 CHECK (reduction >= 0), -- the discount, and prices below the price list
    net             numeric(12,2) NOT NULL DEFAULT 0 CHECK (net >= 0),
    tax             numeric(12,2) NOT NULL DEFAULT 0 CHECK (tax >= 0),
    total           numeric(12,2) NOT NULL DEFAULT 0 CHECK (total = net + tax),
    credited        numeric(12,2) NOT NULL DEFAULT 0 CHECK (credited BETWEEN 0 AND total),
    paid            numeric(12,2) NOT NULL DEFAULT 0 CHECK (paid BETWEEN 0 AND total), -- less what was given back
    discount_reason text          CHECK (length(discount_reason) <= 300),
    discount_by     uuid,         -- who allowed more than the limit
    note            text          CHECK (length(note) <= 300),
    idempotency_key uuid,
    created_by      uuid          NOT NULL,
    created_at      timestamptz   NOT NULL DEFAULT now(),
    updated_at      timestamptz   NOT NULL DEFAULT now(),
    version         int           NOT NULL DEFAULT 1,
    CHECK ((status = 'issued') = (number IS NOT NULL) AND (number IS NULL) = (issued_at IS NULL) AND (number IS NULL) = (day IS NULL)
       AND (number IS NULL) = (issued_by IS NULL) AND (number IS NULL) = (head IS NULL)),
    CHECK (status = 'issued' OR (paid = 0 AND credited = 0)),
    CHECK ((kind = 'visit') = (encounter_id IS NOT NULL)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, number),
    UNIQUE (tenant_id, idempotency_key),
    FOREIGN KEY (tenant_id, branch_id)       REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, patient_id)      REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, encounter_id)    REFERENCES emr.encounters (tenant_id, id),
    FOREIGN KEY (tenant_id, practitioner_id) REFERENCES clinic.practitioners (tenant_id, id),
    FOREIGN KEY (tenant_id, issued_by)       REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, discount_by)     REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)      REFERENCES core.users (tenant_id, id)
);
CREATE INDEX invoices_patient_idx   ON bill.invoices (tenant_id, patient_id, id DESC);
CREATE INDEX invoices_branch_idx    ON bill.invoices (tenant_id, branch_id, id DESC);
CREATE INDEX invoices_day_idx       ON bill.invoices (tenant_id, day) WHERE status = 'issued';
CREATE INDEX invoices_encounter_idx ON bill.invoices (tenant_id, encounter_id) WHERE encounter_id IS NOT NULL;
CREATE INDEX invoices_unpaid_idx    ON bill.invoices (tenant_id, patient_id) WHERE status = 'issued' AND paid <> total - credited;

-- F-3: once issued, only what was paid and credited moves, and a merge may change the patient.
CREATE FUNCTION bill.tg_invoice_locked() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_free text[] := CASE WHEN OLD.status = 'issued' THEN '{patient_id,paid,credited,updated_at,version}' ELSE '{patient_id,updated_at,version}' END::text[];
BEGIN
    IF TG_OP = 'DELETE' OR (OLD.status <> 'draft' AND to_jsonb(NEW) - v_free IS DISTINCT FROM to_jsonb(OLD) - v_free) THEN
        RAISE EXCEPTION 'This invoice is locked. Correct it with a credit note.' USING ERRCODE = 'RC422', HINT = 'invoice_locked';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER invoices_locked BEFORE UPDATE OR DELETE ON bill.invoices FOR EACH ROW EXECUTE FUNCTION bill.tg_invoice_locked();
CREATE TRIGGER invoices_touch  BEFORE UPDATE ON bill.invoices FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('bill.invoices');

CREATE TABLE bill.invoice_items (
    id              uuid          PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid          NOT NULL,
    invoice_id      uuid          NOT NULL,
    position        smallint      NOT NULL,
    source          text          NOT NULL CHECK (source IN ('service', 'plan_item', 'dispensation', 'manual')),
    service_id      uuid,
    practitioner_id uuid,
    name            text          NOT NULL CHECK (length(name) BETWEEN 1 AND 200), -- as sold (F-6)
    quantity        numeric(10,2) NOT NULL CHECK (quantity > 0),
    list_price      numeric(12,2) CHECK (list_price >= 0), -- of the price list, when there is one
    unit_price      numeric(12,2) CHECK (unit_price >= 0), -- NULL: still to be filled in
    discount_rate   numeric(5,2)  CHECK (discount_rate BETWEEN 0 AND 100), -- when it was given in percent
    discount        numeric(12,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
    reduction       numeric(12,2) NOT NULL DEFAULT 0 CHECK (reduction >= 0),
    tax_rate_id     uuid,
    tax_name        text,
    tax_rate        numeric(5,2)  NOT NULL DEFAULT 0,
    net             numeric(12,2) NOT NULL CHECK (net >= 0),
    tax             numeric(12,2) NOT NULL CHECK (tax >= 0),
    total           numeric(12,2) NOT NULL CHECK (total = net + tax),
    CHECK ((source = 'service') = (service_id IS NOT NULL)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, invoice_id, position),
    FOREIGN KEY (tenant_id, invoice_id)      REFERENCES bill.invoices (tenant_id, id),
    FOREIGN KEY (tenant_id, service_id)      REFERENCES clinic.services (tenant_id, id),
    FOREIGN KEY (tenant_id, practitioner_id) REFERENCES clinic.practitioners (tenant_id, id),
    FOREIGN KEY (tenant_id, tax_rate_id)     REFERENCES bill.tax_rates (tenant_id, id)
);
CREATE FUNCTION bill.tg_invoice_item_locked() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_invoice uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.invoice_id ELSE NEW.invoice_id END;
BEGIN
    IF (SELECT status FROM bill.invoices WHERE id = v_invoice) <> 'draft' OR (TG_OP = 'UPDATE' AND OLD.invoice_id <> NEW.invoice_id) THEN
        RAISE EXCEPTION 'This invoice is locked. Correct it with a credit note.' USING ERRCODE = 'RC422', HINT = 'invoice_locked';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER invoice_items_locked BEFORE INSERT OR UPDATE OR DELETE ON bill.invoice_items FOR EACH ROW EXECUTE FUNCTION bill.tg_invoice_item_locked();
CALL core.isolate_table('bill.invoice_items');

-- ---- Payments ------------------------------------------------------------------------------------
-- Never changed or deleted (F-4). The number is the receipt's.
CREATE TABLE bill.payments (
    id              uuid          PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid          NOT NULL,
    branch_id       uuid          NOT NULL, -- where the money was taken
    patient_id      uuid          NOT NULL,
    number          text          NOT NULL,
    day             date          NOT NULL,
    method_id       uuid          NOT NULL,
    method_name     text          NOT NULL,
    amount          numeric(12,2) NOT NULL CHECK (amount > 0),
    reference       text          CHECK (length(reference) <= 100),
    head            jsonb         NOT NULL,
    idempotency_key uuid          NOT NULL,
    created_by      uuid          NOT NULL,
    created_at      timestamptz   NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, number),
    UNIQUE (tenant_id, idempotency_key),
    FOREIGN KEY (tenant_id, branch_id)  REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, patient_id) REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, method_id)  REFERENCES bill.payment_methods (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by) REFERENCES core.users (tenant_id, id)
);
CREATE INDEX payments_patient_idx ON bill.payments (tenant_id, patient_id, id DESC);
CREATE INDEX payments_day_idx     ON bill.payments (tenant_id, day, branch_id);
CREATE FUNCTION bill.tg_payment_locked() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF TG_OP = 'DELETE' OR to_jsonb(NEW) - 'patient_id' IS DISTINCT FROM to_jsonb(OLD) - 'patient_id' THEN
        RAISE EXCEPTION 'A payment is never changed. Give the money back instead.' USING ERRCODE = 'RC422', HINT = 'payment_locked';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER payments_locked BEFORE UPDATE OR DELETE ON bill.payments FOR EACH ROW EXECUTE FUNCTION bill.tg_payment_locked();
CALL core.isolate_table('bill.payments');

CREATE TABLE bill.payment_allocations (
    tenant_id  uuid          NOT NULL,
    payment_id uuid          NOT NULL,
    invoice_id uuid          NOT NULL,
    amount     numeric(12,2) NOT NULL CHECK (amount > 0),
    PRIMARY KEY (tenant_id, payment_id, invoice_id),
    FOREIGN KEY (tenant_id, payment_id) REFERENCES bill.payments (tenant_id, id),
    FOREIGN KEY (tenant_id, invoice_id) REFERENCES bill.invoices (tenant_id, id)
);
CREATE INDEX payment_allocations_invoice_idx ON bill.payment_allocations (tenant_id, invoice_id);
CREATE TRIGGER payment_allocations_append_only BEFORE UPDATE OR DELETE ON bill.payment_allocations FOR EACH ROW EXECUTE FUNCTION core.tg_append_only();
CALL core.isolate_table('bill.payment_allocations');

-- Money given back for one invoice of one payment. refund: after a credit note. correction: the
-- payment was entered wrongly, so the invoice is open again.
CREATE TABLE bill.refunds (
    id              uuid          PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid          NOT NULL,
    branch_id       uuid          NOT NULL,
    payment_id      uuid          NOT NULL,
    invoice_id      uuid          NOT NULL,
    kind            text          NOT NULL CHECK (kind IN ('refund', 'correction')),
    number          text          NOT NULL,
    day             date          NOT NULL,
    method_id       uuid          NOT NULL,
    method_name     text          NOT NULL,
    amount          numeric(12,2) NOT NULL CHECK (amount > 0),
    reason          text          NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
    idempotency_key uuid          NOT NULL,
    created_by      uuid          NOT NULL, -- who gave it back, and had the permission
    created_at      timestamptz   NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, number),
    UNIQUE (tenant_id, idempotency_key),
    FOREIGN KEY (tenant_id, branch_id)  REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, payment_id, invoice_id) REFERENCES bill.payment_allocations (tenant_id, payment_id, invoice_id),
    FOREIGN KEY (tenant_id, method_id)  REFERENCES bill.payment_methods (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by) REFERENCES core.users (tenant_id, id)
);
CREATE INDEX refunds_invoice_idx ON bill.refunds (tenant_id, invoice_id);
CREATE INDEX refunds_payment_idx ON bill.refunds (tenant_id, payment_id);
CREATE INDEX refunds_day_idx     ON bill.refunds (tenant_id, day, branch_id);
CREATE TRIGGER refunds_append_only BEFORE UPDATE OR DELETE ON bill.refunds FOR EACH ROW EXECUTE FUNCTION core.tg_append_only();
CALL core.isolate_table('bill.refunds');

-- ---- Credit notes ----------------------------------------------------------------------------------
CREATE TABLE bill.credit_notes (
    id              uuid          PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid          NOT NULL,
    branch_id       uuid          NOT NULL,
    invoice_id      uuid          NOT NULL,
    number          text          NOT NULL,
    day             date          NOT NULL,
    reason          text          NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
    net             numeric(12,2) NOT NULL CHECK (net >= 0),
    tax             numeric(12,2) NOT NULL CHECK (tax >= 0),
    total           numeric(12,2) NOT NULL CHECK (total > 0 AND total = net + tax),
    idempotency_key uuid          NOT NULL,
    created_by      uuid          NOT NULL,
    created_at      timestamptz   NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, number),
    UNIQUE (tenant_id, idempotency_key),
    FOREIGN KEY (tenant_id, branch_id)  REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, invoice_id) REFERENCES bill.invoices (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by) REFERENCES core.users (tenant_id, id)
);
CREATE INDEX credit_notes_invoice_idx ON bill.credit_notes (tenant_id, invoice_id);
CREATE INDEX credit_notes_day_idx     ON bill.credit_notes (tenant_id, day);
CREATE TRIGGER credit_notes_append_only BEFORE UPDATE OR DELETE ON bill.credit_notes FOR EACH ROW EXECUTE FUNCTION core.tg_append_only();
CALL core.isolate_table('bill.credit_notes');
CREATE TABLE bill.credit_note_items (
    tenant_id       uuid          NOT NULL,
    credit_note_id  uuid          NOT NULL,
    invoice_item_id uuid          NOT NULL,
    net             numeric(12,2) NOT NULL CHECK (net >= 0),
    tax             numeric(12,2) NOT NULL CHECK (tax >= 0),
    total           numeric(12,2) NOT NULL CHECK (total > 0 AND total = net + tax),
    PRIMARY KEY (tenant_id, credit_note_id, invoice_item_id),
    FOREIGN KEY (tenant_id, credit_note_id)  REFERENCES bill.credit_notes (tenant_id, id),
    FOREIGN KEY (tenant_id, invoice_item_id) REFERENCES bill.invoice_items (tenant_id, id)
);
CREATE INDEX credit_note_items_item_idx ON bill.credit_note_items (tenant_id, invoice_item_id);
CREATE TRIGGER credit_note_items_append_only BEFORE UPDATE OR DELETE ON bill.credit_note_items FOR EACH ROW EXECUTE FUNCTION core.tg_append_only();
CALL core.isolate_table('bill.credit_note_items');

-- ---- Expenses: a record for the reports, not accounting (BL-9) -------------------------------------
CREATE TABLE bill.expenses (
    id              uuid          PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid          NOT NULL,
    branch_id       uuid          NOT NULL,
    day             date          NOT NULL,
    category        text          NOT NULL CHECK (category IN ('rent', 'salaries', 'utilities', 'supplies', 'other')),
    amount          numeric(12,2) NOT NULL, -- a reversal is the same amount below zero, on the same day
    method_id       uuid          NOT NULL,
    note            text          CHECK (length(note) <= 300),
    reverses_id     uuid,
    idempotency_key uuid          NOT NULL,
    created_by      uuid          NOT NULL,
    created_at      timestamptz   NOT NULL DEFAULT now(),
    CHECK (CASE WHEN reverses_id IS NULL THEN amount > 0 ELSE amount < 0 END),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, reverses_id),
    UNIQUE (tenant_id, idempotency_key),
    FOREIGN KEY (tenant_id, branch_id)   REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, method_id)   REFERENCES bill.payment_methods (tenant_id, id),
    FOREIGN KEY (tenant_id, reverses_id) REFERENCES bill.expenses (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)  REFERENCES core.users (tenant_id, id)
);
CREATE INDEX expenses_day_idx ON bill.expenses (tenant_id, day, branch_id);
CREATE TRIGGER expenses_append_only BEFORE UPDATE OR DELETE ON bill.expenses FOR EACH ROW EXECUTE FUNCTION core.tg_append_only();
CALL core.isolate_table('bill.expenses');

GRANT SELECT, INSERT, UPDATE ON bill.invoices TO rivecore_exec;
GRANT SELECT, INSERT ON bill.payments, bill.payment_allocations, bill.refunds, bill.credit_notes, bill.credit_note_items, bill.expenses TO rivecore_exec;
GRANT UPDATE (patient_id) ON bill.payments TO rivecore_exec; -- a merge
-- The lines of a draft are replaced as a whole (D-6). Locked by the trigger afterwards.
GRANT SELECT, INSERT, DELETE ON bill.invoice_items TO rivecore_exec;

INSERT INTO meta.schema_migrations (version, name) VALUES ('008', 'billing');
COMMIT;
