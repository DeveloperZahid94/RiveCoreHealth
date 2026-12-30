-- =============================================================================
-- Tools of the console: maintenance (docs 9.6), the people of a clinic and opening it as one of them (6.6), and the
-- database page (9.7).
--
-- The safety of the database page does not depend on reading the statement:
--   * it runs as rivecore_sql, which owns no table and sees only the views in `data`: no passwords, sessions or keys;
--   * a view shows patients of a clinic only while this admin has access to its records (T-9);
--   * reads go through a cursor in a READ ONLY transaction, so one query and no writes;
--   * writes are wrapped in WITH (...), where PostgreSQL accepts no DDL, and never reach patients, money or logs.
-- After adding a table or column in a migration, touch this file so the views are made again (T018 fails until then).
-- Last change: V024. Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

-- ---- Maintenance ----------------------------------------------------------------------------------------------------

-- Asked by the API every few seconds. NULL: nothing planned.
CREATE OR REPLACE FUNCTION sys.service_stop_get() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT jsonb_build_object('message', message, 'startsAt', starts_at, 'until', until, 'patients', patients) FROM core.service_stop WHERE starts_at IS NOT NULL $$;

CREATE OR REPLACE FUNCTION plat.service_stop_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin();
    RETURN (SELECT jsonb_build_object('on', starts_at IS NOT NULL, 'message', message, 'startsAt', starts_at, 'until', until, 'patients', patients, 'version', version) FROM core.service_stop);
END $$;

-- p_data NULL: open again.
CREATE OR REPLACE FUNCTION plat.service_stop_set(p_version int, p_data jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin('super_admin');
    UPDATE core.service_stop SET starts_at = CASE WHEN p_data IS NOT NULL THEN greatest((p_data ->> 'startsAt')::timestamptz, now()) END, until = (p_data ->> 'until')::timestamptz,
           message = coalesce(btrim(p_data ->> 'message'), message), patients = coalesce((p_data ->> 'patients')::boolean, false) WHERE version = p_version;
    IF NOT FOUND THEN PERFORM auth.conflict('setting'); END IF;
    PERFORM auth.platform_log(CASE WHEN p_data IS NULL THEN 'service.opened' ELSE 'service.stopped' END, 'service', NULL, coalesce(p_data, '{}'));
EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION 'The end must be after the start' USING ERRCODE = 'RC400', HINT = 'invalid_input';
END $$;

-- ---- The people of a clinic -------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION plat.people_list(p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin('support');
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'fullName', u.full_name, 'email', u.email, 'status', u.status, 'lastSignInAt', a.last_sign_in_at, 'temporary', a.password_temporary_until,
                        'online', EXISTS (SELECT 1 FROM auth.sessions s WHERE s.account_id = a.id AND s.ended_at IS NULL AND s.expires_at > now() AND s.last_seen_at > now() - interval '20 minutes'),
                        'roles', (SELECT coalesce(jsonb_agg(r.name ORDER BY r.name), '[]') FROM core.user_roles x JOIN core.roles r ON r.code = x.role_code WHERE x.tenant_id = u.tenant_id AND x.user_id = u.id)) ORDER BY u.status = 'disabled', lower(u.full_name)), '[]')
              FROM core.users u LEFT JOIN auth.accounts a ON a.user_id = u.id WHERE u.tenant_id = p_tenant AND u.archived_at IS NULL AND u.support_until IS NULL);
END $$;

-- For anybody who cannot get in: works for 7 days, ends every session, and an own password must be chosen (A-13). The API has checked the admin's password again.
CREATE OR REPLACE FUNCTION plat.person_temporary_password(p_tenant uuid, p_user uuid, p_password_hash text) RETURNS timestamptz
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_account uuid; v_until timestamptz := now() + interval '7 days';
BEGIN
    PERFORM auth.require_admin('super_admin');
    IF NOT EXISTS (SELECT 1 FROM core.users WHERE tenant_id = p_tenant AND id = p_user AND archived_at IS NULL AND support_until IS NULL) THEN RAISE EXCEPTION 'Person not found' USING ERRCODE = 'RC404', HINT = 'not_found'; END IF;
    IF EXISTS (SELECT 1 FROM core.users WHERE id = p_user AND status = 'disabled') THEN RAISE EXCEPTION 'This person is disabled in the clinic' USING ERRCODE = 'RC409', HINT = 'person_disabled'; END IF;
    INSERT INTO auth.accounts (user_id) VALUES (p_user) ON CONFLICT (user_id) DO NOTHING;
    UPDATE auth.accounts SET password_hash = p_password_hash, password_temporary_until = v_until, password_changed_at = now(), failed_count = 0, locked_until = NULL WHERE user_id = p_user RETURNING id INTO v_account;
    PERFORM auth.end_sessions(v_account, 'temporary_password');
    UPDATE auth.one_time_tokens SET used_at = now() WHERE account_id = v_account AND used_at IS NULL;
    PERFORM auth.platform_log('clinic.person_password', 'user', p_user, '{}', p_tenant);
    RETURN v_until;
END $$;

-- A Super Admin opens a clinic at once and sees what one of its people sees. Nothing can be changed; the clinic sees it in its log, its owners get an email and can end it.
CREATE OR REPLACE FUNCTION plat.support_view_as(p_tenant uuid, p_user uuid, p_reason text, p_minutes int, p_code bytea) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_admin uuid := auth.require_admin('super_admin'); v uuid; v_name text; v_guest uuid; v_person text; v_account uuid;
BEGIN
    PERFORM 1 FROM core.tenants WHERE id = p_tenant AND status <> 'closed';
    IF NOT FOUND THEN RAISE EXCEPTION 'Clinic not found' USING ERRCODE = 'RC404', HINT = 'not_found'; END IF;
    SELECT full_name INTO v_person FROM core.users WHERE tenant_id = p_tenant AND id = p_user AND status = 'active' AND archived_at IS NULL AND support_until IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Only an active person can be opened' USING ERRCODE = 'RC404', HINT = 'not_found'; END IF;
    PERFORM auth.support_close(id) FROM core.support_grants WHERE tenant_id = p_tenant AND admin_id = v_admin AND status IN ('asked', 'given');
    SELECT full_name INTO v_name FROM core.platform_admins WHERE id = v_admin;
    INSERT INTO core.support_grants (tenant_id, admin_id, admin_name, reason, scope, minutes, expires_at, view_as, direct)
    VALUES (p_tenant, v_admin, v_name, btrim(p_reason), 'person', p_minutes, now() + interval '1 hour', p_user, true) RETURNING id INTO v;
    PERFORM auth.support_admit(v);
    SELECT g.user_id INTO v_guest FROM core.support_grants g WHERE g.id = v;
    SELECT id INTO STRICT v_account FROM auth.accounts WHERE user_id = v_guest;
    PERFORM auth.issue_token(v_account, 'support', p_code, interval '1 minute');
    PERFORM auth.platform_log('support.view_as', 'support_grant', v, jsonb_build_object('grant', v, 'admin', v_name, 'person', v_person, 'reason', btrim(p_reason), 'minutes', p_minutes), p_tenant);
    PERFORM auth.tell_owners(p_tenant, 'support_opened', v::text, jsonb_build_object('admin', v_name, 'person', v_person, 'reason', btrim(p_reason), 'minutes', p_minutes));
    RETURN v;
EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION 'Say in a sentence what you need to look at' USING ERRCODE = 'RC400', HINT = 'invalid_input';
END $$;

-- ---- The database page: how is it --------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION plat.database_health() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin('super_admin');
    RETURN (SELECT jsonb_build_object(
        'version', current_setting('server_version'), 'startedAt', pg_postmaster_start_time(), 'sizeBytes', pg_database_size(current_database()),
        'cacheHit', round(100.0 * d.blks_hit / nullif(d.blks_hit + d.blks_read, 0), 1), 'commits', d.xact_commit, 'rollbacks', d.xact_rollback, 'deadlocks', d.deadlocks,
        'connections', (SELECT jsonb_build_object('max', current_setting('max_connections')::int, 'total', count(*), 'active', count(*) FILTER (WHERE state = 'active' AND pid <> pg_backend_pid()), 'stuck', count(*) FILTER (WHERE state LIKE 'idle in transaction%' AND state_change < now() - interval '1 minute'),
                               'waiting', count(*) FILTER (WHERE wait_event_type = 'Lock'), 'longestSeconds', coalesce(max(extract(epoch FROM now() - query_start)) FILTER (WHERE state = 'active' AND pid <> pg_backend_pid()), 0)::int) FROM pg_stat_activity WHERE datname = current_database()),
        'migration', (SELECT max(version) FROM meta.schema_migrations),
        'tables', (SELECT jsonb_agg(to_jsonb(t)) FROM (
            SELECT s.schemaname || '.' || s.relname AS name, s.n_live_tup AS rows, s.n_dead_tup AS dead, pg_total_relation_size(s.relid) AS bytes, pg_indexes_size(s.relid) AS "indexBytes", greatest(s.last_vacuum, s.last_autovacuum) AS "cleanedAt",
                   s.n_dead_tup > 1000 AND s.n_dead_tup > s.n_live_tup * 0.3 AS "needsCleaning"
              FROM pg_stat_user_tables s ORDER BY pg_total_relation_size(s.relid) DESC LIMIT 25) t)) FROM pg_stat_database d WHERE d.datname = current_database());
END $$;

-- ---- One view for each table ---------------------------------------------------------------------------------------------------

DO $$ DECLARE v record; BEGIN -- the views use the function below
    FOR v IN SELECT relname FROM pg_class WHERE relnamespace = 'data'::regnamespace AND relkind = 'v' LOOP EXECUTE format('DROP VIEW data.%I', v.relname); END LOOP;
END $$;

-- The clinics whose patients this admin may see now.
CREATE OR REPLACE FUNCTION data._patient_clinics() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT tenant_id FROM core.support_grants WHERE admin_id = nullif(current_setting('app.platform_admin_id', true), '')::uuid AND status = 'given' AND scope IN ('records', 'person') AND expires_at > now() $$;
REVOKE ALL ON FUNCTION data._patient_clinics() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION data._patient_clinics() TO rivecore_sql;

DO $$
DECLARE
    hidden    text[] := '{core.mail_retries,core.message_channels,core.import_rows,core.outbox,core.sql_changes}';
    places    text[] := '{in_lat,in_lng,out_lat,out_lng}'; -- where somebody was: only for the clinic itself
    patients  text[] := '{core.notifications,core.audit_log,core.access_log,core.import_batches,core.media_files,inv.dispensation_items}';
    general   text[] := '{emr.icd10,emr.form_templates,emr.form_template_versions,emr.rx_favourites}';
    -- History, money, stock and who may do what: to read, never to change here.
    read_only text[] := '{core.platform_audit,core.platform_admins,core.support_grants,core.exports,core.clinic_deletions,core.owner_mails,core.subscription_payments,core.job_runs,core.number_sequences,core.permissions,core.roles,core.role_permissions,
                          core.module_permissions,core.modules,core.user_roles,core.users,core.service_stop,core.tickets,core.ticket_messages,core.ticket_notes,hr.pay,hr.pay_runs,hr.pay_slips,hr.pay_extras,hr.shifts,inv.stock_ledger,inv.stock_balances,inv.stock_documents}';
    fixed     text[] := '{id,tenant_id,created_at,updated_at,version}';
    t record; v_cols text; v_change text; v_scope text; v_patient boolean; v_where text;
BEGIN
    FOR t IN SELECT c.oid, c.relname::text AS name, n.nspname || '.' || c.relname AS full_name, n.nspname AS schema FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE c.relkind = 'r' AND n.nspname IN ('core', 'clinic', 'patient', 'sched', 'emr', 'inv', 'bill', 'hr') LOOP
        CONTINUE WHEN t.full_name = ANY (hidden);
        v_patient := t.full_name = ANY (patients) OR (t.schema IN ('patient', 'sched', 'emr') AND t.full_name <> ALL (general)) OR core.patient_rows(t.oid::regclass) IS NOT NULL;
        SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum), string_agg(quote_ident(attname), ', ' ORDER BY attnum) FILTER (WHERE attname <> ALL (fixed) AND attgenerated = ''),
               CASE WHEN t.full_name = 'core.tenants' THEN 'id' WHEN bool_or(attname = 'tenant_id') THEN 'tenant_id' WHEN bool_or(attname = 'about_tenant') THEN 'about_tenant' END
          INTO v_cols, v_change, v_scope FROM pg_attribute WHERE attrelid = t.oid AND attnum > 0 AND NOT attisdropped AND atttypid <> 'bytea'::regtype AND attname <> ALL (places);
        v_where := concat_ws(' AND ', CASE WHEN v_scope IS NOT NULL THEN format('coalesce(nullif(current_setting(''app.sql_scope'', true), ''''), %1$I::text) IS NOT DISTINCT FROM %1$I::text', v_scope) END,
                                      CASE WHEN v_patient AND v_scope IS NOT NULL THEN format('%I = ANY (ARRAY(SELECT data._patient_clinics()))', v_scope) END);
        EXECUTE format('CREATE VIEW data.%I AS SELECT %s FROM %I.%1$I', t.name, v_cols, t.schema) || CASE WHEN v_where <> '' THEN ' WHERE ' || v_where ELSE '' END;
        EXECUTE format('COMMENT ON VIEW data.%I IS %L', t.name, CASE WHEN v_patient THEN 'patients' ELSE '' END);
        EXECUTE format('GRANT SELECT ON data.%I TO rivecore_sql', t.name);
        IF NOT v_patient AND v_scope = 'tenant_id' AND t.schema <> 'bill' AND t.full_name <> ALL (read_only) THEN
            EXECUTE format('GRANT UPDATE (%s), DELETE ON data.%I TO rivecore_sql', v_change, t.name);
        END IF;
    END LOOP;
END $$;

-- ---- The two functions that run the statement, owned by the restricted role -------------------------------------------------------------

GRANT CREATE ON SCHEMA data TO rivecore_sql;
SET LOCAL ROLE rivecore_sql;

CREATE OR REPLACE FUNCTION data._read(p_sql text, p_limit int) RETURNS json
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = data, pg_catalog, pg_temp
AS $$
DECLARE c refcursor; r record; v_cols json; v_rows json[] := '{}'; v_more boolean := false; n int := 0;
BEGIN
    OPEN c FOR EXECUTE p_sql; -- refuses several statements, and anything that is not a query
    LOOP
        FETCH c INTO r;
        EXIT WHEN NOT FOUND;
        IF n = p_limit THEN v_more := true; EXIT; END IF;
        n := n + 1;
        IF v_cols IS NULL THEN SELECT json_agg(e.key ORDER BY e.o) INTO v_cols FROM json_each(row_to_json(r)) WITH ORDINALITY AS e(key, value, o); END IF;
        -- As text, so money and large numbers arrive exactly as stored.
        v_rows := v_rows || (SELECT json_agg(left(e.value, 2000) ORDER BY e.o) FROM json_each_text(row_to_json(r)) WITH ORDINALITY AS e(key, value, o));
    END LOOP;
    CLOSE c;
    RETURN json_build_object('columns', coalesce(v_cols, '[]'), 'rows', array_to_json(v_rows), 'more', v_more);
END $$;

CREATE OR REPLACE FUNCTION data._write(p_sql text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = data, pg_catalog, pg_temp
AS $$
DECLARE c refcursor; v jsonb;
BEGIN
    -- A cursor and not EXECUTE: that would run every statement in the text and keep only the last answer.
    OPEN c FOR EXECUTE 'WITH w AS (' || p_sql || E'\nRETURNING to_jsonb(old.*) AS o) SELECT coalesce(jsonb_agg(o), ''[]'') FROM w';
    FETCH c INTO v;
    CLOSE c;
    RETURN v;
END $$;

REVOKE ALL ON FUNCTION data._read(text, int), data._write(text) FROM PUBLIC;
RESET ROLE;
REVOKE CREATE ON SCHEMA data FROM rivecore_sql;

-- ---- The doors for the console --------------------------------------------------------------------------------------------------------------

-- The statement may not say who is asking or for which clinic: that is set here.
CREATE OR REPLACE FUNCTION auth.sql_begin(p_sql text, p_tenant uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_admin uuid := auth.require_admin('super_admin');
BEGIN
    IF p_sql ~* 'set_config|u&' THEN RAISE EXCEPTION 'Settings cannot be changed here' USING ERRCODE = 'RC422', HINT = 'sql_refused'; END IF;
    PERFORM set_config('app.sql_scope', coalesce(p_tenant::text, ''), true);
    RETURN v_admin;
END $$;

CREATE OR REPLACE FUNCTION plat.sql_tables() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin('super_admin');
    RETURN jsonb_build_object(
        'tables', (SELECT jsonb_agg(jsonb_build_object('name', c.relname, 'patients', obj_description(c.oid, 'pg_class') IS NOT DISTINCT FROM 'patients', 'change', has_any_column_privilege('rivecore_sql', c.oid, 'UPDATE'),
                        'columns', (SELECT jsonb_agg(jsonb_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod)) ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped)) ORDER BY c.relname)
                     FROM pg_class c WHERE c.relnamespace = 'data'::regnamespace AND c.relkind = 'v'),
        'clinics', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) ORDER BY lower(name)), '[]') FROM core.tenants),
        'changes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'at', x.created_at, 'admin', a.full_name, 'clinic', t.name, 'statement', x.statement, 'rows', x.row_count) ORDER BY x.id DESC), '[]')
                      FROM (SELECT * FROM core.sql_changes ORDER BY id DESC LIMIT 25) x JOIN core.platform_admins a ON a.id = x.admin_id LEFT JOIN core.tenants t ON t.id = x.about_tenant));
END $$;

-- Only the first words of a statement go to the log: a condition can hold somebody's name (P-1).
CREATE OR REPLACE FUNCTION plat.sql_read(p_sql text, p_tenant uuid) RETURNS json
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.sql_begin(p_sql, p_tenant);
    PERFORM auth.platform_note('database.read', p_tenant, jsonb_build_object('sql', regexp_replace(left(p_sql, 1000), '''[^'']*''?', '''…''', 'g')));
    PERFORM set_config('transaction_read_only', 'on', true); -- cannot be switched back in this transaction
    RETURN data._read(p_sql, 500);
END $$;

-- p_expected NULL: a trial, everything is undone. Otherwise the number of rows the admin confirmed.
CREATE OR REPLACE FUNCTION plat.sql_write(p_sql text, p_tenant uuid, p_expected int) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_admin uuid := auth.sql_begin(p_sql, p_tenant); v_before jsonb; n int;
BEGIN
    BEGIN
        v_before := data._write(p_sql);
        n := jsonb_array_length(v_before);
        IF p_expected IS NULL THEN RAISE EXCEPTION USING ERRCODE = 'RCDRY', MESSAGE = 'trial'; END IF;
    EXCEPTION WHEN SQLSTATE 'RCDRY' THEN NULL; -- undoes the statement; the variables keep their values
    END;
    IF n > 5000 THEN RAISE EXCEPTION 'This would change % rows. The limit is 5000 at a time.', n USING ERRCODE = 'RC422', HINT = 'too_many_rows'; END IF;
    IF p_expected IS NOT NULL THEN
        IF n <> p_expected THEN RAISE EXCEPTION 'The data changed since the trial: % rows now, % confirmed. Nothing was changed.', n, p_expected USING ERRCODE = 'RC409', HINT = 'rows_changed'; END IF;
        INSERT INTO core.sql_changes (admin_id, about_tenant, statement, row_count, rows_before) VALUES (v_admin, p_tenant, p_sql, n, v_before);
        PERFORM auth.platform_note('database.changed', p_tenant, jsonb_build_object('sql', regexp_replace(left(p_sql, 1000), '''[^'']*''?', '''…''', 'g'), 'rows', n));
    END IF;
    RETURN jsonb_build_object('rows', n, 'sample', (SELECT coalesce(jsonb_agg(e), '[]') FROM (SELECT e FROM jsonb_array_elements(v_before) e LIMIT 20) s));
END $$;

COMMIT;
