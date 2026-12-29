-- =============================================================================
-- V018: a clinic with expense payments and payslips can be deleted and restored (docs 10.7), like the others in V012.
-- Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '018') THEN
        RAISE EXCEPTION 'Migration V018 is already applied';
    END IF;
END $$;
DROP TRIGGER expense_payments_append_only ON bill.expense_payments;
CREATE TRIGGER expense_payments_append_only BEFORE UPDATE OR DELETE ON bill.expense_payments FOR EACH ROW WHEN (NOT core.moving_clinic()) EXECUTE FUNCTION core.tg_append_only();
DROP TRIGGER pay_slips_append_only ON hr.pay_slips;
CREATE TRIGGER pay_slips_append_only BEFORE UPDATE OR DELETE ON hr.pay_slips FOR EACH ROW WHEN (NOT core.moving_clinic()) EXECUTE FUNCTION core.tg_append_only();
INSERT INTO meta.schema_migrations (version, name) VALUES ('018', 'move_team');
COMMIT;
