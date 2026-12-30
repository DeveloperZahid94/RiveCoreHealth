-- =============================================================================
-- The tools of the console: maintenance, opening a clinic as one of its people, passwords, and above all what the
-- database page can NOT do (docs 9.7). Rolls back.
-- =============================================================================
BEGIN;
INSERT INTO core.platform_admins (id, email, full_name, role, status) VALUES
    ('00000000-0000-7000-8000-00000000018a', 'root@t018.test', 'Rita Root', 'super_admin', 'active'), ('00000000-0000-7000-8000-00000000018b', 'sam@t018.test', 'Sam Support', 'support', 'active');
CREATE FUNCTION sys.t_fails(p_sql text, VARIADIC p_codes text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE h text; s text;
BEGIN
    BEGIN EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS h = PG_EXCEPTION_HINT, s = RETURNED_SQLSTATE;
        IF coalesce(h, '') <> ALL (p_codes) AND s <> ALL (p_codes) THEN RAISE EXCEPTION 'FAIL: % gave % % (%), expected %', p_sql, s, h, SQLERRM, p_codes; END IF;
        RETURN;
    END;
    RAISE EXCEPTION 'FAIL: % was accepted, expected %', p_sql, p_codes;
END $$;
CREATE FUNCTION sys.t_ok(p boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF p IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', p_what; END IF; END $$;
CREATE FUNCTION sys.t_as(p_tenant uuid, p_user uuid, p_admin text) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('app.tenant_id', coalesce(p_tenant::text, ''), true), set_config('app.user_id', coalesce(p_user::text, ''), true), set_config('app.platform_admin_id', CASE WHEN p_admin <> '' THEN '00000000-0000-7000-8000-00000000018' || p_admin ELSE '' END, true) $$;
CREATE FUNCTION sys.t_direct(p_sql text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE r text; BEGIN EXECUTE p_sql INTO r; RETURN r; END $$;
-- Reading makes the transaction read-only for good: each one in a transaction part that is undone.
CREATE FUNCTION sys.t_read(p_sql text, p_tenant uuid) RETURNS json LANGUAGE plpgsql AS $$
DECLARE r json;
BEGIN
    BEGIN r := plat.sql_read(p_sql, p_tenant); RAISE EXCEPTION USING ERRCODE = 'TUNDO'; EXCEPTION WHEN SQLSTATE 'TUNDO' THEN NULL; END;
    RETURN r;
END $$;
GRANT EXECUTE ON FUNCTION sys.t_direct(text) TO rivecore_app;

DO $$ -- every table has a view, or is left out on purpose; no view shows a secret
DECLARE v text;
BEGIN
    SELECT string_agg(n.nspname || '.' || c.relname, ', ') INTO v FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind = 'r' AND n.nspname IN ('core', 'clinic', 'patient', 'sched', 'emr', 'inv', 'bill', 'hr') AND c.relname NOT IN ('mail_retries', 'message_channels', 'import_rows', 'outbox', 'sql_changes')
       AND to_regclass('data.' || quote_ident(c.relname)) IS NULL;
    IF v IS NOT NULL THEN RAISE EXCEPTION 'FAIL: no view for %. Touch db/functions/R__63_platform_tools.sql', v; END IF;
    SELECT string_agg(c.relname || '.' || a.attname, ', ') INTO v FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0
     WHERE c.relnamespace = 'data'::regnamespace AND c.relkind = 'v' AND (a.atttypid = 'bytea'::regtype OR a.attname ~ 'password|secret|token|sealed|_lat$|_lng$');
    IF v IS NOT NULL THEN RAISE EXCEPTION 'FAIL: shown on the database page: %', v; END IF;
    IF has_schema_privilege('rivecore_sql', 'auth', 'USAGE') OR has_schema_privilege('rivecore_sql', 'core', 'USAGE') OR has_schema_privilege('rivecore_sql', 'patient', 'USAGE') THEN RAISE EXCEPTION 'FAIL: rivecore_sql reaches the tables'; END IF;
END $$;

SET LOCAL ROLE rivecore_app;
DO $$
DECLARE
    base jsonb := '{"planCode":"multi_branch","currency":"USD","theme":"teal","trialDays":14,"branchName":"Main","timezone":"UTC","ownerName":"Olive Owner","categories":["dental"]}';
    a uuid; b uuid; ao uuid; ab uuid; nurse uuid; g uuid; guest uuid; r jsonb; j json; f text;
BEGIN
    PERFORM sys.t_as(NULL, NULL, 'a');
    a := plat.tenant_create(base || '{"name":"Alpha","slug":"t018-alpha","ownerEmail":"owner@t018a.test"}', sha256('18a')) ->> 'id'; b := plat.tenant_create(base || '{"name":"Beta","slug":"t018-beta","ownerEmail":"owner@t018b.test"}', sha256('18b')) ->> 'id';
    ao := sys.t_direct(format('UPDATE core.users SET status = ''active'' WHERE tenant_id = %L RETURNING id', a));
    PERFORM sys.t_as(a, ao, ''); ab := app.branch_list() -> 0 ->> 'id';
    nurse := app.staff_save(NULL, NULL, jsonb_build_object('fullName', 'Nina', 'email', 'nina@t018.test', 'roles', '["nurse"]'::jsonb, 'branchIds', jsonb_build_array(ab)), sha256('n')) ->> 'id'; PERFORM sys.t_direct(format('UPDATE core.users SET status = ''active'' WHERE id = %L RETURNING id', nurse));
    PERFORM sys.t_direct(format('INSERT INTO patient.patients (tenant_id, mrn, full_name, branch_id, sex, birth_date, phone) SELECT %L, ''P-1'', ''Private Person'', %L, ''female'', ''1990-01-01'', ''+15550100'' RETURNING id', a, ab));

    -- ---- Only a Super Admin; support may see the people -----------------------------------------------------------------------------------------
    FOREACH f IN ARRAY ARRAY['plat.sql_tables()', 'plat.sql_read(''SELECT 1'', NULL)', 'plat.sql_write(''DELETE FROM rooms WHERE true'', NULL, NULL)', 'plat.database_health()', 'plat.service_stop_set(1, NULL)', format('plat.person_temporary_password(%L, %L, ''x'')', a, ao), format('plat.support_view_as(%L, %L, ''Looking for a problem'', 30, ''x'')', a, ao), 'plat.restore_rows(''core.tenants'', ''[]'')', format('plat.restore_finish(%L)', a), 'plat.restore_check(NULL, ''x'')'] LOOP
        PERFORM sys.t_as(NULL, NULL, 'b'); PERFORM sys.t_fails('SELECT ' || f, 'permission_denied');
        PERFORM sys.t_as(a, ao, ''); PERFORM sys.t_fails('SELECT ' || f, 'session_ended');
    END LOOP;
    PERFORM sys.t_as(NULL, NULL, 'b'); PERFORM sys.t_ok(jsonb_array_length(plat.people_list(a)) = 2 AND plat.people_list(b)::text NOT LIKE '%Nina%', 'the people of one clinic');

    -- ---- Maintenance -------------------------------------------------------------------------------------------------------------------------------
    PERFORM sys.t_as(NULL, NULL, 'a');
    IF sys.service_stop_get() IS NOT NULL THEN PERFORM plat.service_stop_set((plat.service_stop_get() ->> 'version')::int, NULL); END IF;
    PERFORM sys.t_fails(format('SELECT plat.service_stop_set(%s, ''{"startsAt":"2020-01-01T00:00:00Z","until":"2020-01-02T00:00:00Z","message":"New version"}'')', plat.service_stop_get() ->> 'version'), 'invalid_input');
    PERFORM plat.service_stop_set((plat.service_stop_get() ->> 'version')::int, jsonb_build_object('startsAt', now(), 'until', now() + interval '1 hour', 'message', 'New version', 'patients', false));
    PERFORM sys.t_ok(sys.service_stop_get() ->> 'message' = 'New version' AND plat.service_stop_get() ->> 'on' = 'true', 'closed'); PERFORM sys.t_fails('SELECT plat.service_stop_set(0, NULL)', 'version_conflict');
    PERFORM plat.service_stop_set((plat.service_stop_get() ->> 'version')::int, NULL); PERFORM sys.t_ok(sys.service_stop_get() IS NULL, 'open again');

    -- ---- A password for somebody, and a look as that person --------------------------------------------------------------------------------------------
    PERFORM sys.t_fails(format('SELECT plat.person_temporary_password(%L, %L, ''x'')', b, ao), 'not_found'); PERFORM sys.t_fails(format('SELECT plat.support_view_as(%L, %L, ''Looking for a problem'', 30, ''x'')', b, ao), 'not_found'); PERFORM sys.t_fails(format('SELECT plat.support_view_as(%L, %L, ''Hm'', 30, ''x'')', a, ao), 'invalid_input');
    PERFORM sys.t_ok(plat.person_temporary_password(a, ao, '$argon2id$temp') > now() + interval '6 days', 'seven days');
    PERFORM sys.t_ok(sys.t_direct(format('SELECT password_temporary_until IS NOT NULL FROM auth.accounts WHERE user_id = %L', ao)) = 'true', 'an own password must be chosen');
    g := plat.support_view_as(a, nurse, 'The queue looks empty', 30, sha256('code'));
    guest := sys.support_enter(sha256('code'), sha256('refresh'), 'Desk') ->> 'subjectId';
    PERFORM sys.t_ok(sys.t_direct(format('SELECT string_agg(role_code, '','') FROM core.user_roles WHERE user_id = %L', guest)) = 'nurse', 'what a nurse sees');
    PERFORM sys.t_as(a, guest, ''); PERFORM sys.t_ok(jsonb_array_length(app.branch_list()) = 1, 'the clinic opens'); PERFORM sys.t_fails('SELECT app.staff_list()', 'permission_denied');
    PERFORM sys.t_as(NULL, NULL, 'a'); PERFORM plat.support_view_as(a, ao, 'What does the owner see?', 30, sha256('code2'));
    PERFORM sys.t_as(a, guest, ''); r := app.settings_get(); PERFORM sys.t_fails(format('SELECT app.settings_update(%s, ''security'', ''{"idleMinutes":10,"twoStepRoles":[],"oneDevice":true,"supportBy":"owner"}'')', r ->> 'version'), 'support_read_only');
    PERFORM sys.t_ok(sys.t_direct(format('SELECT count(*) FROM core.owner_mails WHERE tenant_id = %L AND kind = ''support_opened'' AND user_id = %L', a, ao)) = '2' AND sys.t_direct(format('SELECT count(*) FROM core.owner_mails WHERE user_id = %L', guest)) = '0', 'the owner is told, the guest is not an owner');
    PERFORM sys.t_as(NULL, NULL, 'a'); PERFORM plat.support_end((SELECT (x ->> 'id')::uuid FROM jsonb_array_elements(plat.support_list(a)) x WHERE x ->> 'status' = 'given'));

    -- ---- The database page: reads ------------------------------------------------------------------------------------------------------------------------
    PERFORM sys.t_ok((plat.database_health() #>> '{connections,max}')::int > 0 AND jsonb_array_length(plat.database_health() -> 'tables') > 10, 'health');
    j := sys.t_read('SELECT id, name FROM tenants WHERE slug LIKE ''t018-%'' ORDER BY name', NULL); PERFORM sys.t_ok(j -> 'columns' ->> 1 = 'name' AND json_array_length(j -> 'rows') = 2 AND j #>> '{rows,0,1}' = 'Alpha', 'a query');
    PERFORM sys.t_ok(json_array_length(sys.t_read('SELECT * FROM users', a) -> 'rows') = 3 AND sys.t_read('SELECT * FROM users', a)::text NOT LIKE '%t018b%', 'one clinic only');
    PERFORM sys.t_ok(json_array_length(sys.t_read('SELECT * FROM patients', a) -> 'rows') = 0, 'patients stay hidden (T-9)');
    PERFORM sys.t_ok(sys.t_direct('SELECT string_agg(changes::text, '' '') FROM core.platform_audit WHERE action LIKE ''database.%''') IS NULL, 'the reads above were undone');
    FOREACH f IN ARRAY ARRAY['SELECT * FROM auth.accounts', 'SELECT * FROM core.tenants', 'SELECT * FROM patient.patients', 'SELECT * FROM message_channels', 'SELECT 1; SELECT 2', 'UPDATE rooms SET name = ''x''', 'DROP TABLE rooms', 'WITH x AS (DELETE FROM rooms RETURNING 1) SELECT * FROM x', 'SELECT set_config(''app.sql_scope'', '''', true)', 'SELECT pg_read_file(''/etc/passwd'')',
                              'SELECT plat.tenant_list(NULL, NULL, NULL, 10)', 'SELECT data._write(''DELETE FROM rooms WHERE true'')', 'COPY rooms TO ''/tmp/x''', 'SELECT * FROM U&"set\005fconfig"(''a'', ''b'', true)'] LOOP
        PERFORM sys.t_fails(format('SELECT sys.t_read(%L, NULL)', f), '42501', '42601', '42P11', '42P01', '25006', 'sql_refused', '0A000');
    END LOOP;
    -- With access to the records, that clinic's patients can be read; nothing of the other clinic.
    PERFORM plat.support_view_as(a, ao, 'Records do not open', 30, sha256('code3'));
    PERFORM sys.t_ok(json_array_length(sys.t_read('SELECT full_name FROM patients', NULL) -> 'rows') = 1, 'with access');
    PERFORM sys.t_fails('SELECT plat.sql_write(''UPDATE patients SET full_name = ''''X'''' WHERE true'', NULL, NULL)', '42501');

    -- ---- and writes ----------------------------------------------------------------------------------------------------------------------------------------
    PERFORM sys.t_direct(format('INSERT INTO clinic.rooms (tenant_id, branch_id, kind, name) SELECT tenant_id, id, ''procedure'', ''Room '' || slug FROM core.branches x CROSS JOIN (VALUES (''one''), (''two'')) v (slug) WHERE x.tenant_id IN (%L, %L) RETURNING id', a, b));
    r := plat.sql_write('UPDATE rooms SET name = ''Changed'' || id WHERE name LIKE ''Room %''', a, NULL); PERFORM sys.t_ok(r ->> 'rows' = '2' AND r #>> '{sample,0,name}' LIKE 'Room %' AND sys.t_direct('SELECT count(*) FROM clinic.rooms WHERE name LIKE ''Changed%''') = '0', 'a trial changes nothing: ' || r::text);
    PERFORM sys.t_fails(format('SELECT plat.sql_write(''UPDATE rooms SET name = ''''Changed'''' || id WHERE name LIKE ''''Room %%'''''', %L, 1)', a), 'rows_changed');
    PERFORM plat.sql_write('UPDATE rooms SET name = ''Changed'' || id WHERE name LIKE ''Room %''', a, 2);
    PERFORM sys.t_ok(sys.t_direct('SELECT count(*) FROM clinic.rooms WHERE name LIKE ''Changed%''') = '2' AND sys.t_direct(format('SELECT count(*) FROM clinic.rooms WHERE tenant_id = %L AND name LIKE ''Room %%''', b)) = '2', 'one clinic only');
    PERFORM sys.t_ok(plat.sql_tables() #>> '{changes,0,rows}' = '2' AND sys.t_direct('SELECT rows_before::text FROM core.sql_changes ORDER BY id DESC LIMIT 1') LIKE '%Room %', 'the old rows are kept');
    FOREACH f IN ARRAY ARRAY['DELETE FROM users WHERE true', 'UPDATE users SET email = ''x'' WHERE true', 'DELETE FROM audit_log WHERE true', 'DELETE FROM platform_audit WHERE true', 'UPDATE payments SET amount = 1 WHERE true', 'DELETE FROM tenants WHERE true', 'UPDATE rooms SET tenant_id = id WHERE true', 'INSERT INTO rooms (name) VALUES (''x'')', 'DROP TABLE rooms',
                              'UPDATE rooms SET name = ''x'' WHERE true RETURNING to_jsonb(old.*) AS o) SELECT ''[]''::jsonb; DELETE FROM rooms WHERE true; WITH w AS (SELECT 1 AS o'] LOOP
        PERFORM sys.t_fails(format('SELECT plat.sql_write(%L, NULL, NULL)', f), '42501', '42601', '42P11', '42703');
    END LOOP;
    RAISE NOTICE 'ALL CHECKS PASSED';
END $$;
ROLLBACK;
