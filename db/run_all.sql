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
\i db/migrations/V007__consultation.sql
\i db/migrations/V008__billing.sql
\i db/migrations/V009__inventory.sql
\i db/migrations/V010__dental.sql
\i db/migrations/V011__portal.sql
\i db/migrations/V012__platform.sql
\i db/migrations/V013__import.sql
\i db/migrations/V014__websites.sql
\i db/functions/R__10_core_helpers.sql
\i db/functions/R__20_sys_auth.sql
\i db/functions/R__25_accounts_for_clinics.sql
\i db/functions/R__26_clinic_packs.sql
\i db/functions/R__30_app_clinic.sql
\i db/functions/R__31_app_settings.sql
\i db/functions/R__32_app_staff.sql
\i db/functions/R__33_app_patients.sql
\i db/functions/R__34_app_scheduling.sql
\i db/functions/R__35_app_visits.sql
\i db/functions/R__36_app_prescriptions.sql
\i db/functions/R__37_app_billing.sql
\i db/functions/R__38_app_finance.sql
\i db/functions/R__39_app_inventory.sql
\i db/functions/R__40_app_pharmacy.sql
\i db/functions/R__41_app_stock_reports.sql
\i db/functions/R__42_app_dental.sql
\i db/functions/R__43_app_reports.sql
\i db/functions/R__44_app_administration.sql
\i db/functions/R__45_portal.sql
\i db/functions/R__46_app_import.sql
\i db/functions/R__47_sites.sql
\i db/functions/R__50_sys_jobs.sql
\i db/functions/R__55_sys_clinics.sql
\i db/functions/R__56_demo_clinic.sql
\i db/functions/R__60_platform.sql
\i db/functions/R__61_platform_operations.sql
\i db/seed/R__10_reference_data.sql
\i db/seed/R__15_clinical_reference.sql
\i db/seed/R__20_category_packs.sql
\i db/seed/R__30_site_templates.sql
