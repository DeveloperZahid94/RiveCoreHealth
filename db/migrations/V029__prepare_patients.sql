-- =============================================================================
-- V029: preparing a patient (reason, allergies, vitals) is a module of its own (docs 1.8), so that
-- reception can have it without the medical records. Whoever had visits taken away does not get it
-- back by this. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '029') THEN
        RAISE EXCEPTION 'Migration V029 is already applied';
    END IF;
END $$;
INSERT INTO core.modules (code, features, needs_patients, position) VALUES ('preparation', '{emr}', true, 3);
INSERT INTO core.user_modules (tenant_id, user_id, module_code, allowed)
SELECT m.tenant_id, m.user_id, 'preparation', false FROM core.user_modules m
 WHERE m.module_code = 'visits' AND NOT m.allowed
   AND EXISTS (SELECT 1 FROM core.user_roles r WHERE r.tenant_id = m.tenant_id AND r.user_id = m.user_id AND r.role_code IN ('doctor', 'nurse'));
-- Reception prepares only for whom Patients is still open.
INSERT INTO core.user_modules (tenant_id, user_id, module_code, allowed)
SELECT m.tenant_id, m.user_id, 'preparation', false FROM core.user_modules m WHERE m.module_code = 'patients' AND NOT m.allowed
ON CONFLICT DO NOTHING;
INSERT INTO meta.schema_migrations (version, name) VALUES ('029', 'prepare_patients');
COMMIT;
