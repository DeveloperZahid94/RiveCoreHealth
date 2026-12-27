-- =============================================================================
-- V013  Bringing a clinic in (CS-10, docs 10.6): what came from which file, and undo.
-- =============================================================================
CREATE TABLE core.import_batches (
    id              uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid        NOT NULL,
    kind            text        NOT NULL CHECK (kind IN ('patients', 'services', 'suppliers', 'items', 'stock', 'balances')),
    file_name       text        NOT NULL CHECK (length(file_name) BETWEEN 1 AND 120),
    branch_id       uuid,       -- patients and balances
    location_id     uuid,       -- stock
    rows            int         NOT NULL CHECK (rows > 0), -- brought in
    undone          int         NOT NULL DEFAULT 0 CHECK (undone BETWEEN 0 AND rows),
    undone_at       timestamptz,
    idempotency_key uuid        NOT NULL,
    created_by      uuid        NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    UNIQUE (tenant_id, idempotency_key),
    CHECK ((branch_id IS NOT NULL) = (kind IN ('patients', 'balances')) AND (location_id IS NOT NULL) = (kind = 'stock')),
    FOREIGN KEY (tenant_id, branch_id)   REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, location_id) REFERENCES inv.stock_locations (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)  REFERENCES core.users (tenant_id, id)
);
CALL core.isolate_table('core.import_batches');

-- One row of the file and what it became. Gone once it is undone.
CREATE TABLE core.import_rows (
    tenant_id uuid NOT NULL,
    record_id uuid NOT NULL, -- a patient, service, supplier, item, stock batch or invoice
    batch_id  uuid NOT NULL,
    row_no    int  NOT NULL,
    PRIMARY KEY (tenant_id, record_id),
    FOREIGN KEY (tenant_id, batch_id) REFERENCES core.import_batches (tenant_id, id)
);
CREATE INDEX import_rows_batch_idx ON core.import_rows (tenant_id, batch_id);
CALL core.isolate_table('core.import_rows');

GRANT SELECT, INSERT, UPDATE ON core.import_batches TO rivecore_exec;
GRANT SELECT, INSERT, DELETE ON core.import_rows TO rivecore_exec;

-- Undo is the only thing that deletes these, and the database lets it touch only what an import brought (D-6).
-- The owner's role is a member of rivecore_exec and still deletes whole clinics. What was used since is held by its foreign keys.
CREATE POLICY imported_only ON patient.patients AS RESTRICTIVE FOR DELETE TO rivecore_exec USING (current_user <> 'rivecore_exec' OR EXISTS (SELECT 1 FROM core.import_rows r WHERE r.tenant_id = patients.tenant_id AND r.record_id = patients.id));
CREATE POLICY imported_only ON clinic.services  AS RESTRICTIVE FOR DELETE TO rivecore_exec USING (current_user <> 'rivecore_exec' OR EXISTS (SELECT 1 FROM core.import_rows r WHERE r.tenant_id = services.tenant_id AND r.record_id = services.id));
CREATE POLICY imported_only ON inv.suppliers    AS RESTRICTIVE FOR DELETE TO rivecore_exec USING (current_user <> 'rivecore_exec' OR EXISTS (SELECT 1 FROM core.import_rows r WHERE r.tenant_id = suppliers.tenant_id AND r.record_id = suppliers.id));
CREATE POLICY imported_only ON inv.items        AS RESTRICTIVE FOR DELETE TO rivecore_exec USING (current_user <> 'rivecore_exec' OR EXISTS (SELECT 1 FROM core.import_rows r WHERE r.tenant_id = items.tenant_id AND r.record_id = items.id));
GRANT DELETE ON patient.patients, clinic.services, inv.suppliers, inv.items TO rivecore_exec;

-- What patients owed before the clinic came: to be collected, but not earned here. Reports of revenue leave it out.
ALTER TABLE bill.invoices DROP CONSTRAINT invoices_kind_check;
ALTER TABLE bill.invoices ADD CONSTRAINT invoices_kind_check CHECK (kind IN ('visit', 'pharmacy', 'other', 'opening'));
