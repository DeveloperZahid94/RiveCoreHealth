-- =============================================================================
-- Manual full run on a fresh database, as rivecore_owner, from the repo root:
--   psql "postgresql://rivecore_owner:<pwd>@localhost:5434/rivecore" -f db/run_all.sql
-- db/bootstrap/00_roles.sql must have been run once as superuser.
-- Add every new file here (rule D-13; a unit test checks it).
-- =============================================================================
\set ON_ERROR_STOP on
\i db/migrations/V001__foundation.sql
\i db/migrations/V002__tenancy_access.sql
\i db/migrations/V003__identity.sql
\i db/migrations/V004__clinic_setup.sql
\i db/migrations/V005__patients.sql
\i db/migrations/V006__scheduling.sql
\i db/functions/R__10_core_helpers.sql
\i db/functions/R__20_sys_auth.sql
\i db/functions/R__25_accounts_for_clinics.sql
\i db/functions/R__26_clinic_packs.sql
\i db/functions/R__30_app_clinic.sql
\i db/functions/R__31_app_settings.sql
\i db/functions/R__32_app_staff.sql
\i db/functions/R__33_app_patients.sql
\i db/functions/R__34_app_scheduling.sql
\i db/functions/R__50_sys_jobs.sql
\i db/functions/R__60_platform.sql
\i db/seed/R__10_reference_data.sql
\i db/seed/R__20_category_packs.sql
