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
\i db/functions/R__10_core_helpers.sql
\i db/functions/R__20_sys_auth.sql
\i db/functions/R__30_app_clinic.sql
\i db/functions/R__60_platform.sql
\i db/seed/R__10_reference_data.sql
