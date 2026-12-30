-- =============================================================================
-- RiveCoreHealth bootstrap: run once per database server, as a superuser. Running it again changes nothing
-- that is there and adds what a newer version needs (roles that exist keep their passwords).
--
--   psql -U postgres -d rivecore -v owner_password='...' -v app_password='...' \
--        -f db/bootstrap/00_roles.sql
--
--   rivecore_owner  LOGIN    Runs migrations. Owns tables, `sys` and `plat` functions.
--   rivecore_exec   NOLOGIN  Owns the `app` and `portal` functions. Bound by RLS.
--   rivecore_app    LOGIN    The API's connection. May ONLY execute functions.
--   rivecore_sql    NOLOGIN  Runs what a Super Admin types in the console's database page. Sees only the views in `data`.
--
-- None of these is a superuser or has BYPASSRLS.
-- =============================================================================
\set ON_ERROR_STOP on

SELECT format('CREATE ROLE rivecore_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD %L', :'owner_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rivecore_owner') \gexec

SELECT 'CREATE ROLE rivecore_exec NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rivecore_exec') \gexec

SELECT format('CREATE ROLE rivecore_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD %L', :'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rivecore_app') \gexec

SELECT 'CREATE ROLE rivecore_sql NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rivecore_sql') \gexec

-- The owner may switch to exec to create the functions exec owns, and to app so that
-- db/tests can create fixtures and then act exactly as the API does. This gives the
-- owner nothing it does not already have; app and exec gain nothing at all.
GRANT rivecore_exec TO rivecore_owner;
GRANT rivecore_sql  TO rivecore_owner;
GRANT pg_read_all_stats TO rivecore_owner; -- how busy the database is, for the console's database page
GRANT rivecore_app  TO rivecore_owner WITH INHERIT FALSE, SET TRUE;

ALTER DATABASE :"DBNAME" OWNER TO rivecore_owner;
REVOKE ALL ON DATABASE :"DBNAME" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"DBNAME" TO rivecore_app;
REVOKE ALL ON SCHEMA public FROM PUBLIC;

-- Safety limits for the API connection.
ALTER ROLE rivecore_app SET statement_timeout = '15s';
ALTER ROLE rivecore_app SET idle_in_transaction_session_timeout = '30s';
