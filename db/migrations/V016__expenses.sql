-- =============================================================================
-- V016: expenses as a module of its own (docs 1.7 EX-1 to EX-8): own categories with a budget,
-- who is paid, bills that are paid later or in parts, receipts, and expenses that repeat.
-- Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '016') THEN
        RAISE EXCEPTION 'Migration V016 is already applied';
    END IF;
END $$;

ALTER TABLE core.media_files DROP CONSTRAINT media_files_used_as_check,
    ADD CONSTRAINT media_files_used_as_check CHECK (used_as IN ('document', 'photo', 'logo', 'signature', 'staff_photo', 'site', 'receipt', 'selfie'));

CREATE TABLE bill.expense_categories (
    tenant_id   uuid          NOT NULL REFERENCES core.tenants (id),
    code        text          NOT NULL CHECK (code ~ '^[a-z0-9_]{2,40}$'), -- salaries: used by the payroll
    name        text          NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
    budget      numeric(12,2) CHECK (budget > 0), -- for a month in the whole clinic
    archived_at timestamptz,
    created_at  timestamptz   NOT NULL DEFAULT now(),
    updated_at  timestamptz   NOT NULL DEFAULT now(),
    version     int           NOT NULL DEFAULT 1,
    PRIMARY KEY (tenant_id, code)
);
CREATE UNIQUE INDEX expense_categories_name_uq ON bill.expense_categories (tenant_id, lower(name)) WHERE archived_at IS NULL;
CREATE TRIGGER expense_categories_touch BEFORE UPDATE ON bill.expense_categories FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('bill.expense_categories');
INSERT INTO bill.expense_categories (tenant_id, code, name)
SELECT t.id, c.code, c.name FROM core.tenants t
 CROSS JOIN (VALUES ('rent', 'Rent'), ('salaries', 'Salaries'), ('utilities', 'Utilities'), ('supplies', 'Supplies'), ('other', 'Other')) c (code, name);

-- Who the clinic pays: the landlord, the electricity company. Suppliers of stock are in the inventory.
CREATE TABLE bill.payees (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL,
    name        text        NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
    phone       text        CHECK (length(phone) <= 40),
    email       text        CHECK (length(email) <= 254),
    note        text        CHECK (length(note) <= 300),
    archived_at timestamptz,
    created_by  uuid        NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    version     int         NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by) REFERENCES core.users (tenant_id, id)
);
CREATE UNIQUE INDEX payees_name_uq ON bill.payees (tenant_id, lower(name)) WHERE archived_at IS NULL;
CREATE TRIGGER payees_touch BEFORE UPDATE ON bill.payees FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('bill.payees');

CREATE TABLE bill.expense_repeats (
    id           uuid          PRIMARY KEY DEFAULT uuidv7(),
    tenant_id    uuid          NOT NULL,
    branch_id    uuid          NOT NULL,
    category     text          NOT NULL,
    payee_id     uuid,
    amount       numeric(12,2) NOT NULL CHECK (amount > 0),
    note         text          CHECK (length(note) <= 300),
    every_months int           NOT NULL DEFAULT 1 CHECK (every_months IN (1, 2, 3, 6, 12)),
    month_day    int           NOT NULL CHECK (month_day BETWEEN 1 AND 31), -- the 31st is the last day of a shorter month
    next_on      date          NOT NULL,
    archived_at  timestamptz,
    created_by   uuid          NOT NULL,
    created_at   timestamptz   NOT NULL DEFAULT now(),
    updated_at   timestamptz   NOT NULL DEFAULT now(),
    version      int           NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, branch_id)  REFERENCES core.branches (tenant_id, id),
    FOREIGN KEY (tenant_id, category)   REFERENCES bill.expense_categories (tenant_id, code),
    FOREIGN KEY (tenant_id, payee_id)   REFERENCES bill.payees (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by) REFERENCES core.users (tenant_id, id)
);
CREATE INDEX expense_repeats_due_idx ON bill.expense_repeats (next_on) WHERE archived_at IS NULL;
CREATE TRIGGER expense_repeats_touch BEFORE UPDATE ON bill.expense_repeats FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('bill.expense_repeats');

-- What was bought stays as it is; paying it is a record of its own. A row from before has its way of paying in both places.
ALTER TABLE bill.expenses DROP CONSTRAINT expenses_category_check,
    ALTER COLUMN method_id DROP NOT NULL,
    ADD COLUMN payee_id  uuid,
    ADD COLUMN due_on    date,
    ADD COLUMN reference text CHECK (length(reference) <= 60), -- the number on the bill
    ADD COLUMN repeat_id uuid,
    ADD COLUMN source    text NOT NULL DEFAULT 'person' CHECK (source IN ('person', 'repeat', 'payroll')),
    ADD COLUMN reason    text CHECK (length(reason) <= 300),   -- of a reversal
    ADD FOREIGN KEY (tenant_id, category)  REFERENCES bill.expense_categories (tenant_id, code),
    ADD FOREIGN KEY (tenant_id, payee_id)  REFERENCES bill.payees (tenant_id, id),
    ADD FOREIGN KEY (tenant_id, repeat_id) REFERENCES bill.expense_repeats (tenant_id, id);
CREATE UNIQUE INDEX expenses_repeat_uq ON bill.expenses (tenant_id, repeat_id, due_on) WHERE repeat_id IS NOT NULL AND reverses_id IS NULL;
CREATE INDEX expenses_payee_idx ON bill.expenses (tenant_id, payee_id) WHERE payee_id IS NOT NULL;
CALL core.defer_foreign_keys('bill.expenses');

CREATE TABLE bill.expense_payments (
    id              uuid          PRIMARY KEY DEFAULT uuidv7(),
    tenant_id       uuid          NOT NULL,
    expense_id      uuid          NOT NULL,
    day             date          NOT NULL,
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
    FOREIGN KEY (tenant_id, expense_id)  REFERENCES bill.expenses (tenant_id, id),
    FOREIGN KEY (tenant_id, method_id)   REFERENCES bill.payment_methods (tenant_id, id),
    FOREIGN KEY (tenant_id, reverses_id) REFERENCES bill.expense_payments (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by)  REFERENCES core.users (tenant_id, id)
);
CREATE INDEX expense_payments_expense_idx ON bill.expense_payments (tenant_id, expense_id);
CREATE TRIGGER expense_payments_append_only BEFORE UPDATE OR DELETE ON bill.expense_payments FOR EACH ROW EXECUTE FUNCTION core.tg_append_only();
INSERT INTO bill.expense_payments (tenant_id, expense_id, day, amount, method_id, idempotency_key, created_by, created_at)
SELECT tenant_id, id, day, amount, method_id, uuidv7(), created_by, created_at FROM bill.expenses WHERE reverses_id IS NULL;
INSERT INTO bill.expense_payments (tenant_id, expense_id, day, amount, method_id, reverses_id, idempotency_key, created_by, created_at)
SELECT r.tenant_id, r.reverses_id, r.day, r.amount, r.method_id, p.id, uuidv7(), r.created_by, r.created_at
  FROM bill.expenses r JOIN bill.expense_payments p ON p.tenant_id = r.tenant_id AND p.expense_id = r.reverses_id;
CALL core.isolate_table('bill.expense_payments');

CREATE TABLE bill.expense_files (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL,
    expense_id  uuid        NOT NULL,
    file_id     uuid,       -- NULL: taken away again
    created_by  uuid        NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    removed_at  timestamptz,
    CHECK ((file_id IS NULL) = (removed_at IS NOT NULL)),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, expense_id) REFERENCES bill.expenses (tenant_id, id),
    FOREIGN KEY (tenant_id, file_id)    REFERENCES core.media_files (tenant_id, id),
    FOREIGN KEY (tenant_id, created_by) REFERENCES core.users (tenant_id, id)
);
CREATE INDEX expense_files_expense_idx ON bill.expense_files (tenant_id, expense_id);
CALL core.isolate_table('bill.expense_files');

GRANT SELECT, INSERT, UPDATE ON bill.expense_categories, bill.payees, bill.expense_repeats TO rivecore_exec;
GRANT SELECT, INSERT ON bill.expense_payments, bill.expense_files TO rivecore_exec;
GRANT UPDATE (file_id, removed_at) ON bill.expense_files TO rivecore_exec;

-- Whoever could write down expenses with Billing until now keeps them. From here the Super Admin decides.
INSERT INTO core.features (code, name) VALUES ('expenses', 'Expenses') ON CONFLICT DO NOTHING;
INSERT INTO core.plan_features (plan_code, feature_code) SELECT plan_code, 'expenses' FROM core.plan_features WHERE feature_code = 'billing' ON CONFLICT DO NOTHING;
INSERT INTO core.tenant_features (tenant_id, feature_code, enabled) SELECT tenant_id, 'expenses', enabled FROM core.tenant_features WHERE feature_code = 'billing' ON CONFLICT DO NOTHING;

INSERT INTO meta.schema_migrations (version, name) VALUES ('016', 'expenses');
COMMIT;
