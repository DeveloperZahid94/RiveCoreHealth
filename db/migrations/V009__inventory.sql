-- =============================================================================
-- V009: stock, purchasing and pharmacy (docs 1.7 IN and PH, Phase 7).
-- Quantities are in the item's own unit (tablet, bottle, piece). Costs per unit have four
-- decimals, because one tablet can cost less than a cent. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '009') THEN
        RAISE EXCEPTION 'Migration V009 is already applied';
    END IF;
END $$;

-- ---- Items: what the list of Phase 5 lacked ----------------------------------------------------------
ALTER TABLE inv.items
    ADD COLUMN category      text          CHECK (length(category) BETWEEN 1 AND 60),
    ADD COLUMN unit          text          NOT NULL DEFAULT 'piece' CHECK (length(unit) BETWEEN 1 AND 20),
    ADD COLUMN pack_size     int           NOT NULL DEFAULT 1 CHECK (pack_size BETWEEN 1 AND 100000), -- units in a pack, as it is bought
    ADD COLUMN barcode       text          CHECK (length(barcode) BETWEEN 1 AND 60),
    ADD COLUMN price         numeric(12,2) CHECK (price >= 0), -- of one unit; a batch can have its own
    ADD COLUMN tax_rate_id   uuid,
    ADD COLUMN reorder_level numeric(12,2) CHECK (reorder_level >= 0), -- per branch
    ADD COLUMN controlled    boolean       NOT NULL DEFAULT false,
    ADD CONSTRAINT items_controlled_check CHECK (NOT controlled OR (prescription_only AND kind = 'medicine')),
    ADD CONSTRAINT items_tax_fk FOREIGN KEY (tenant_id, tax_rate_id) REFERENCES bill.tax_rates (tenant_id, id);
CREATE UNIQUE INDEX items_barcode_uq ON inv.items (tenant_id, barcode) WHERE barcode IS NOT NULL AND archived_at IS NULL;

-- ---- Places and suppliers ----------------------------------------------------------------------------
CREATE TABLE inv.stock_locations (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL,
    branch_id   uuid        NOT NULL,
    name        text        NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
    kind        text        NOT NULL CHECK (kind IN ('store', 'pharmacy', 'room')),
    archived_at timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    version     int         NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, id, branch_id),
    FOREIGN KEY (tenant_id, branch_id) REFERENCES core.branches (tenant_id, id)
);
CREATE UNIQUE INDEX stock_locations_name_uq ON inv.stock_locations (tenant_id, branch_id, lower(name)) WHERE archived_at IS NULL;
CREATE TRIGGER stock_locations_touch BEFORE UPDATE ON inv.stock_locations FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('inv.stock_locations');

-- Every branch starts with one place, so a small clinic never has to think about places.
CREATE FUNCTION inv.tg_first_location() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    INSERT INTO inv.stock_locations (tenant_id, branch_id, name, kind) VALUES (NEW.tenant_id, NEW.id, 'Pharmacy', 'pharmacy');
    RETURN NEW;
END $$;
CREATE TRIGGER branches_first_location AFTER INSERT ON core.branches FOR EACH ROW EXECUTE FUNCTION inv.tg_first_location();
INSERT INTO inv.stock_locations (tenant_id, branch_id, name, kind) SELECT tenant_id, id, 'Pharmacy', 'pharmacy' FROM core.branches;

CREATE TABLE inv.suppliers (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL REFERENCES core.tenants (id),
    name        text        NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
    contact     text        CHECK (length(contact) <= 120),
    phone       text        CHECK (length(phone) <= 40),
    email       text        CHECK (length(email) <= 254),
    address     text        CHECK (length(address) <= 300),
    archived_at timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    version     int         NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX suppliers_name_uq ON inv.suppliers (tenant_id, lower(name)) WHERE archived_at IS NULL;
CREATE TRIGGER suppliers_touch BEFORE UPDATE ON inv.suppliers FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('inv.suppliers');

-- ---- Stock ----------------------------------------------------------------------------------------------
-- What came in with one line of one delivery. Never changed: another cost or price is another batch.
CREATE TABLE inv.batches (
    id          uuid          PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid          NOT NULL,
    item_id     uuid          NOT NULL,
    supplier_id uuid,
    number      text          CHECK (length(number) BETWEEN 1 AND 60),
    expires_on  date,         -- the last day it can be used
    unit_cost   numeric(14,4) NOT NULL CHECK (unit_cost >= 0),
    price       numeric(12,2) CHECK (price >= 0), -- NULL: the item's
    created_at  timestamptz   NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, id, item_id),
    FOREIGN KEY (tenant_id, item_id)     REFERENCES inv.items (tenant_id, id),
    FOREIGN KEY (tenant_id, supplier_id) REFERENCES inv.suppliers (tenant_id, id)
);
CREATE INDEX batches_item_idx ON inv.batches (tenant_id, item_id, expires_on);
CREATE TRIGGER batches_append_only BEFORE UPDATE OR DELETE ON inv.batches FOR EACH ROW EXECUTE FUNCTION core.tg_append_only();
CALL core.isolate_table('inv.batches');

-- Changed by core.stock_move only (I-1). The check is what makes selling too much impossible (I-2).
CREATE TABLE inv.stock_balances (
    tenant_id   uuid          NOT NULL,
    location_id uuid          NOT NULL,
    batch_id    uuid          NOT NULL,
    item_id     uuid          NOT NULL,
    quantity    numeric(12,2) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    PRIMARY KEY (tenant_id, location_id, batch_id),
    FOREIGN KEY (tenant_id, location_id)       REFERENCES inv.stock_locations (tenant_id, id),
    FOREIGN KEY (tenant_id, batch_id, item_id) REFERENCES inv.batches (tenant_id, id, item_id)
);
CREATE INDEX stock_balances_item_idx  ON inv.stock_balances (tenant_id, item_id);
CREATE INDEX stock_balances_batch_idx ON inv.stock_balances (tenant_id, batch_id);
CALL core.isolate_table('inv.stock_balances');

-- ---- Purchase orders ---------------------------------------------------------------------------------------
-- draft -> approved (gets its number) -> sent -> received or closed. "Partly received" follows from the lines.
CREATE TABLE inv.purchase_orders (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL,
    branch_id   uuid        NOT NULL,
    supplier_id uuid        NOT NULL,
    status      text        NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'sent', 'received', 'closed', 'cancelled')),
    number      text,
    day         date,       -- of approval
    expected_on date,
    note        text        CHECK (length(note) <= 300),
    approved_by uuid,
    idempotency_key uuid    NOT NULL,
    created_by  uuid        NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    version     int         NOT NULL DEFAULT 1,
    CHECK ((status IN ('draft', 'cancelled')) = (number IS NULL) AND (number IS NULL) = (day IS NULL) AND (number IS NULL) = (approved_by IS NULL)),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, number),
    UNIQUE (tenant_id, idempotency_key),
    FOREIGN KEY (tenant_id, branch_id)   REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, supplier_id) REFERENCES inv.suppliers (tenant_id, id),
    FOREIGN KEY (tenant_id, approved_by) REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)  REFERENCES core.users (tenant_id, id)
);
CREATE INDEX purchase_orders_branch_idx ON inv.purchase_orders (tenant_id, branch_id, id DESC);
CREATE TRIGGER purchase_orders_touch BEFORE UPDATE ON inv.purchase_orders FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('inv.purchase_orders');
CREATE TABLE inv.purchase_order_items (
    id        uuid          PRIMARY KEY DEFAULT uuidv7(),
    tenant_id uuid          NOT NULL,
    order_id  uuid          NOT NULL,
    position  smallint      NOT NULL,
    item_id   uuid          NOT NULL,
    quantity  numeric(12,2) NOT NULL CHECK (quantity > 0),
    cost      numeric(12,2) CHECK (cost >= 0), -- expected, of the line
    received  numeric(12,2) NOT NULL DEFAULT 0 CHECK (received >= 0),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, order_id, position),
    FOREIGN KEY (tenant_id, order_id) REFERENCES inv.purchase_orders (tenant_id, id),
    FOREIGN KEY (tenant_id, item_id)  REFERENCES inv.items (tenant_id, id)
);
CREATE FUNCTION inv.tg_order_item_locked() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    -- Once approved, only what arrived is written down.
    IF (SELECT status FROM inv.purchase_orders WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.order_id ELSE NEW.order_id END) <> 'draft'
       AND NOT (TG_OP = 'UPDATE' AND to_jsonb(NEW) - 'received' = to_jsonb(OLD) - 'received') THEN
        RAISE EXCEPTION 'An approved order cannot be changed. Close it and write a new one.' USING ERRCODE = 'RC422', HINT = 'order_locked';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER purchase_order_items_locked BEFORE INSERT OR UPDATE OR DELETE ON inv.purchase_order_items FOR EACH ROW EXECUTE FUNCTION inv.tg_order_item_locked();
CALL core.isolate_table('inv.purchase_order_items');

-- ---- Medicines and goods handed out ---------------------------------------------------------------------------
CREATE TABLE inv.dispensations (
    id              uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid        NOT NULL,
    branch_id       uuid        NOT NULL,
    location_id     uuid        NOT NULL,
    patient_id      uuid,       -- NULL: somebody at the counter
    prescription_id uuid,       -- NULL: a counter sale
    invoice_id      uuid,       -- NULL: the clinic does not use billing
    day             date        NOT NULL,
    head            jsonb       NOT NULL, -- as printed on the label
    idempotency_key uuid        NOT NULL,
    created_by      uuid        NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    CHECK (prescription_id IS NULL OR patient_id IS NOT NULL),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, idempotency_key),
    FOREIGN KEY (tenant_id, location_id, branch_id) REFERENCES inv.stock_locations (tenant_id, id, branch_id),
    FOREIGN KEY (tenant_id, patient_id)      REFERENCES patient.patients (tenant_id, id),
    FOREIGN KEY (tenant_id, prescription_id) REFERENCES emr.prescriptions (tenant_id, id),
    FOREIGN KEY (tenant_id, invoice_id)      REFERENCES bill.invoices (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)      REFERENCES core.users (tenant_id, id)
);
CREATE INDEX dispensations_branch_idx       ON inv.dispensations (tenant_id, branch_id, id DESC);
CREATE INDEX dispensations_patient_idx      ON inv.dispensations (tenant_id, patient_id) WHERE patient_id IS NOT NULL;
CREATE INDEX dispensations_prescription_idx ON inv.dispensations (tenant_id, prescription_id) WHERE prescription_id IS NOT NULL;
CREATE INDEX dispensations_invoice_idx      ON inv.dispensations (tenant_id, invoice_id) WHERE invoice_id IS NOT NULL;
CREATE FUNCTION inv.tg_dispensation_locked() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    -- A merge moves it to the other record; the invoice is set once.
    IF TG_OP = 'DELETE' OR to_jsonb(NEW) - '{patient_id,invoice_id}'::text[] IS DISTINCT FROM to_jsonb(OLD) - '{patient_id,invoice_id}'::text[] OR (OLD.invoice_id IS NOT NULL AND NEW.invoice_id IS DISTINCT FROM OLD.invoice_id) THEN
        RAISE EXCEPTION 'What was handed out cannot be changed. Record a return.' USING ERRCODE = 'RC422', HINT = 'dispensation_locked';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER dispensations_locked BEFORE UPDATE OR DELETE ON inv.dispensations FOR EACH ROW EXECUTE FUNCTION inv.tg_dispensation_locked();
CALL core.isolate_table('inv.dispensations');

CREATE TABLE inv.dispensation_items ( -- one row for each batch
    id                   uuid          PRIMARY KEY DEFAULT uuidv7(),
    tenant_id            uuid          NOT NULL,
    dispensation_id      uuid          NOT NULL,
    position             smallint      NOT NULL,
    prescription_item_id uuid,
    item_id              uuid          NOT NULL,
    batch_id             uuid          NOT NULL,
    name                 text          NOT NULL CHECK (length(name) BETWEEN 1 AND 300), -- as handed out
    quantity             numeric(12,2) NOT NULL CHECK (quantity > 0),
    completes            boolean       NOT NULL DEFAULT false, -- nothing more will be given for this line
    substitution_reason  text          CHECK (length(substitution_reason) BETWEEN 1 AND 300), -- another item than prescribed (I-8)
    allergies            text[],       -- recorded allergies it touches that the doctor did not answer for
    override_reason      text          CHECK (length(override_reason) BETWEEN 1 AND 300),
    CHECK (allergies IS NULL OR override_reason IS NOT NULL),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, dispensation_id, position),
    FOREIGN KEY (tenant_id, dispensation_id)      REFERENCES inv.dispensations (tenant_id, id),
    FOREIGN KEY (tenant_id, prescription_item_id) REFERENCES emr.prescription_items (tenant_id, id),
    FOREIGN KEY (tenant_id, batch_id, item_id)    REFERENCES inv.batches (tenant_id, id, item_id)
);
CREATE INDEX dispensation_items_rx_idx ON inv.dispensation_items (tenant_id, prescription_item_id) WHERE prescription_item_id IS NOT NULL;
CREATE TRIGGER dispensation_items_append_only BEFORE UPDATE OR DELETE ON inv.dispensation_items FOR EACH ROW EXECUTE FUNCTION core.tg_append_only();
CALL core.isolate_table('inv.dispensation_items');

-- ---- Everything else that moves stock, and the ledger -------------------------------------------------------------
-- One table for all of them: the lines are the ledger's. A transfer is sent and later received.
CREATE TABLE inv.stock_documents (
    id              uuid          PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid          NOT NULL,
    branch_id       uuid          NOT NULL,
    kind            text          NOT NULL CHECK (kind IN ('receipt', 'transfer', 'adjustment', 'supplier_return', 'patient_return')),
    location_id     uuid          NOT NULL,
    to_location_id  uuid,
    to_branch_id    uuid,
    supplier_id     uuid,
    order_id        uuid,
    dispensation_id uuid,
    credit_note_id  uuid,
    reason          text          CHECK (reason IN ('damaged', 'expired', 'lost', 'used', 'count')),
    reference       text          CHECK (length(reference) <= 60), -- the supplier's invoice or delivery note
    note            text          CHECK (length(note) <= 300),
    day             date          NOT NULL,
    cost            numeric(12,2) CHECK (cost >= 0), -- of a receipt
    received_at     timestamptz,
    received_by     uuid,
    idempotency_key uuid          NOT NULL,
    created_by      uuid          NOT NULL,
    created_at      timestamptz   NOT NULL DEFAULT now(),
    CHECK ((kind = 'transfer') = (to_location_id IS NOT NULL) AND (to_location_id IS NULL) = (to_branch_id IS NULL) AND to_location_id IS DISTINCT FROM location_id),
    CHECK ((kind = 'adjustment') = (reason IS NOT NULL)),
    CHECK ((kind = 'patient_return') = (dispensation_id IS NOT NULL)),
    CHECK (kind <> 'supplier_return' OR supplier_id IS NOT NULL),
    CHECK ((received_at IS NULL) = (received_by IS NULL) AND (received_at IS NULL OR kind = 'transfer')),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, idempotency_key),
    FOREIGN KEY (tenant_id, location_id, branch_id)       REFERENCES inv.stock_locations (tenant_id, id, branch_id),
    FOREIGN KEY (tenant_id, to_location_id, to_branch_id) REFERENCES inv.stock_locations (tenant_id, id, branch_id),
    FOREIGN KEY (tenant_id, supplier_id)     REFERENCES inv.suppliers (tenant_id, id),
    FOREIGN KEY (tenant_id, order_id)        REFERENCES inv.purchase_orders (tenant_id, id),
    FOREIGN KEY (tenant_id, dispensation_id) REFERENCES inv.dispensations (tenant_id, id),
    FOREIGN KEY (tenant_id, credit_note_id)  REFERENCES bill.credit_notes (tenant_id, id),
    FOREIGN KEY (tenant_id, received_by)     REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)      REFERENCES core.users (tenant_id, id)
);
CREATE INDEX stock_documents_branch_idx       ON inv.stock_documents (tenant_id, branch_id, id DESC);
CREATE INDEX stock_documents_order_idx        ON inv.stock_documents (tenant_id, order_id) WHERE order_id IS NOT NULL;
CREATE INDEX stock_documents_dispensation_idx ON inv.stock_documents (tenant_id, dispensation_id) WHERE dispensation_id IS NOT NULL;
CREATE INDEX stock_documents_transit_idx      ON inv.stock_documents (tenant_id, to_branch_id) WHERE kind = 'transfer' AND received_at IS NULL;
CREATE FUNCTION inv.tg_stock_document_locked() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF TG_OP = 'DELETE' OR OLD.received_at IS NOT NULL OR to_jsonb(NEW) - '{received_at,received_by}'::text[] IS DISTINCT FROM to_jsonb(OLD) - '{received_at,received_by}'::text[] THEN
        RAISE EXCEPTION 'Posted stock is never changed. Post the opposite.' USING ERRCODE = 'RC422', HINT = 'stock_locked';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER stock_documents_locked BEFORE UPDATE OR DELETE ON inv.stock_documents FOR EACH ROW EXECUTE FUNCTION inv.tg_stock_document_locked();
CALL core.isolate_table('inv.stock_documents');

CREATE TABLE inv.stock_ledger (
    id                   uuid          PRIMARY KEY DEFAULT uuidv7(),
    tenant_id            uuid          NOT NULL,
    branch_id            uuid          NOT NULL,
    location_id          uuid          NOT NULL,
    item_id              uuid          NOT NULL,
    batch_id             uuid          NOT NULL,
    kind                 text          NOT NULL CHECK (kind IN ('receipt', 'dispense', 'sale', 'patient_return', 'transfer_out', 'transfer_in', 'adjustment', 'supplier_return')),
    quantity             numeric(12,2) NOT NULL CHECK (quantity <> 0),
    balance              numeric(12,2) NOT NULL CHECK (balance >= 0), -- of this batch in this place, afterwards
    day                  date          NOT NULL, -- on the branch's calendar
    document_id          uuid,
    dispensation_item_id uuid,         -- also for what came back
    created_by           uuid          NOT NULL,
    created_at           timestamptz   NOT NULL DEFAULT now(),
    CHECK (CASE WHEN kind IN ('dispense', 'sale') THEN document_id IS NULL AND dispensation_item_id IS NOT NULL ELSE document_id IS NOT NULL END),
    CHECK ((kind = 'patient_return') <= (dispensation_item_id IS NOT NULL)),
    CHECK (CASE WHEN kind IN ('receipt', 'patient_return', 'transfer_in') THEN quantity > 0 WHEN kind = 'adjustment' THEN true ELSE quantity < 0 END),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, location_id, branch_id)   REFERENCES inv.stock_locations (tenant_id, id, branch_id),
    FOREIGN KEY (tenant_id, batch_id, item_id)        REFERENCES inv.batches (tenant_id, id, item_id),
    FOREIGN KEY (tenant_id, document_id)              REFERENCES inv.stock_documents (tenant_id, id),
    FOREIGN KEY (tenant_id, dispensation_item_id)     REFERENCES inv.dispensation_items (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)               REFERENCES core.users (tenant_id, id)
);
CREATE INDEX stock_ledger_item_idx         ON inv.stock_ledger (tenant_id, item_id, id DESC);
CREATE INDEX stock_ledger_day_idx          ON inv.stock_ledger (tenant_id, day, branch_id);
CREATE INDEX stock_ledger_batch_idx        ON inv.stock_ledger (tenant_id, location_id, batch_id);
CREATE INDEX stock_ledger_document_idx     ON inv.stock_ledger (tenant_id, document_id) WHERE document_id IS NOT NULL;
CREATE INDEX stock_ledger_dispensation_idx ON inv.stock_ledger (tenant_id, dispensation_item_id) WHERE dispensation_item_id IS NOT NULL;
CREATE TRIGGER stock_ledger_append_only BEFORE UPDATE OR DELETE ON inv.stock_ledger FOR EACH ROW EXECUTE FUNCTION core.tg_append_only();
CALL core.isolate_table('inv.stock_ledger');

-- ---- Billing: goods on an invoice, and customers without a record ----------------------------------------------------
ALTER TABLE bill.invoices ALTER patient_id DROP NOT NULL, ADD CONSTRAINT invoices_customer_check CHECK (patient_id IS NOT NULL OR kind = 'pharmacy');
ALTER TABLE bill.payments ALTER patient_id DROP NOT NULL;
ALTER TABLE bill.invoice_items ADD COLUMN dispensation_item_id uuid,
    ADD CONSTRAINT invoice_items_dispensation_check CHECK ((source = 'dispensation') = (dispensation_item_id IS NOT NULL)),
    ADD CONSTRAINT invoice_items_dispensation_uq UNIQUE (tenant_id, dispensation_item_id),
    ADD CONSTRAINT invoice_items_dispensation_fk FOREIGN KEY (tenant_id, dispensation_item_id) REFERENCES inv.dispensation_items (tenant_id, id);

-- ---- The morning email about stock --------------------------------------------------------------------------------------
ALTER TABLE core.notifications ADD COLUMN user_id uuid,
    DROP CONSTRAINT notifications_kind_check, DROP CONSTRAINT notifications_check,
    ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('booked', 'moved', 'cancelled', 'reminder', 'day_sheet', 'stock')),
    ADD CONSTRAINT notifications_about_check CHECK (CASE kind
        WHEN 'day_sheet' THEN num_nulls(day, practitioner_id) = 0 AND num_nonnulls(appointment_id, starts_at, user_id) = 0
        WHEN 'stock'     THEN num_nulls(day, user_id) = 0 AND num_nonnulls(appointment_id, starts_at, practitioner_id) = 0
        ELSE num_nulls(appointment_id, starts_at) = 0 AND num_nonnulls(day, practitioner_id, user_id) = 0 END),
    ADD CONSTRAINT notifications_user_fk FOREIGN KEY (tenant_id, user_id) REFERENCES core.users (tenant_id, id);
CREATE UNIQUE INDEX notifications_stock_uq ON core.notifications (tenant_id, branch_id, day, user_id) WHERE kind = 'stock';

GRANT SELECT, INSERT, UPDATE ON inv.stock_locations, inv.suppliers, inv.stock_balances, inv.purchase_orders TO rivecore_exec;
GRANT SELECT, INSERT, DELETE ON inv.purchase_order_items TO rivecore_exec; -- a draft's lines are replaced as a whole (D-6)
GRANT UPDATE (received) ON inv.purchase_order_items TO rivecore_exec;
GRANT SELECT, INSERT ON inv.batches, inv.dispensations, inv.dispensation_items, inv.stock_documents, inv.stock_ledger TO rivecore_exec;
GRANT UPDATE (patient_id, invoice_id) ON inv.dispensations TO rivecore_exec;
GRANT UPDATE (received_at, received_by) ON inv.stock_documents TO rivecore_exec;

INSERT INTO meta.schema_migrations (version, name) VALUES ('009', 'inventory');
COMMIT;
