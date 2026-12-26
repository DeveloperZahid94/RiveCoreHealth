-- =============================================================================
-- V001: migration ledger, schemas, privileges, request context, generic triggers,
-- and the one procedure that puts a table under tenant isolation.
-- Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

CREATE SCHEMA IF NOT EXISTS meta;
CREATE TABLE IF NOT EXISTS meta.schema_migrations (
    version     text        PRIMARY KEY,
    name        text        NOT NULL,
    checksum    text,
    applied_at  timestamptz NOT NULL DEFAULT now()
);
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '001') THEN
        RAISE EXCEPTION 'Migration V001 is already applied';
    END IF;
END $$;
CREATE TABLE meta.repeatable_scripts (
    path        text        PRIMARY KEY,
    checksum    text        NOT NULL,
    previous    text[]      NOT NULL DEFAULT '{}',
    applied_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE meta.migration_runs (
    id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source      text        NOT NULL,
    actor       text        NOT NULL,
    started_at  timestamptz NOT NULL,
    duration_ms int         NOT NULL,
    applied     text[]      NOT NULL,
    failed_file text,
    error       text
);

-- Tables (docs 3.3). The API has no access to any of these.
CREATE SCHEMA core;
CREATE SCHEMA clinic;
CREATE SCHEMA patient;
CREATE SCHEMA sched;
CREATE SCHEMA emr;
CREATE SCHEMA inv;
CREATE SCHEMA bill;
-- Functions: the only surface the API can reach.
CREATE SCHEMA app;      -- staff realm, owned by rivecore_exec, bound by RLS
CREATE SCHEMA portal;   -- patient realm, owned by rivecore_exec, bound by RLS
CREATE SCHEMA plat;     -- Super Admin, owned by rivecore_owner
CREATE SCHEMA sys;      -- before sign-in, owned by rivecore_owner

GRANT USAGE ON SCHEMA core, clinic, patient, sched, emr, inv, bill TO rivecore_exec;
GRANT USAGE, CREATE ON SCHEMA app, portal TO rivecore_exec;
GRANT USAGE ON SCHEMA app, portal, plat, sys TO rivecore_app;

-- PostgreSQL lets PUBLIC execute new functions. Turn that off, then grant the API
-- role execute in the four function schemas only.
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE rivecore_exec REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE rivecore_exec IN SCHEMA app, portal GRANT EXECUTE ON FUNCTIONS TO rivecore_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA plat, sys GRANT EXECUTE ON FUNCTIONS TO rivecore_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA core, clinic, patient, sched, emr, inv, bill GRANT EXECUTE ON FUNCTIONS TO rivecore_exec;

-- -----------------------------------------------------------------------------
-- Request context, set per transaction by the API from the VERIFIED token (T-1, T-5).
-- Missing context is NULL, so every RLS policy matches nothing: fail closed.
-- -----------------------------------------------------------------------------
CREATE FUNCTION core.current_tenant() RETURNS uuid LANGUAGE sql STABLE PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;

CREATE FUNCTION core.current_user_id() RETURNS uuid LANGUAGE sql STABLE PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

CREATE FUNCTION core.current_request_id() RETURNS text LANGUAGE sql STABLE PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT nullif(current_setting('app.request_id', true), '') $$;

CREATE FUNCTION core.current_ip() RETURNS inet LANGUAGE sql STABLE PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT nullif(current_setting('app.ip', true), '')::inet $$;

-- Keeps updated_at and the optimistic-lock version.
CREATE FUNCTION core.tg_touch() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    NEW.updated_at := now();
    NEW.version    := OLD.version + 1;
    RETURN NEW;
END $$;

-- Audit log, ledgers, signed records: no UPDATE or DELETE, not even by the owner.
CREATE FUNCTION core.tg_append_only() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'RC403', HINT = 'append_only';
END $$;

-- -----------------------------------------------------------------------------
-- Call once for every tenant table, right after creating it:
--   CALL core.isolate_table('patient.patients');
-- rivecore_exec sees only the current tenant. The owner (sys and plat functions,
-- migrations) keeps access through its own explicit policy, because RLS is forced.
-- -----------------------------------------------------------------------------
CREATE PROCEDURE core.isolate_table(p_table regclass, p_column name DEFAULT 'tenant_id')
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', p_table);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', p_table);
    EXECUTE format('CREATE POLICY tenant_isolation ON %s TO rivecore_exec USING (%I = core.current_tenant()) WITH CHECK (%I = core.current_tenant())',
                   p_table, p_column, p_column);
    EXECUTE format('CREATE POLICY owner_access ON %s TO rivecore_owner USING (true) WITH CHECK (true)', p_table);
END $$;

INSERT INTO meta.schema_migrations (version, name) VALUES ('001', 'foundation');
COMMIT;
