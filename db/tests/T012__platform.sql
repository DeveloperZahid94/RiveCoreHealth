-- =============================================================================
-- Reports, logs, support access, exports, subscriptions, demo clinics and deletion:
-- isolation (T-6) first, then the rules of docs 6.6, 10.3 and 10.7. Rolls back.
-- =============================================================================
BEGIN;
INSERT INTO core.platform_admins (id, email, full_name, role, status) VALUES
    ('00000000-0000-7000-8000-00000000012a', 'root@t012.test', 'Rita Root', 'super_admin', 'active'), ('00000000-0000-7000-8000-00000000012b', 'help@t012.test', 'Hugo Help', 'support', 'active');
INSERT INTO auth.accounts (admin_id) VALUES ('00000000-0000-7000-8000-00000000012a'), ('00000000-0000-7000-8000-00000000012b');
CREATE FUNCTION sys.t_fails(p_sql text, p_hint text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE h text;
BEGIN
    BEGIN EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS h = PG_EXCEPTION_HINT;
        IF h IS DISTINCT FROM p_hint THEN RAISE EXCEPTION 'FAIL: % gave % (%), expected %', p_sql, h, SQLERRM, p_hint; END IF;
        RETURN;
    END;
    RAISE EXCEPTION 'FAIL: % was accepted, expected %', p_sql, p_hint;
END $$;
-- For a forged clinic either answer will do: not signed in there, or not allowed.
CREATE FUNCTION sys.t_refused(p_sql text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE h text;
BEGIN
    BEGIN EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS h = PG_EXCEPTION_HINT;
        IF h IN ('session_ended', 'permission_denied') THEN RETURN; END IF;
        RAISE EXCEPTION 'FAIL: % gave % (%)', p_sql, h, SQLERRM;
    END;
    RAISE EXCEPTION 'FAIL: % was accepted for a forged clinic', p_sql;
END $$;
CREATE FUNCTION sys.t_ok(p boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF p IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', p_what; END IF; END $$;
CREATE FUNCTION sys.t_is(p_got text, p_want text, p_what text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL: %: got %, expected %', p_what, p_got, p_want; END IF; END $$;
CREATE FUNCTION sys.t_as(p_tenant uuid, p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('app.tenant_id', coalesce(p_tenant::text, ''), true), set_config('app.user_id', coalesce(p_user::text, ''), true), set_config('app.platform_admin_id', '', true) $$;
CREATE FUNCTION sys.t_admin(p_end text) RETURNS void LANGUAGE sql AS $$ SELECT sys.t_as(NULL, NULL); SELECT set_config('app.platform_admin_id', '00000000-0000-7000-8000-00000000012' || p_end, true) $$;
CREATE FUNCTION sys.t_direct(p_sql text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN EXECUTE p_sql; END $$;
CREATE FUNCTION sys.t_one(p_sql text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v text; BEGIN EXECUTE p_sql INTO v; RETURN v; END $$;
CREATE FUNCTION sys.t_owner(p_tenant uuid) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$ UPDATE core.users SET status = 'active' WHERE tenant_id = p_tenant AND email LIKE 'owner%' RETURNING id $$;
-- Makes the copy that waits, as the worker does. The checksum is made up.
CREATE FUNCTION sys.t_export() RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE j jsonb := sys.export_claim(); t jsonb; r jsonb; v_after text; n jsonb := '{}'; v_all jsonb := '{}'; c int;
BEGIN
    FOR t IN SELECT * FROM jsonb_array_elements(j -> 'tables') LOOP
        c := 0; v_after := NULL;
        LOOP
            r := sys.export_rows((j ->> 'id')::uuid, t ->> 'name', v_after, 7);
            c := c + jsonb_array_length(r -> 'rows'); v_after := r ->> 'next';
            v_all := v_all || jsonb_build_object(t ->> 'name', coalesce(v_all -> (t ->> 'name'), '[]') || (r -> 'rows'));
            EXIT WHEN v_after IS NULL;
        END LOOP;
        n := n || jsonb_build_object(t ->> 'name', c);
    END LOOP;
    PERFORM sys.export_done((j ->> 'id')::uuid, n, 1000, sha256('the file'));
    RETURN j || jsonb_build_object('rows', n, 'all', v_all);
END $$;

-- An appointment as it was: day, hour, minutes, how it ended.
CREATE FUNCTION sys.t_appt(p_tenant uuid, p_branch uuid, p_patient uuid, p_prac uuid, p_service uuid, p_day date, p_hour int, p_minutes int, p_status text, p_source text) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
    INSERT INTO sched.appointments (tenant_id, branch_id, patient_id, practitioner_id, service_id, starts_at, ends_at, busy, status, source)
    SELECT p_tenant, p_branch, p_patient, p_prac, p_service, y.a, y.b, tstzrange(y.a, y.b), p_status, p_source
      FROM (SELECT (p_day + make_time(p_hour, 0, 0)) AT TIME ZONE 'UTC' AS a, (p_day + make_time(p_hour, 0, 0)) AT TIME ZONE 'UTC' + make_interval(mins => p_minutes) AS b) y $$;

SET LOCAL ROLE rivecore_app;
DO $$
DECLARE
    base jsonb := '{"categories":["general_practice"],"planCode":"multi_branch","currency":"USD","theme":"teal","trialDays":14,"branchName":"Main","timezone":"UTC","ownerName":"Olive Owner"}';
    a uuid; b uuid; ao uuid; bo uuid; ab uuid; bb uuid; west uuid; doc uuid; recep uuid; dp uuid; s1 uuid; s2 uuid; p uuid[] := '{}'; bp uuid; r jsonb; x jsonb; i int; v uuid; inv uuid; g uuid; g2 uuid; bg uuid; guest uuid; e uuid; be uuid; m uuid; k uuid; f text; tab text; kept text;
    d date := (now() AT TIME ZONE 'UTC')::date; log jsonb := jsonb_build_object('from', (now() AT TIME ZONE 'UTC')::date - 1, 'to', (now() AT TIME ZONE 'UTC')::date + 1);
BEGIN
    PERFORM sys.t_admin('a');
    a := plat.tenant_create(base || '{"name":"Alpha","slug":"t012-alpha","ownerEmail":"owner@t012a.test"}', sha256('a')) ->> 'id';
    b := plat.tenant_create(base || '{"name":"Beta","slug":"t012-beta","ownerEmail":"owner@t012b.test"}', sha256('b')) ->> 'id';
    ao := sys.t_owner(a); bo := sys.t_owner(b);
    PERFORM sys.t_as(b, bo);
    bb := app.branch_list() -> 0 ->> 'id';
    bp := app.patient_save(NULL, NULL, jsonb_build_object('branchId', bb, 'fullName', 'Beta Patient', 'sex', 'male', 'birthDate', '1980-01-01', 'phone', '+1 555 01000', 'email', NULL)) ->> 'id';

    PERFORM sys.t_as(a, ao);
    ab := app.branch_list() -> 0 ->> 'id';
    west := app.branch_save(NULL, NULL, '{"name":"West","timezone":"UTC","phone":null}') ->> 'id';
    recep := app.staff_save(NULL, NULL, jsonb_build_object('fullName', 'Rosa', 'email', 'rosa@t012.test', 'roles', '["receptionist"]'::jsonb, 'branchIds', jsonb_build_array(ab)), sha256('r')) ->> 'id';
    doc := app.staff_save(NULL, NULL, jsonb_build_object('fullName', 'Dana', 'email', 'dana@t012.test', 'roles', '["doctor"]'::jsonb, 'branchIds', jsonb_build_array(ab)), sha256('d')) ->> 'id';
    PERFORM sys.t_direct(format('UPDATE core.users SET status = ''active'' WHERE tenant_id = %L', a));
    r := app.practitioner_save(doc, NULL, '{"title":"Dr","registrationNo":"R1","portalVisible":true,"about":null,"active":true,"specialties":[],"services":null}');
    dp := r ->> 'id';
    PERFORM app.schedule_set(dp, (r ->> 'version')::int, ab, (SELECT jsonb_agg(jsonb_build_object('weekday', w, 'from', '09:00', 'to', '10:00')) FROM generate_series(1, 7) w));
    s1 := app.service_list() -> 0 ->> 'id'; s2 := app.service_list() -> 1 ->> 'id';
    FOR i IN 1 .. 4 LOOP
        p := p || (app.patient_save(NULL, NULL, jsonb_build_object('branchId', ab, 'fullName', 'Patient ' || i, 'sex', CASE WHEN i < 4 THEN 'female' ELSE 'male' END, 'birthDate', (d - 365 * 20 * i)::text, 'phone', '+1 555 0100' || i, 'email', NULL)) ->> 'id')::uuid;
    END LOOP;

    -- ---- Reports against figures worked out by hand (exit rule of Phase 10) --------------------------------
    PERFORM sys.t_appt(a, ab, p[1], dp, s1, d - 10, 9, 30, 'completed', 'staff');
    PERFORM sys.t_appt(a, ab, p[2], dp, s1, d - 10, 10, 30, 'completed', 'staff');
    PERFORM sys.t_appt(a, ab, p[3], dp, s2, d - 9, 9, 15, 'no_show', 'staff');
    PERFORM sys.t_appt(a, ab, p[4], dp, s2, d - 9, 10, 15, 'cancelled', 'portal');
    PERFORM sys.t_appt(a, west, p[1], dp, s2, d - 8, 9, 45, 'completed', 'portal');
    PERFORM sys.t_appt(a, ab, p[1], dp, s1, d - 30, 9, 30, 'completed', 'staff');  -- before the period
    PERFORM sys.t_appt(a, ab, p[1], dp, s1, d - 10, 14, 30, 'expired', 'portal'); -- never booked
    r := app.report_appointments(NULL, d - 10, d - 8);
    PERFORM sys.t_is((r - 'byPractitioner' - 'byService' - 'byWeekday')::text, '{"came": 3, "ahead": 0, "total": 5, "noShow": 1, "online": 2, "unknown": 0, "walkIns": 0, "onlyMine": false, "cancelled": 1}', 'appointments of three days');
    -- Booked 30+30+15+45, without the cancelled one; three days of one hour in Main.
    PERFORM sys.t_is(r #>> '{byPractitioner,0,bookedMinutes}', '120', 'booked minutes'); PERFORM sys.t_is(r #>> '{byPractitioner,0,workingMinutes}', '180', 'working minutes');
    PERFORM sys.t_is(app.report_appointments(west, d - 10, d - 8) ->> 'total', '1', 'one branch');
    PERFORM sys.t_as(a, doc);
    PERFORM sys.t_is(app.report_appointments(NULL, d - 10, d - 8) ->> 'onlyMine', 'true', 'a doctor sees their own');
    PERFORM sys.t_fails(format('SELECT app.report_patients(NULL, %L, %L)', d - 10, d), 'permission_denied');
    PERFORM sys.t_as(a, ao);

    -- Two invoices of 100 and 50, 60 collected, 30 spent, today.
    m := app.billing_options_get() #>> '{methods,0,id}';
    FOREACH f IN ARRAY '{100,50}'::text[] LOOP
        inv := app.invoice_save(NULL, NULL, gen_random_uuid(), jsonb_build_object('branchId', ab, 'patientId', p[1], 'items', jsonb_build_array(jsonb_build_object('name', 'Work', 'quantity', '1', 'unitPrice', f, 'discount', '0')))) ->> 'id';
        PERFORM app.invoice_issue(inv, NULL);
    END LOOP;
    PERFORM app.payment_record(gen_random_uuid(), jsonb_build_object('branchId', ab, 'patientId', p[1], 'methodId', m, 'amount', '40', 'allocations', jsonb_build_array(jsonb_build_object('invoiceId', inv, 'amount', '40'))));
    PERFORM app.expense_record(gen_random_uuid(), jsonb_build_object('branchId', west, 'day', d, 'category', 'rent', 'amount', '30', 'methodId', m, 'note', NULL));
    r := app.report_branches(d - 10, d);
    SELECT y INTO x FROM jsonb_array_elements(r -> 'rows') y WHERE y ->> 'name' = 'Main';
    PERFORM sys.t_is(concat_ws(' ', x ->> 'appointments', x ->> 'came', x ->> 'noShow', x ->> 'registered', x ->> 'revenue', x ->> 'collected', x ->> 'expenses'), '3 2 1 4 150.00 40.00 0.00', 'Main');
    SELECT y INTO x FROM jsonb_array_elements(r -> 'rows') y WHERE y ->> 'name' = 'West';
    PERFORM sys.t_is(concat_ws(' ', x ->> 'appointments', x ->> 'came', x ->> 'noShow', x ->> 'registered', x ->> 'revenue', x ->> 'collected', x ->> 'expenses'), '1 1 0 0 0.00 0.00 30.00', 'West');
    r := app.report_trends(NULL, d, d) #> '{months,0}';
    PERFORM sys.t_is(concat_ws(' ', r ->> 'month', r ->> 'revenue', r ->> 'collected', r ->> 'expenses', r ->> 'registered'), to_char(d, 'YYYY-MM') || ' 150.00 40.00 30.00 4', 'this month');
    -- Visits: patient 1 was here before the period, 2 is new.
    PERFORM sys.t_as(a, doc);
    v := app.encounter_start(jsonb_build_object('patientId', p[1], 'branchId', ab)); v := app.encounter_start(jsonb_build_object('patientId', p[2], 'branchId', ab));
    PERFORM sys.t_as(a, ao);
    PERFORM sys.t_direct(format('INSERT INTO sched.queue_tickets (tenant_id, branch_id, patient_id, practitioner_id, day, number, status, created_by) SELECT %L, %L, %L, %L, %L, 1, ''done'', %L', a, ab, p[1], dp, d - 40, ao));
    r := app.report_patients(NULL, d, d);
    PERFORM sys.t_is(concat_ws(' ', r ->> 'registered', r ->> 'seen', r ->> 'visits', r ->> 'returning', r ->> 'firstTime', r #>> '{bySex,0,count}'), '4 2 2 1 1 2', 'patients');
    FOREACH f IN ARRAY '{appointments,patients,branches,trends}'::text[] LOOP PERFORM app.report_export(f, NULL, d - 10, d); END LOOP;
    PERFORM sys.t_fails(format('SELECT app.report_trends(NULL, %L, %L)', d - 2000, d), 'invalid_input');

    -- ---- Another clinic's branch, and a forged clinic ---------------------------------------------------------
    PERFORM sys.t_fails(format('SELECT app.report_appointments(%L, %L, %L)', bb, d, d), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.report_patients(%L, %L, %L)', bb, d, d), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.report_trends(%L, %L, %L)', bb, d, d), 'not_found');
    PERFORM sys.t_as(b, ao);
    FOREACH f IN ARRAY ARRAY[format('app.report_branches(%L, %L)', d, d), format('app.log_list(''changes'', %L, NULL, 5)', log), 'app.log_people()', format('app.log_export(''records'', %L)', log), 'app.support_list()',
                             'app.export_request(NULL)', 'app.export_list()', 'app.announcement_list()', 'app.pack_news()', 'app.pack_adopt(''{Consultation}'')'] LOOP
        PERFORM sys.t_refused('SELECT ' || f);
    END LOOP;

    -- ---- The logs --------------------------------------------------------------------------------------------------
    PERFORM sys.t_as(b, bo); PERFORM app.patient_get(bp);
    PERFORM sys.t_as(a, ao); PERFORM app.patient_get(p[1]);
    r := app.log_list('changes', log, NULL, 100);
    PERFORM sys.t_ok(r::text LIKE '%Patient 1%' AND r::text NOT LIKE '%Beta%' AND r::text LIKE '%Olive Owner%' AND r::text LIKE '%RiveCoreHealth%', 'the log names people, only of this clinic');
    r := app.log_list('records', log, NULL, 100);
    PERFORM sys.t_ok(r::text LIKE '%Patient 1%' AND r::text NOT LIKE '%Beta%', 'who opened which record');
    PERFORM sys.t_is(jsonb_array_length(app.log_list('records', log || jsonb_build_object('patientId', bp), NULL, 100) -> 'items')::text, '0', 'nothing about another clinic''s patient');
    r := app.log_list('changes', log || '{"group":"invoice"}', NULL, 1);
    PERFORM sys.t_ok(r ->> 'nextCursor' IS NOT NULL AND jsonb_array_length(r -> 'items') = 1 AND r #>> '{items,0,action}' = 'invoice.issued', 'pages and groups');
    PERFORM sys.t_ok(app.log_list('changes', log || '{"group":"invoice"}', (r ->> 'nextCursor')::uuid, 1) #>> '{items,0,id}' < r ->> 'nextCursor', 'the next page is older');
    PERFORM sys.t_ok(app.log_people()::text LIKE '%Dana%', 'people of the clinic');
    PERFORM app.log_export('changes', log);
    PERFORM sys.t_is(app.log_list('changes', log, NULL, 1) #>> '{items,0,action}', 'log.exported', 'the export is in the log');
    PERFORM sys.t_as(a, recep);
    PERFORM sys.t_fails(format('SELECT app.log_list(''changes'', %L, NULL, 5)', log), 'permission_denied');

    -- ---- Support access (docs 6.6): asked, given by the owner, looks, cannot change, all of it in the log ------------
    PERFORM sys.t_admin('b');
    PERFORM sys.t_fails(format('SELECT plat.support_ask(%L, ''short'', ''setup'', 30)', a), 'invalid_input');
    g := plat.support_ask(a, 'The owner cannot find the prices', 'setup', 30);
    bg := plat.support_ask(b, 'A question about the calendar', 'records', 60);
    PERFORM sys.t_fails(format('SELECT plat.support_ask(%L, ''The owner cannot find it'', ''setup'', 30)', a), 'duplicate');
    PERFORM sys.t_fails(format('SELECT plat.support_open(%L, sha256(''s''))', g), 'status_changed');
    PERFORM sys.t_fails(format('SELECT plat.support_answer(%L, true)', g), 'own_access');
    PERFORM sys.t_admin('a');
    PERFORM sys.t_fails(format('SELECT plat.support_answer(%L, true)', g), 'owner_decides');
    PERFORM sys.t_ok(sys.t_one(format('SELECT count(*) FROM core.owner_mails WHERE tenant_id = %L AND kind = ''support_request''', a)) = '1', 'the owner gets an email');
    PERFORM sys.t_as(a, recep); PERFORM sys.t_fails(format('SELECT app.support_answer(%L, ''give'')', g), 'permission_denied');
    PERFORM sys.t_as(a, ao);
    PERFORM sys.t_fails(format('SELECT app.support_answer(%L, ''give'')', bg), 'not_found');
    PERFORM sys.t_is(jsonb_array_length(app.support_list())::text, '1', 'only requests to this clinic');
    PERFORM app.support_answer(g, 'give');
    PERFORM sys.t_fails(format('SELECT app.support_answer(%L, ''refuse'')', g), 'status_changed');
    PERFORM sys.t_ok(app.staff_list()::text NOT LIKE '%Hugo%', 'a guest is not staff');
    PERFORM sys.t_admin('b');
    PERFORM plat.support_open(g, sha256('code1'));
    PERFORM sys.t_as(NULL, NULL);
    r := sys.support_enter(sha256('code1'), sha256('refresh1'), 'test');
    PERFORM sys.t_fails('SELECT sys.support_enter(sha256(''code1''), sha256(''refresh2''), ''test'')', 'link_expired');
    guest := r ->> 'subjectId';
    PERFORM sys.t_ok(r ->> 'tenantId' = a::text AND (r ->> 'expiresAt')::timestamptz <= now() + interval '30 minutes' AND sys.auth_session_active('staff', (r ->> 'sessionId')::uuid), 'a session that ends with the access');
    PERFORM sys.t_as(a, guest);
    PERFORM sys.t_ok(app.settings_get() ->> 'name' = 'Alpha' AND app.tenant_get() ->> 'supportUntil' IS NOT NULL, 'the guest sees the settings');
    PERFORM sys.t_fails(format('SELECT app.patient_get(%L)', p[1]), 'permission_denied');
    FOREACH f IN ARRAY ARRAY['app.branch_save(NULL, NULL, ''{"name":"X","timezone":"UTC"}'')', format('app.settings_update(1, ''billing'', ''{}'')'), format('app.report_export(''branches'', NULL, %L, %L)', d, d)] LOOP PERFORM sys.t_fails('SELECT ' || f, 'support_read_only'); END LOOP;
    PERFORM sys.t_fails('SELECT app.export_request(NULL)', 'permission_denied');
    PERFORM sys.t_fails(format('SELECT app.support_answer(%L, ''end'')', g), 'permission_denied');
    PERFORM sys.t_as(b, guest); PERFORM sys.t_refused('SELECT app.settings_get()');
    -- The exit rule: the clinic sees all of it.
    PERFORM sys.t_as(a, ao);
    r := app.log_list('changes', log || '{"group":"support"}', NULL, 10);
    PERFORM sys.t_is((SELECT string_agg(y ->> 'action', ' ' ORDER BY n DESC) FROM jsonb_array_elements(r -> 'items') WITH ORDINALITY z (y, n)), 'support.asked support.given support.opened', 'support in the log of the clinic');
    PERFORM sys.t_ok(r #>> '{items,0,changes,admin}' = 'Hugo Help', 'with a name');
    PERFORM app.support_answer(g, 'end');
    PERFORM sys.t_as(a, guest); PERFORM sys.t_refused('SELECT app.settings_get()');
    PERFORM sys.t_ok(sys.t_one(format('SELECT count(*) FROM auth.sessions s JOIN auth.accounts c ON c.id = s.account_id WHERE c.user_id = %L AND s.ended_at IS NULL', guest)) = '0', 'signed out');
    PERFORM sys.t_admin('b'); PERFORM sys.t_fails(format('SELECT plat.support_open(%L, sha256(''s2''))', g), 'status_changed');
    -- With records: opening one is in the access log. Ends by itself.
    g2 := plat.support_ask(a, 'A record that does not open', 'records', 15);
    PERFORM sys.t_as(a, ao); PERFORM app.support_answer(g2, 'give');
    PERFORM sys.t_as(a, guest); PERFORM app.patient_get(p[2]);
    PERFORM sys.t_ok(app.log_list('records', log, NULL, 1) #>> '{items,0,guest}' = 'true', 'marked as a guest');
    PERFORM sys.t_direct(format('UPDATE core.users SET support_until = now() - interval ''1 second'' WHERE id = %L', guest));
    PERFORM sys.t_refused(format('SELECT app.patient_get(%L)', p[2]));
    -- A colleague decides, where the clinic chose that.
    PERFORM sys.t_as(b, bo); r := app.settings_get(); PERFORM app.settings_update((r ->> 'version')::int, 'security', (r -> 'security') || '{"supportBy":"platform"}');
    PERFORM sys.t_admin('a'); PERFORM plat.support_answer(bg, true);
    PERFORM sys.t_ok(plat.support_list(b) #>> '{0,status}' = 'given' AND plat.support_list(a)::text LIKE '%prices%', 'the list of the console');
    PERFORM sys.t_admin('b'); PERFORM plat.support_end(bg); PERFORM sys.t_ok(plat.support_list(b) #>> '{0,status}' = 'ended', 'ended by the guest');
    -- Who loses access to the console loses what is open in a clinic as well.
    PERFORM sys.t_direct(format('UPDATE core.support_grants SET status = ''ended'' WHERE id = %L', g2));
    PERFORM sys.t_admin('b'); g2 := plat.support_ask(a, 'Another look at the settings', 'setup', 30);
    PERFORM sys.t_as(a, ao); PERFORM app.support_answer(g2, 'give');
    PERFORM sys.t_as(a, guest); PERFORM app.settings_get();
    PERFORM sys.t_admin('a'); r := (SELECT z.y FROM jsonb_array_elements(plat.admin_list()) z (y) WHERE z.y ->> 'fullName' = 'Hugo Help');
    PERFORM plat.admin_update((r ->> 'id')::uuid, (r ->> 'version')::int, 'support', false);
    PERFORM sys.t_as(a, guest); PERFORM sys.t_refused('SELECT app.settings_get()');
    PERFORM sys.t_direct('UPDATE core.platform_admins SET status = ''active'' WHERE email = ''help@t012.test''');

    -- ---- Copies of the data --------------------------------------------------------------------------------------------
    PERFORM sys.t_as(a, recep); PERFORM sys.t_fails('SELECT app.export_request(NULL)', 'permission_denied');
    PERFORM sys.t_as(b, bo); be := app.export_request(bp); r := sys.t_export();
    PERFORM sys.t_as(a, ao);
    PERFORM sys.t_fails(format('SELECT app.export_request(%L)', bp), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.export_open(%L)', be), 'not_found');
    e := app.export_request(p[1]);
    PERFORM sys.t_fails(format('SELECT app.export_request(%L)', p[1]), 'already_running');
    r := sys.t_export();
    PERFORM sys.t_ok(r ->> 'id' = e::text AND jsonb_array_length(r #> '{all,patient.patients}') = 1 AND jsonb_array_length(r #> '{all,bill.invoices}') = 2 AND jsonb_array_length(r #> '{all,bill.invoice_items}') = 2
                     AND jsonb_array_length(r #> '{all,emr.encounters}') = 1 AND jsonb_array_length(r #> '{all,bill.payments}') = 1, 'one patient''s record, with what belongs to it');
    PERFORM sys.t_ok(r::text NOT LIKE '%Patient 2%' AND NOT r -> 'all' ? 'core.users' AND NOT r -> 'all' ? 'core.audit_log', 'and nobody else''s');
    PERFORM sys.t_is(app.export_open(e) ->> 'size', '1000', 'the owner downloads it');
    k := app.export_request(NULL); r := sys.t_export();
    PERFORM sys.t_ok(jsonb_array_length(r #> '{all,patient.patients}') = 4 AND r::text NOT LIKE '%Beta%' AND r -> 'all' ? 'core.users' AND NOT r -> 'all' ? 'core.owner_mails' AND r::text NOT LIKE '%idempotency_key%', 'the whole clinic, only this one');
    PERFORM sys.t_is(jsonb_array_length(app.export_list())::text, '2', 'both are in the list');
    PERFORM sys.t_direct(format('UPDATE core.exports SET expires_at = now() WHERE id = %L', k));
    PERFORM sys.t_fails(format('SELECT app.export_open(%L)', k), 'not_found');
    PERFORM sys.t_ok(sys.exports_expire(10)::text LIKE '%' || k || '%', 'its file goes');

    -- ---- News, and what joined the pack ------------------------------------------------------------------------------------
    PERFORM sys.t_admin('b');
    PERFORM plat.announcement_save(NULL, NULL, jsonb_build_object('title', 'Maintenance', 'body', 'On Sunday at 02:00.', 'important', true, 'ownersOnly', true, 'startsAt', now() - interval '1 hour', 'endsAt', now() + interval '1 day'));
    PERFORM sys.t_fails(format('SELECT plat.announcement_save(NULL, NULL, %L)', jsonb_build_object('title', 'Wrong', 'body', 'Ends first', 'important', false, 'ownersOnly', false, 'startsAt', now(), 'endsAt', now() - interval '1 day')), 'invalid_input');
    PERFORM sys.t_ok(plat.announcement_list()::text LIKE '%Maintenance%', 'the list of the console');
    PERFORM sys.t_as(a, ao); PERFORM sys.t_ok(app.announcement_list()::text LIKE '%Maintenance%', 'the owner sees it');
    PERFORM sys.t_as(a, recep); PERFORM sys.t_ok(app.announcement_list()::text NOT LIKE '%Maintenance%', 'reception does not');
    PERFORM sys.t_admin('a');
    SELECT y INTO x FROM jsonb_array_elements(plat.category_list()) y WHERE y ->> 'code' = 'general_practice';
    PERFORM plat.category_save('general_practice', (x ->> 'version')::int, (x - 'services') || jsonb_build_object('services', (x -> 'services') || '[{"group":"Procedures","name":"Travel advice","durationMin":20}]'));
    PERFORM sys.t_fails(format('SELECT plat.category_save(''general_practice'', %s, %L)', x ->> 'version', x), 'version_conflict');
    PERFORM sys.t_as(a, ao);
    PERFORM sys.t_ok(jsonb_array_length(app.pack_news()) = 1 AND app.pack_news() #>> '{0,name}' = 'Travel advice', 'the new service is offered');
    PERFORM sys.t_is(app.pack_adopt('{Travel advice,Consultation,Nonsense}')::text, '1', 'only what is new');
    PERFORM sys.t_is(app.pack_news()::text, '[]', 'and then no longer');
    PERFORM sys.t_admin('a');
    PERFORM plat.medicine_save('paracetamol-500-mg-tablet', (plat.medicine_list('paracetamol 500 tablet', NULL, 5) #>> '{items,0,version}')::int, '{"genericName":"Paracetamol","strength":"500 mg","form":"tablet","allergyGroups":[],"prescriptionOnly":false,"isActive":false}');
    PERFORM sys.t_fails('SELECT plat.medicine_save(''x-1'', NULL, ''{"genericName":"X","strength":null,"form":"tablet","allergyGroups":["nonsense"],"prescriptionOnly":false,"isActive":true}'')', 'invalid_input');
    PERFORM sys.t_as(a, doc); PERFORM sys.t_ok(app.medicine_search('paracetamol 500')::text NOT LIKE '%paracetamol-500-mg-tablet%', 'no longer offered');

    -- ---- Subscriptions (docs 10.3) ------------------------------------------------------------------------------------------------
    PERFORM sys.t_direct(format('UPDATE core.tenants SET trial_ends_at = now() + interval ''6 days 1 hour'' WHERE id = %L', a));
    PERFORM sys.t_as(NULL, NULL); PERFORM sys.subscriptions_advance(); PERFORM sys.subscriptions_advance();
    PERFORM sys.t_is(sys.t_one(format('SELECT count(*) FROM core.owner_mails WHERE tenant_id = %L AND kind = ''next_step''', a)), '1', 'one warning');
    PERFORM sys.t_direct(format('UPDATE core.tenants SET trial_ends_at = now() - interval ''1 hour'' WHERE id = %L', a));
    PERFORM sys.subscriptions_advance();
    PERFORM sys.t_is(sys.t_one(format('SELECT status FROM core.tenants WHERE id = %L', a)), 'read_only', 'an unpaid trial becomes read-only');
    PERFORM sys.t_as(a, ao); PERFORM sys.t_fails('SELECT app.branch_save(NULL, NULL, ''{"name":"X","timezone":"UTC"}'')', 'tenant_read_only');
    PERFORM sys.t_admin('a');
    PERFORM sys.t_fails(format('SELECT plat.tenant_status_set(%L, ''trial'', ''Please'')', a), 'period_over');
    k := gen_random_uuid(); x := jsonb_build_object('amount', '99', 'currency', 'USD', 'paidOn', d, 'paidUntil', d + 30, 'reference', 'T1');
    PERFORM plat.payment_record(k, a, x); PERFORM plat.payment_record(k, a, x);
    PERFORM sys.t_ok(jsonb_array_length(plat.payment_list(a)) = 1 AND plat.tenant_get(a) ->> 'status' = 'active' AND plat.tenant_get(a) #>> '{nextStep,status}' = 'past_due', 'a payment, once, brings it back');
    PERFORM sys.t_direct(format('UPDATE core.tenants SET paid_until = %L WHERE id = %L', d - 1, a));
    PERFORM sys.subscriptions_advance(); PERFORM sys.t_is(plat.tenant_get(a) ->> 'status', 'past_due', 'not renewed');
    PERFORM sys.t_direct(format('UPDATE core.tenants SET status_changed_at = now() - interval ''15 days'' WHERE id = %L', a));
    PERFORM sys.subscriptions_advance(); PERFORM sys.t_is(plat.tenant_get(a) ->> 'status', 'read_only', 'then read-only');
    PERFORM sys.t_direct(format('UPDATE core.tenants SET status_changed_at = now() - interval ''31 days'' WHERE id = %L', a));
    PERFORM sys.subscriptions_advance(); PERFORM sys.t_is(plat.tenant_get(a) ->> 'status', 'suspended', 'then suspended');
    PERFORM sys.t_as(a, ao); PERFORM app.export_request(NULL); PERFORM sys.t_ok(app.export_list() #>> '{0,status}' = 'queued', 'the owner can still take the data out');
    PERFORM sys.t_as(NULL, NULL); PERFORM sys.t_export();
    PERFORM sys.t_admin('a');
    PERFORM plat.payment_record(gen_random_uuid(), a, x); PERFORM sys.t_is(plat.tenant_get(a) ->> 'status', 'active', 'paid again');
    PERFORM plat.tenant_status_set(a, 'suspended', 'Misuse'); PERFORM plat.payment_record(gen_random_uuid(), a, x);
    PERFORM sys.t_is(plat.tenant_get(a) ->> 'status', 'suspended', 'a payment does not lift what a person decided');
    PERFORM sys.t_ok(plat.usage_list()::text LIKE '%Alpha%' AND plat.usage_list()::text NOT LIKE '%Patient%' AND plat.operations_get() ? 'migrations', 'usage and operations');
    r := sys.owner_mail_claim(); PERFORM sys.t_ok(r ? 'to', 'an email to write'); PERFORM sys.owner_mail_done((r ->> 'id')::uuid, true);
    PERFORM sys.job_ran('t012', 'XX000'); PERFORM sys.job_ran('t012', 'XX000'); PERFORM sys.t_is((SELECT y ->> 'failures' FROM jsonb_array_elements(plat.operations_get() -> 'jobs') y WHERE y ->> 'name' = 't012'), '2', 'failures in a row');

    -- ---- Deletion: closed, a backup that is really there, nothing changed since; then a restore (exit rule) ----------------------------------
    PERFORM plat.backup_start(a, 'excel'); x := sys.t_export(); PERFORM sys.t_ok(x ->> 'kind' = 'excel' AND plat.backup_list(a) #>> '{0,status}' = 'ready' AND plat.backup_open(a, (x ->> 'id')::uuid) ->> 'name' LIKE 't012-alpha-%.xlsx', 'a file for people, of an open clinic');
    PERFORM sys.t_fails(format('SELECT plat.backup_open(%L, %L)', b, x ->> 'id'), 'not_found');
    f := format('SELECT plat.tenant_delete(%L, ''t012-alpha'', ''They left'')', a);
    PERFORM sys.t_admin('b'); PERFORM sys.t_fails(f, 'permission_denied'); PERFORM sys.t_fails(format('SELECT plat.backup_start(%L, ''backup'')', a), 'permission_denied'); PERFORM sys.t_fails(format('SELECT plat.restore_begin(%L)', a), 'permission_denied');
    PERFORM sys.t_admin('a');
    PERFORM sys.t_fails(format('SELECT plat.tenant_delete(%L, ''t012-beta'', ''They left'')', a), 'slug_mismatch');
    PERFORM sys.t_fails(format('SELECT plat.restore_begin(%L)', a), 'not_closed');
    EXECUTE f; PERFORM sys.t_fails(f, 'already_running');
    PERFORM sys.t_is(plat.tenant_get(a) ->> 'status', 'closed', 'closed at once, deleted later');
    PERFORM plat.tenant_delete_cancel(a); x := sys.t_export();
    PERFORM sys.t_ok(NOT sys.tenant_delete_finish((x ->> 'id')::uuid, sha256('the file')) AND sys.tenant_delete_claim() IS NULL, 'called off');
    EXECUTE f; x := sys.t_export(); PERFORM sys.t_is(sys.tenant_delete_claim() ->> 'id', x ->> 'id', 'waiting for the check of the file');
    PERFORM sys.t_ok(NOT sys.tenant_delete_finish((x ->> 'id')::uuid, sha256('another file')), 'a damaged file'); PERFORM sys.t_ok(plat.backup_list(a) #>> '{0,error}' = 'backup_damaged', 'stops it');
    EXECUTE f; x := sys.t_export();
    PERFORM sys.t_direct(format('INSERT INTO core.audit_log (tenant_id, actor_type, action, entity_type) VALUES (%L, ''system'', ''t012.late'', ''tenant'')', a));
    PERFORM sys.t_ok(NOT sys.tenant_delete_finish((x ->> 'id')::uuid, sha256('the file')), 'a change'); PERFORM sys.t_ok(plat.backup_list(a) #>> '{0,error}' = 'changed_meanwhile', 'too');
    -- Back to that backup, over the closed clinic: the late row is gone, the passwords and the backups stay.
    kept := sys.t_one(format('SELECT string_agg(id::text, '','' ORDER BY id) FROM auth.accounts WHERE user_id IN (%L, %L)', ao, doc));
    PERFORM plat.restore_begin(a);
    FOR tab IN SELECT key FROM jsonb_each(x -> 'all') LOOP PERFORM plat.restore_rows(tab, x -> 'all' -> tab); END LOOP;
    PERFORM sys.t_ok(plat.restore_finish(a) = x -> 'rows', 'every row is back');
    PERFORM sys.t_ok(sys.t_one(format('SELECT string_agg(id::text, '','' ORDER BY id) FROM auth.accounts WHERE user_id IN (%L, %L)', ao, doc)) = kept AND jsonb_array_length(plat.backup_list(a)) >= 4 AND sys.t_one(format('SELECT count(*) FROM core.audit_log WHERE tenant_id = %L AND action = ''t012.late''', a)) = '0', 'as it was');
    EXECUTE f; x := sys.t_export(); PERFORM sys.t_ok(sys.tenant_delete_finish((x ->> 'id')::uuid, sha256('the file')), 'deleted');
    PERFORM sys.t_fails(format('SELECT plat.tenant_get(%L)', a), 'not_found');
    PERFORM sys.t_is(sys.t_one(format('SELECT count(*) FROM patient.patients WHERE tenant_id = %L', b)), '1', 'the other clinic is untouched');
    PERFORM sys.t_is(sys.t_one(format('SELECT count(*) FROM auth.accounts WHERE user_id IN (%L, %L, %L)', ao, doc, guest)), '0', 'nobody of it can sign in');
    PERFORM sys.t_ok(plat.operations_get() #>> '{deletions,0,slug}' = 't012-alpha' AND plat.operations_get() #>> '{deletions,0,admin}' = 'Rita Root', 'who deleted what');
    LOOP r := sys.deleted_files_take(); EXIT WHEN r IS NULL OR r ->> 'tenantId' = a::text; END LOOP; -- others may wait from before
    PERFORM sys.t_ok(r ->> 'tenantId' = a::text AND r ->> 'keep' IS NOT NULL, 'files go, the backup stays');
    PERFORM sys.t_fails(format('SELECT plat.demo_delete(%L)', b), 'not_found');

    -- ---- A demo clinic: full, separate, gone after its time ---------------------------------------------------------------------------------
    PERFORM sys.t_admin('a');
    v := plat.tenant_create(base || '{"name":"Demo","slug":"t012-demo","ownerEmail":"demo@t012.test","demo":true}', sha256('c')) ->> 'id';
    PERFORM sys.t_ok(sys.t_one(format('SELECT count(*) > 50 FROM bill.invoices WHERE tenant_id = %L AND day < current_date - 1', v)) = 'true' AND plat.usage_list()::text NOT LIKE '%"Demo"%', 'with a past, and not counted');
    PERFORM sys.t_ok(sys.t_one(format('SELECT status FROM core.users WHERE tenant_id = %L AND email = ''demo@t012.test''', v)) = 'invited', 'the owner still has to accept');
    PERFORM sys.t_ok(NOT sys.demo_clinic_expire(), 'not yet');
    PERFORM sys.t_direct(format('UPDATE core.tenants SET demo_ends_at = now() WHERE id = %L', v));
    PERFORM sys.t_ok(sys.demo_clinic_expire() AND sys.t_one(format('SELECT count(*) FROM core.tenants WHERE id = %L', v)) = '0', 'removed when its time is over');
    RAISE NOTICE 'ALL CHECKS PASSED';
END $$;
ROLLBACK;
