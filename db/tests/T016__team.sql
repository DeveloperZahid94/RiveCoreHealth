-- =============================================================================
-- Attendance, leave and salaries (docs 1.7, AT, LV, PY): isolation (T-6) first, then a month that is worked out by hand. Rolls back.
-- =============================================================================
BEGIN;
INSERT INTO core.platform_admins (id, email, full_name, role, status) VALUES ('00000000-0000-7000-8000-00000000016a', 'root@t016.test', 'Rita Root', 'super_admin', 'active');
CREATE FUNCTION sys.t_fails(p_sql text, VARIADIC p_hints text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE h text;
BEGIN
    BEGIN EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS h = PG_EXCEPTION_HINT;
        IF h IS NULL OR h <> ALL (p_hints) THEN RAISE EXCEPTION 'FAIL: % gave % (%), expected %', p_sql, h, SQLERRM, p_hints; END IF;
        RETURN;
    END;
    RAISE EXCEPTION 'FAIL: % was accepted, expected %', p_sql, p_hints;
END $$;
CREATE FUNCTION sys.t_ok(p boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF p IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', p_what; END IF; END $$;
CREATE FUNCTION sys.t_is(p_got text, p_want text, p_what text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL: %: got %, expected %', p_what, p_got, p_want; END IF; END $$;
CREATE FUNCTION sys.t_as(p_tenant uuid, p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('app.tenant_id', coalesce(p_tenant::text, ''), true), set_config('app.user_id', coalesce(p_user::text, ''), true), set_config('app.platform_admin_id', '', true) $$;
CREATE FUNCTION sys.t_owner(p_tenant uuid) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$ UPDATE core.users SET status = 'active' WHERE tenant_id = p_tenant AND email LIKE 'owner%' RETURNING id $$;
CREATE FUNCTION sys.t_features(p_tenant uuid) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ INSERT INTO core.tenant_features (tenant_id, feature_code, enabled) VALUES (p_tenant, 'attendance', true), (p_tenant, 'payroll', true) $$;
CREATE FUNCTION sys.t_direct(p_sql text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE r text; BEGIN EXECUTE p_sql INTO r; RETURN r; END $$;
CREATE FUNCTION sys.t_staff(p_name text, p_role text, p_branch uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
    v := app.staff_save(NULL, NULL, jsonb_build_object('fullName', p_name, 'email', p_name || '@' || p_branch || '.test', 'roles', jsonb_build_array(p_role), 'branchIds', jsonb_build_array(p_branch)), sha256((p_name || p_branch)::bytea)) ->> 'id';
    PERFORM sys.t_direct('UPDATE core.users SET status = ''active'' WHERE id = ''' || v || ''' RETURNING id');
    RETURN v;
END $$;
CREATE FUNCTION sys.t_file() RETURNS uuid LANGUAGE plpgsql AS $$ DECLARE f uuid := uuidv7(); BEGIN PERFORM app.media_allowed(); PERFORM app.media_register(f, 'image/jpeg', 100, sha256(f::text::bytea)); RETURN f; END $$;
GRANT EXECUTE ON FUNCTION sys.t_direct(text), sys.t_owner(uuid), sys.t_features(uuid) TO rivecore_app;

SET LOCAL ROLE rivecore_app;
DO $$
DECLARE
    base jsonb := '{"planCode":"multi_branch","currency":"USD","theme":"teal","trialDays":14,"branchName":"Main","timezone":"UTC","ownerName":"Olive Owner","categories":["dental"]}';
    a uuid; b uuid; ao uuid; bo uuid; ab uuid; bb uuid; nina uuid; mona uuid; acc uuid; bn uuid; w jsonb; r jsonb; w2 jsonb; m0 date; m1 date; today date := (now() AT TIME ZONE 'UTC')::date; f text; s text; i int; n int; d date; dd date[];
    paid uuid; unpaid uuid; bt uuid; bl uuid; bs uuid; brun uuid; bslip uuid; bx uuid; l uuid; sh uuid; run uuid; slip uuid; m uuid; doc uuid; v numeric;
BEGIN
    d := make_date(extract(year FROM today)::int + 1, 3, 2);
    m0 := (date_trunc('month', today::timestamp) - interval '1 month')::date; m1 := (m0 + interval '1 month')::date;
    PERFORM set_config('app.platform_admin_id', '00000000-0000-7000-8000-00000000016a', true);
    a := plat.tenant_create(base || '{"name":"Alpha","slug":"t016-alpha","ownerEmail":"owner@t016a.test"}', sha256('16a')) ->> 'id';
    b := plat.tenant_create(base || '{"name":"Beta","slug":"t016-beta","ownerEmail":"owner@t016b.test"}', sha256('16b')) ->> 'id';
    ao := sys.t_owner(a); bo := sys.t_owner(b);
    PERFORM sys.t_as(a, ao);
    PERFORM sys.t_fails('SELECT app.team_list()', 'feature_disabled', 'feature_not_enabled');
    PERFORM sys.t_is(app.attendance_now_get() ->> 'on', 'false', 'off until the Super Admin gives it');
    PERFORM sys.t_features(a), sys.t_features(b);

    -- ---- One of everything in B --------------------------------------------------------------------------------------------------------------------
    PERFORM sys.t_as(b, bo);
    bb := app.branch_list() -> 0 ->> 'id'; bn := sys.t_staff('bea', 'nurse', bb);
    w := jsonb_build_object('attendance', true, 'again', true, 'startedOn', m0 - 40, 'endedOn', NULL, 'weeklyOff', NULL, 'from', NULL, 'to', NULL);
    PERFORM app.team_person_save(bn, NULL, w || jsonb_build_object('branchId', bb));
    bt := app.team_list() #>> '{types,0,id}';
    bs := app.shift_save(NULL, NULL, jsonb_build_object('userId', bn, 'day', m0, 'in', '09:00', 'out', '17:00', 'reason', 'x'));
    PERFORM app.pay_save(bn, NULL, '{"kind":"monthly","rate":"900","overtimeRate":null,"extraDays":false,"additions":[],"deductions":[]}');
    bx := app.pay_extra_add(gen_random_uuid(), jsonb_build_object('userId', bn, 'month', m0, 'kind', 'bonus', 'amount', '5'));
    PERFORM sys.t_as(b, bn);
    bl := app.leave_ask(jsonb_build_object('typeId', bt, 'firstDay', d, 'lastDay', d + 2, 'note', 'Private Beta'));
    PERFORM sys.t_as(b, bo);
    brun := app.payroll_approve(bb, m0); bslip := app.payroll_get(bb, m0) #>> '{people,0,slipId}';

    -- ---- A's owner with B's ids, then a forged context ------------------------------------------------------------------------------------------------
    PERFORM sys.t_as(a, ao);
    ab := app.branch_list() -> 0 ->> 'id'; w := w || jsonb_build_object('branchId', ab);
    m := app.payroll_get(ab, m0) #>> '{methods,0,id}';
    FOREACH f IN ARRAY ARRAY[
        format('app.report_attendance(%L, %L, %L)', bb, m0, m1), format('app.report_attendance(NULL, %L, %L, %L)', m0, m1, bn),
        format('app.attendance_day_get(%L, %L)', bb, m0), format('app.attendance_month_get(%L, %L)', bb, m0), format('app.attendance_person_get(%L, %L)', bn, m0), format('app.attendance_photo_get(%L, ''in'')', bs), format('app.shift_save(%L, 1, ''{"in":"09:00","out":"10:00","reason":"x"}'')', bs), format('app.shift_cancel(%L, 1, ''x'')', bs), format('app.attendance_day_reject(%L, %L, ''x'')', bn, m0),
        format('app.shift_save(NULL, NULL, %L)', jsonb_build_object('userId', bn, 'day', m0, 'in', '09:00', 'out', '10:00', 'reason', 'x')), format('app.team_person_save(%L, 1, %L)', bn, w), format('app.team_person_save(%L, NULL, %L)', ao, w || jsonb_build_object('branchId', bb)), format('app.team_place_set(%L, NULL)', bb),
        format('app.holiday_set(%L, ''X'', ARRAY[%L]::uuid[])', today, bb), format('app.leave_list(%L, 2026)', bb), format('app.leave_add(%L, ''{}'')', bn), format('app.leave_decide(%L, 1, ''approve'', NULL)', bl), format('app.leave_type_save(%L, 1, ''{"name":"X","paid":true}'')', bt), format('app.leave_allowance_set(%L, %L, 2026, 1)', bn, bt), format('app.leave_allowance_set(%L, %L, 2026, 1)', ao, bt),
        format('app.payroll_get(%L, %L)', bb, m0), format('app.pay_save(%L, 1, ''{}'')', bn), format('app.pay_extra_add(gen_random_uuid(), %L)', jsonb_build_object('userId', bn, 'month', m0, 'kind', 'bonus', 'amount', '5')), format('app.pay_extra_cancel(%L)', bx), format('app.payroll_approve(%L, %L)', bb, m0),
        format('app.payroll_reopen(%L, 1, ''x'')', brun), format('app.payroll_pay(%L, 1, %L, %L)', brun, today, m), format('app.payslip_get(%L)', bslip)] LOOP
        PERFORM sys.t_fails('SELECT ' || f, 'not_found');
    END LOOP;
    PERFORM app.team_person_save(ao, NULL, w);
    PERFORM sys.t_fails(format('SELECT app.leave_withdraw(%L)', bl), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.leave_ask(%L)', jsonb_build_object('typeId', bt, 'firstDay', d, 'lastDay', d + 2)), 'not_found');
    PERFORM sys.t_ok(concat(app.team_list(), app.holiday_list(2026), app.my_payslips_get(), app.my_attendance_get(today)) NOT LIKE '%' || bn || '%', 'people stay in their clinic');
    FOREACH s IN ARRAY ARRAY[b::text, ''] LOOP
        PERFORM set_config('app.tenant_id', s, true);
        FOREACH f IN ARRAY ARRAY[format('app.report_attendance(NULL, %L, %L)', m0, m1), 'app.attendance_now_get()', 'app.attendance_check(''in'', ''{}'')', format('app.my_attendance_get(%L)', today), 'app.leave_ask(''{}'')', format('app.leave_withdraw(%L)', bl), format('app.attendance_photo_get(%L, ''in'')', bs), format('app.attendance_day_get(%L, %L)', bb, m0), format('app.attendance_month_get(%L, %L)', bb, m0),
            format('app.attendance_person_get(%L, %L)', bn, m0), format('app.shift_save(%L, 1, ''{}'')', bs), format('app.shift_cancel(%L, 1, ''x'')', bs), format('app.attendance_day_reject(%L, %L, ''x'')', bn, m0), 'app.team_list()', format('app.team_person_save(%L, 1, %L)', bn, w), format('app.team_place_set(%L, NULL)', bb), 'app.holiday_list(2026)', format('app.holiday_set(%L, ''X'', ''{}'')', today),
            format('app.leave_list(%L, 2026)', bb), format('app.leave_add(%L, ''{}'')', bn), format('app.leave_decide(%L, 1, ''approve'', NULL)', bl), 'app.leave_type_save(NULL, NULL, ''{}'')', format('app.leave_allowance_set(%L, %L, 2026, 1)', bn, bt), format('app.payroll_get(%L, %L)', bb, m0), format('app.pay_save(%L, 1, ''{}'')', bn),
            'app.pay_extra_add(gen_random_uuid(), ''{}'')', format('app.pay_extra_cancel(%L)', bx), format('app.payroll_approve(%L, %L)', bb, m0), format('app.payroll_reopen(%L, 1, ''x'')', brun), format('app.payroll_pay(%L, 1, %L, %L)', brun, today, m), format('app.payslip_get(%L)', bslip), 'app.my_payslips_get()'] LOOP
            PERFORM sys.t_fails('SELECT ' || f, 'session_ended', 'permission_denied', 'unauthenticated', 'no_tenant', 'tenant_context_missing');
        END LOOP;
    END LOOP;

    -- ---- Who may do what --------------------------------------------------------------------------------------------------------------------------------
    PERFORM sys.t_as(a, ao);
    nina := sys.t_staff('nina', 'nurse', ab); mona := sys.t_staff('mona', 'branch_manager', ab); acc := sys.t_staff('carl', 'accountant', ab);
    PERFORM app.team_person_save(nina, NULL, w); PERFORM app.team_person_save(mona, NULL, w);
    paid := (SELECT x ->> 'id' FROM jsonb_array_elements(app.team_list() -> 'types') x WHERE x ->> 'name' = 'Annual leave'); unpaid := (SELECT x ->> 'id' FROM jsonb_array_elements(app.team_list() -> 'types') x WHERE x ->> 'paid' = 'false');
    PERFORM sys.t_as(a, nina);
    FOREACH f IN ARRAY ARRAY['app.team_list()', format('app.attendance_day_get(%L, %L)', ab, today), format('app.leave_list(%L, 2026)', ab), format('app.payroll_get(%L, %L)', ab, m0)] LOOP PERFORM sys.t_fails('SELECT ' || f, 'permission_denied'); END LOOP;
    PERFORM sys.t_as(a, mona);
    PERFORM sys.t_fails(format('SELECT app.payroll_get(%L, %L)', ab, m0), 'permission_denied');
    PERFORM sys.t_fails(format('SELECT app.leave_add(%L, ''{}'')', mona), 'own_record');
    PERFORM sys.t_fails(format('SELECT app.shift_save(NULL, NULL, %L)', jsonb_build_object('userId', mona, 'day', m0, 'in', '09:00', 'out', '10:00', 'reason', 'x')), 'own_record');
    PERFORM sys.t_as(a, acc);
    PERFORM sys.t_fails('SELECT app.attendance_check(''in'', ''{}'')', 'attendance_off');

    -- ---- Checking in and out ------------------------------------------------------------------------------------------------------------------------------
    PERFORM sys.t_as(a, ao); PERFORM app.team_place_set(ab, '{"lat":"40.00000","lng":"-3.00000","radius":200}');
    PERFORM sys.t_as(a, nina);
    PERFORM sys.t_fails('SELECT app.attendance_check(''out'', ''{"note":"x"}'')', 'status_changed');
    PERFORM sys.t_fails('SELECT app.attendance_check(''in'', ''{}'')', 'reason_needed');
    PERFORM sys.t_fails('SELECT app.attendance_check(''in'', ''{"lat":40,"lng":-3,"accuracy":10,"note":"No camera"}'')', 'not_agreed');
    r := app.attendance_check('in', jsonb_build_object('lat', 40.01, 'lng', -3, 'accuracy', 10, 'fileId', sys.t_file(), 'agreed', true));
    PERFORM sys.t_ok(r ->> 'may' = 'out' AND r ->> 'agreed' = 'true', 'checked in: ' || r::text);
    PERFORM sys.t_fails('SELECT app.attendance_check(''in'', ''{"note":"x"}'')', 'status_changed');
    r := app.my_attendance_get(today); sh := r #>> '{shifts,0,id}';
    PERFORM sys.t_ok(r #>> '{shifts,0,in,away}' = 'true' AND (r #>> '{shifts,0,in,metres}')::int BETWEEN 1090 AND 1115, 'about 1.1 km away: ' || (r #> '{shifts,0}')::text);
    PERFORM sys.t_ok(app.attendance_photo_get(sh, 'in') ->> 'mime' = 'image/jpeg', 'my own picture');
    PERFORM sys.t_as(a, mona); PERFORM sys.t_ok(app.attendance_photo_get(sh, 'in') IS NOT NULL, 'and for the manager');
    PERFORM sys.t_as(a, nina); PERFORM app.attendance_check('out', '{"note":"No camera"}');
    PERFORM sys.t_is(app.attendance_now_get() ->> 'may', 'in', 'and in again');
    PERFORM sys.t_as(a, ao); PERFORM app.team_person_save(nina, (SELECT (x #>> '{work,version}')::int FROM jsonb_array_elements(app.team_list() -> 'people') x WHERE x ->> 'id' = nina::text), w || '{"again":false}');
    PERFORM sys.t_as(a, nina); PERFORM sys.t_fails('SELECT app.attendance_check(''in'', ''{"note":"x"}'')', 'once_a_day');

    -- ---- Last month by hand: 2 days absent, 1 half day, 2 of paid and 1 of unpaid leave, 1 holiday, the rest worked with 1 hour over ------------------------
    PERFORM sys.t_as(a, ao);
    dd := ARRAY(SELECT g::date FROM generate_series(m0::timestamp, m1::timestamp - interval '1 day', interval '1 day') g WHERE extract(isodow FROM g) <> 7);
    n := cardinality(dd);
    PERFORM app.holiday_set(dd[1], 'Founding day', ARRAY[ab]);
    PERFORM sys.t_is(app.holiday_list(extract(year FROM m0)::int) #>> '{0,name}', 'Founding day', 'a holiday');
    PERFORM app.leave_add(nina, jsonb_build_object('typeId', paid, 'firstDay', dd[4], 'lastDay', dd[4])); PERFORM app.leave_add(nina, jsonb_build_object('typeId', paid, 'firstDay', dd[5], 'lastDay', dd[5]));
    PERFORM app.leave_add(nina, jsonb_build_object('typeId', unpaid, 'firstDay', dd[6], 'lastDay', dd[6]));
    PERFORM sys.t_fails(format('SELECT app.leave_add(%L, %L)', nina, jsonb_build_object('typeId', unpaid, 'firstDay', dd[6], 'lastDay', dd[6])), 'overlap');
    PERFORM sys.t_fails(format('SELECT app.leave_add(%L, %L)', nina, jsonb_build_object('typeId', unpaid, 'firstDay', dd[1], 'lastDay', dd[1])), 'no_working_day');
    FOR i IN 7 .. n LOOP
        PERFORM app.shift_save(NULL, NULL, jsonb_build_object('userId', nina, 'day', dd[i], 'in', CASE i WHEN 8 THEN '09:30' ELSE '08:00' END, 'out', CASE i WHEN 7 THEN '10:00' WHEN 9 THEN '18:00' ELSE '16:00' END, 'reason', 'Paper list'));
    END LOOP;
    PERFORM sys.t_fails(format('SELECT app.shift_save(NULL, NULL, %L)', jsonb_build_object('userId', nina, 'day', dd[9], 'in', '15:00', 'out', '19:00', 'reason', 'x')), 'overlap');
    r := app.attendance_person_get(nina, m0) -> 'totals';
    PERFORM sys.t_is(concat_ws(' ', r ->> 'due', r ->> 'worked', r ->> 'leavePaid', r ->> 'leaveUnpaid', r ->> 'absent', r ->> 'late', r ->> 'overtime'), concat_ws(' ', n - 1, n - 6 - 0.5, 2, 1, 2.5, 1, 60), 'the month');
    -- A day that is not accepted does not count, the person sees why, and it can be taken back (AT-12).
    PERFORM app.attendance_day_reject(nina, dd[9], ' Not in the clinic ');
    w2 := (SELECT y FROM jsonb_array_elements(app.attendance_person_get(nina, m0) -> 'days') y WHERE y ->> 'day' = dd[9]::text); s := app.attendance_person_get(nina, m0) #>> '{totals,worked}';
    PERFORM sys.t_ok(w2 ->> 'status' = 'rejected' AND w2 ->> 'rejected' = 'Not in the clinic' AND w2 ->> 'out' = '18:00' AND w2 ->> 'minutes' = '0' AND s::numeric = (r ->> 'worked')::numeric - 1 AND app.attendance_person_get(nina, m0) #>> '{totals,absent}' = '3.5' AND app.attendance_person_get(nina, m0) #>> '{totals,overtime}' = '0', 'rejected: ' || w2::text);
    PERFORM sys.t_fails(format('SELECT app.attendance_day_reject(%L, %L, ''x'')', nina, dd[1]), 'not_found');
    PERFORM sys.t_as(a, mona); PERFORM sys.t_fails(format('SELECT app.attendance_day_reject(%L, %L, ''x'')', mona, dd[9]), 'own_record');
    PERFORM sys.t_as(a, nina); PERFORM sys.t_fails(format('SELECT app.attendance_day_reject(%L, %L, NULL)', nina, dd[9]), 'permission_denied');
    PERFORM sys.t_ok(app.my_attendance_get(m0)::text LIKE '%Not in the clinic%', 'the person sees the reason');
    PERFORM sys.t_as(a, ao); PERFORM app.attendance_day_reject(nina, dd[9], NULL); PERFORM sys.t_fails(format('SELECT app.attendance_day_reject(%L, %L, NULL)', nina, dd[9]), 'not_found');
    PERFORM sys.t_ok(app.attendance_person_get(nina, m0) -> 'totals' = r, 'and it counts again');
    -- The report of the same days says the same; and of one person, day by day.
    r := app.report_attendance(NULL, m0, m1 - 1, nina);
    PERFORM sys.t_ok((SELECT app.attendance_person_get(nina, m0) -> 'totals' = x - 'id' - 'name' - 'branch' FROM jsonb_array_elements(r -> 'rows') x WHERE x ->> 'id' = nina::text), 'as the month: ' || (r -> 'rows')::text);
    PERFORM sys.t_ok(jsonb_array_length(r -> 'rows') = 3 AND jsonb_array_length(r -> 'days') = m1 - m0 AND (SELECT x ->> 'out' FROM jsonb_array_elements(r -> 'days') x WHERE x ->> 'day' = dd[9]::text) = '18:00', 'every day');
    PERFORM sys.t_ok(app.report_attendance(ab, today, today + 30) -> 'days' = 'null' AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(app.report_attendance(ab, today + 1, today + 30) -> 'rows') x WHERE (x ->> 'due')::numeric > 0), 'days to come do not count');
    PERFORM sys.t_fails(format('SELECT app.report_attendance(NULL, %L, %L)', today - 400, today), 'invalid_input');
    PERFORM sys.t_ok(app.report_export('team_attendance', NULL, m0, m1 - 1, nina) = r, 'and as a file');
    PERFORM sys.t_as(a, nina); PERFORM sys.t_fails(format('SELECT app.report_attendance(NULL, %L, %L)', m0, m1), 'permission_denied'); PERFORM sys.t_as(a, ao);
    PERFORM sys.t_ok(jsonb_array_length(app.attendance_month_get(ab, m0) -> 'people') = 3 AND app.attendance_day_get(ab, dd[9]) #>> '{people,1,name}' = 'nina', 'the team');
    PERFORM sys.t_is((SELECT concat_ws(' ', x ->> 'used', x ->> 'left') FROM jsonb_array_elements(app.leave_list(ab, extract(year FROM m0)::int) -> 'people') p, jsonb_array_elements(p -> 'balances') x WHERE p ->> 'id' = nina::text AND x ->> 'typeId' = paid::text), '2 10.0', 'what is left');

    -- ---- And the salary of it. A day is 2600 / working days ----------------------------------------------------------------------------------------------
    PERFORM sys.t_as(a, acc);
    PERFORM app.pay_save(nina, NULL, '{"kind":"monthly","rate":"2600","overtimeRate":"20","extraDays":false,"additions":[{"name":"Transport","amount":"50"}],"deductions":[{"name":"Insurance","amount":"30"}]}');
    PERFORM sys.t_fails(format('SELECT app.pay_save(%L, NULL, ''{"kind":"monthly","rate":"1","extraDays":false,"additions":[],"deductions":[]}'')', nina), 'version_conflict');
    PERFORM app.pay_extra_add('00000000-0000-7000-8000-000000000161', jsonb_build_object('userId', nina, 'month', m0, 'kind', 'advance', 'amount', '200', 'day', today, 'methodId', m));
    PERFORM app.pay_extra_add('00000000-0000-7000-8000-000000000161', jsonb_build_object('userId', nina, 'month', m0, 'kind', 'advance', 'amount', '200', 'day', today, 'methodId', m));
    bx := app.pay_extra_add(gen_random_uuid(), jsonb_build_object('userId', nina, 'month', m0, 'kind', 'advance', 'amount', '40', 'day', today, 'methodId', m)); PERFORM app.pay_extra_cancel(bx);
    v := 2600 - round(2600.0 / (n - 1) * 2.5, 2) - round(2600.0 / (n - 1), 2) + 20 + 50;
    r := app.payroll_get(ab, m0);
    PERFORM sys.t_is(concat_ws(' ', r ->> 'status', r #>> '{people,0,gross}', r ->> 'net'), concat_ws(' ', 'draft', v, v - 230), 'worked out: ' || (r #> '{people,0,lines}')::text);
    PERFORM sys.t_is(app.expense_list(ab, today, today, '{}') ->> 'total', '200.00', 'an advance is an expense');
    PERFORM sys.t_fails(format('SELECT app.expense_reverse(%L, NULL)', app.expense_list(ab, today, today, '{}') #>> '{rows,0,id}'), 'from_payroll');
    run := app.payroll_approve(ab, m0);
    PERFORM sys.t_fails(format('SELECT app.payroll_approve(%L, %L)', ab, m0), 'version_conflict');
    PERFORM app.payroll_pay(run, 1, today, m);
    PERFORM sys.t_is(app.expense_list(ab, today, today, '{}') ->> 'total', (v - 30)::text, 'the rest of it is one more expense');
    PERFORM sys.t_as(a, ao);
    PERFORM sys.t_fails(format('SELECT app.shift_save(NULL, NULL, %L)', jsonb_build_object('userId', nina, 'day', dd[2], 'in', '09:00', 'out', '17:00', 'reason', 'x')), 'month_closed');
    PERFORM sys.t_fails(format('SELECT app.holiday_set(%L, ''X'', ''{}'')', dd[1]), 'month_closed');
    PERFORM sys.t_as(a, nina);
    slip := app.my_payslips_get() #>> '{0,id}';
    PERFORM sys.t_is(app.payslip_get(slip) ->> 'net', (v - 230)::text, 'my own payslip');
    PERFORM sys.t_as(a, mona); PERFORM sys.t_fails(format('SELECT app.payslip_get(%L)', slip), 'not_found');
    PERFORM sys.t_as(a, acc);
    PERFORM app.payroll_reopen(run, 2, 'A day was missing');
    PERFORM sys.t_is(app.expense_list(ab, today, today, '{}') ->> 'total', '200.00', 'reopened: the expense is back');
    PERFORM sys.t_as(a, nina); PERFORM sys.t_fails(format('SELECT app.payslip_get(%L)', slip), 'not_found');
    PERFORM sys.t_is(app.my_payslips_get()::text, '[]', 'nothing to show until it is approved again');
    -- By the day and by the hour.
    PERFORM sys.t_as(a, acc);
    PERFORM app.pay_save(nina, 1, '{"kind":"daily","rate":"100","overtimeRate":null,"extraDays":false,"additions":[],"deductions":[]}');
    PERFORM sys.t_is(app.payroll_get(ab, m0) #>> '{people,0,gross}', (100 * (n - 6.5) + 200)::numeric(12,2)::text, 'by the day: paid leave counts');
    PERFORM app.pay_save(nina, 2, '{"kind":"hourly","rate":"10","overtimeRate":null,"extraDays":false,"additions":[],"deductions":[]}');
    PERFORM sys.t_is(app.payroll_get(ab, m0) #>> '{people,0,gross}', (10 * (8 * (n - 9) + 2 + 6.5 + 10) + 180)::numeric(12,2)::text, 'by the hour');

    -- ---- Asking for leave -----------------------------------------------------------------------------------------------------------------------------------------
    PERFORM sys.t_as(a, ao);
    doc := sys.t_staff('dora', 'doctor', ab); PERFORM app.practitioner_save(doc, NULL, '{"title":"Dr","registrationNo":"R1","portalVisible":true,"active":true,"specialties":[],"services":null}');
    PERFORM app.team_person_save(doc, NULL, w);
    PERFORM app.leave_allowance_set(doc, paid, extract(year FROM d)::int, 6);
    PERFORM sys.t_as(a, doc);
    PERFORM sys.t_fails(format('SELECT app.leave_ask(%L)', jsonb_build_object('typeId', paid, 'firstDay', d, 'lastDay', d + 13)), 'not_enough_days');
    PERFORM sys.t_fails(format('SELECT app.leave_ask(%L)', jsonb_build_object('typeId', paid, 'firstDay', today - 40, 'lastDay', today - 40)), 'too_old');
    PERFORM sys.t_fails(format('SELECT app.leave_ask(%L)', jsonb_build_object('typeId', unpaid, 'firstDay', make_date(extract(year FROM d)::int, 12, 30), 'lastDay', make_date(extract(year FROM d)::int + 1, 1, 3))), 'two_years');
    l := app.leave_ask(jsonb_build_object('typeId', paid, 'firstDay', d, 'lastDay', d + 2, 'note', 'A wedding'));
    PERFORM sys.t_as(a, mona);
    PERFORM sys.t_is(app.leave_list(ab, extract(year FROM d)::int) #>> '{asked,0,note}', 'A wedding', 'asked');
    PERFORM app.leave_decide(l, 1, 'approve', 'Have fun');
    PERFORM sys.t_fails(format('SELECT app.leave_decide(%L, 1, ''refuse'', NULL)', l), 'version_conflict');
    PERFORM sys.t_is(sys.t_direct('SELECT count(*) FROM clinic.schedule_exceptions WHERE cancelled_at IS NULL AND first_day = ''' || d || ''''), '1', 'nobody can be booked then');
    PERFORM sys.t_as(a, doc); PERFORM app.leave_withdraw(l);
    PERFORM sys.t_is(sys.t_direct('SELECT count(*) FROM clinic.schedule_exceptions WHERE cancelled_at IS NULL AND first_day = ''' || d || ''''), '0', 'free again');
    PERFORM sys.t_as(a, ao);
    PERFORM sys.t_fails(format('SELECT app.leave_type_save(%L, 1, ''{"name":"Annual leave","paid":false}'')', paid), 'in_use');
    PERFORM sys.t_ok(app.leave_type_save(NULL, NULL, '{"name":"Study","paid":true,"daysPerYear":"3"}') IS NOT NULL, 'a new kind');
    PERFORM app.shift_cancel(sh, (SELECT (x ->> 'version')::int FROM jsonb_array_elements(app.attendance_person_get(nina, today) -> 'shifts') x WHERE x ->> 'id' = sh::text), 'A test');
    PERFORM sys.t_direct('UPDATE hr.shifts SET in_at = now() - interval ''100 days'', out_at = now() - interval ''99 days 20 hours'' WHERE id = ''' || sh || ''' RETURNING id');
END $$;
RESET ROLE;
-- The night: a forgotten check-out, and pictures and places that are too old.
INSERT INTO hr.shifts (tenant_id, user_id, branch_id, day, in_at) SELECT tenant_id, user_id, branch_id, current_date - 1, now() - interval '17 hours' FROM hr.people p JOIN core.tenants t ON t.id = p.tenant_id AND t.slug = 't016-beta';
SELECT sys.t_ok(sys.attendance_tidy() >= 1, 'something was old');
SELECT sys.t_ok((SELECT bool_and(missed_out) FROM hr.shifts s JOIN core.tenants t ON t.id = s.tenant_id AND t.slug = 't016-beta' WHERE out_at IS NULL), 'a forgotten check-out is marked');
SELECT sys.t_ok((SELECT count(*) = 1 AND bool_and(in_photo IS NULL AND in_lat IS NULL) FROM hr.shifts s JOIN core.tenants t ON t.id = s.tenant_id AND t.slug = 't016-alpha' WHERE in_at < now() - interval '95 days')
             AND (SELECT count(*) = 0 FROM core.media_files m JOIN core.tenants t ON t.id = m.tenant_id AND t.slug = 't016-alpha' WHERE used_as = 'selfie'), 'pictures and places are gone');
DO $$ BEGIN RAISE NOTICE 'ALL CHECKS PASSED'; END $$;
ROLLBACK;
