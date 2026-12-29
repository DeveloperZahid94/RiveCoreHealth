-- =============================================================================
-- Clinic setup: each function with another clinic's ids and with a forged context (T-6),
-- then the rules: who may manage whom, versions, overlaps, limits, packs, numbers.
-- Rolls back.
-- =============================================================================
BEGIN;
INSERT INTO core.platform_admins (id, email, full_name, role, status) VALUES ('00000000-0000-7000-8000-0000000000d1', 'root@t004.test', 'Root', 'super_admin', 'active');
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
CREATE FUNCTION sys.t_h(p text) RETURNS bytea LANGUAGE sql AS $$ SELECT sha256(p::bytea) $$;
CREATE FUNCTION sys.t_ok(p boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', p_what; END IF; END $$;
CREATE FUNCTION sys.t_as(p_tenant uuid, p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('app.tenant_id', p_tenant::text, true), set_config('app.user_id', p_user::text, true) $$;
-- As the owner of the tables: what an accepted invitation does.
CREATE FUNCTION sys.t_join(p_user uuid) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
    UPDATE core.users SET status = 'active' WHERE id = p_user; UPDATE auth.accounts SET password_hash = '$argon2id$x' WHERE user_id = p_user $$;
CREATE FUNCTION sys.t_sessions(p uuid) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$ SELECT count(*) FROM auth.sessions WHERE account_id = p AND ended_at IS NULL $$;
CREATE FUNCTION sys.t_expire(p uuid) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ UPDATE auth.accounts SET password_temporary_until = now() WHERE id = p $$;
CREATE FUNCTION sys.t_roles_open() RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$ SELECT NOT EXISTS (SELECT 1 FROM core.role_permissions rp WHERE rp.permission_code <> 'branch.all'
    AND NOT EXISTS (SELECT 1 FROM core.module_permissions x WHERE x.permission_code = rp.permission_code AND core.roles_open(ARRAY[rp.role_code], x.module_code))) $$;
CREATE FUNCTION sys.t_agree(p jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$ SELECT bool_and(core.has_permission(code) = (p ? code)) FROM core.permissions $$;
CREATE FUNCTION sys.t_staff_limit(p_tenant uuid, p int) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ UPDATE core.tenants SET max_staff = p WHERE id = p_tenant $$;
CREATE FUNCTION sys.t_spend(p_tenant uuid, p_branch uuid, p_user uuid) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
    WITH s AS (INSERT INTO inv.suppliers (tenant_id, name) VALUES (p_tenant, 'Spend') RETURNING id)
    INSERT INTO inv.purchase_orders (tenant_id, branch_id, supplier_id, idempotency_key, created_by) SELECT p_tenant, p_branch, id, gen_random_uuid(), p_user FROM s $$;
CREATE FUNCTION sys.t_next(p_kind text) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$ SELECT core.next_number(p_kind) $$;

SET LOCAL ROLE rivecore_app;
DO $$
DECLARE
    base jsonb := '{"categories":["general_practice","dental"],"planCode":"multi_branch","currency":"USD","theme":"teal","trialDays":14,"branchName":"Main","timezone":"UTC","ownerName":"Owner"}';
    a uuid; b uuid; ao uuid; bo uuid; ab uuid; ab2 uuid; bb uuid; mgr uuid; desk uuid; doc uuid; tmp uuid; acc uuid;
    a_room uuid; b_room uuid; a_prac uuid; b_prac uuid; a_svc uuid; b_svc uuid; b_tax uuid; b_pay uuid; b_exc uuid; r jsonb; v int; s text; f text;
    person jsonb := '{"email":"X@t004.test","fullName":"Someone","roles":["doctor"],"branchIds":[]}';
    room jsonb := '{"name":"Room 1","kind":"consultation","archived":false}';
    prac jsonb := '{"title":"Dr","registrationNo":"R1","portalVisible":true,"active":true,"specialties":["general_dentistry"],"services":null}';
    svc jsonb := '{"name":"Whitening","category":"Cosmetic","durationMin":45,"price":"120.50","taxRateId":null,"portalBookable":true,"archived":false}';
    leave jsonb := jsonb_build_object('kind', 'leave', 'firstDay', current_date + 5, 'lastDay', current_date + 9);
BEGIN
    PERFORM set_config('app.platform_admin_id', '00000000-0000-7000-8000-0000000000d1', true);
    a := plat.tenant_create(base || '{"name":"Alpha","slug":"t004-alpha","ownerEmail":"a@t004.test"}', sys.t_h('a')) ->> 'id';
    b := plat.tenant_create(base || '{"name":"Beta","slug":"t004-beta","ownerEmail":"b@t004.test"}', sys.t_h('b')) ->> 'id';
    ao := plat.tenant_get(a) -> 'owners' -> 0 ->> 'id'; bo := plat.tenant_get(b) -> 'owners' -> 0 ->> 'id';
    PERFORM sys.t_join(ao), sys.t_join(bo);
    PERFORM set_config('app.platform_admin_id', '', true);

    -- ---- Clinic B, fully set up: the target.
    PERFORM sys.t_as(b, bo);
    bb := app.branch_list() -> 0 ->> 'id';
    b_room := app.room_save(NULL, NULL, bb, room) ->> 'id';
    b_prac := app.practitioner_save(bo, NULL, prac) ->> 'id';
    b_svc := app.service_save(NULL, NULL, svc) ->> 'id';
    b_tax := app.tax_rate_save(NULL, NULL, '{"name":"VAT","rate":"5"}') ->> 'id';
    b_pay := app.settings_get() -> 'paymentMethods' -> 0 ->> 'id';
    b_exc := app.schedule_exception_add(b_prac, leave);

    -- ---- The pack: services of both kinds of clinic, without prices, and what the person offers.
    r := app.service_list();
    PERFORM sys.t_ok(jsonb_array_length(r) = 20 AND r @> '[{"name":"Root canal treatment","price":null}]', 'both packs were copied: ' || jsonb_array_length(r));
    PERFORM sys.t_ok(r @> '[{"name":"Consultation","practitioners":1}]' AND r @> '[{"name":"Whitening","practitioners":1,"price":"120.50"}]', 'a practitioner offers old and new services');

    -- ---- Clinic A with B's ids: not found, every time.
    PERFORM sys.t_as(a, ao);
    ab := app.branch_list() -> 0 ->> 'id';
    a_room := app.room_save(NULL, NULL, ab, room) ->> 'id';
    a_prac := app.practitioner_save(ao, NULL, prac) ->> 'id';
    a_svc := app.service_save(NULL, NULL, svc) ->> 'id';
    FOREACH s IN ARRAY ARRAY[
        format('app.branch_get(%L)', bb), format('app.branch_hours_set(%L, 1, ''[]'', ''[]'')', bb), format('app.branch_archive(%L, 1)', bb),
        format('app.room_save(NULL, NULL, %L, %L)', bb, room), format('app.room_save(%L, 1, %L, %L)', b_room, ab, room),
        format('app.service_save(%L, 1, %L)', b_svc, svc), format('app.service_save(NULL, NULL, %L)', svc || jsonb_build_object('taxRateId', b_tax, 'name', 'Other')),
        format('app.tax_rate_save(%L, 1, ''{"name":"Mine","archived":false}'')', b_tax), format('app.payment_method_save(%L, 1, ''{"name":"Mine","kind":"cash","archived":false}'')', b_pay),
        format('app.staff_save(%L, 2, %L, NULL)', bo, person), format('app.staff_save(NULL, NULL, %L, %L)', person || jsonb_build_object('branchIds', jsonb_build_array(bb)), sys.t_h('x')),
        format('app.staff_reinvite(%L, %L)', bo, sys.t_h('x')), format('app.staff_temporary_password(%L, ''$argon2id$x'')', bo), format('app.staff_enable(%L, 2, false)', bo), format('app.staff_delete(%L, 2)', bo), format('app.staff_two_step_reset(%L)', bo),
        format('app.practitioner_save(%L, 1, %L)', bo, prac), format('app.schedule_get(%L)', b_prac), format('app.schedule_set(%L, 1, %L, ''[]'')', b_prac, ab),
        format('app.schedule_set(%L, 1, %L, ''[]'')', a_prac, bb),
        format('app.schedule_set(%L, 1, %L, ''[{"weekday":1,"from":"09:00","to":"10:00","roomId":"%s"}]'')', a_prac, ab, b_room),
        format('app.schedule_exception_add(%L, %L)', b_prac, leave), format('app.schedule_exception_add(%L, %L)', a_prac, leave || jsonb_build_object('branchId', bb)),
        format('app.schedule_exception_cancel(%L)', b_exc)]
    LOOP PERFORM sys.t_fails('SELECT ' || s, 'not_found'); END LOOP;
    -- Lists show only A. A service of B named in A's profile is left out.
    PERFORM sys.t_ok(jsonb_array_length(app.staff_list()) = 1 AND app.staff_list() -> 0 ->> 'id' = ao::text, 'staff_list');
    PERFORM sys.t_ok(jsonb_array_length(app.practitioner_list()) = 1 AND app.practitioner_list() -> 0 ->> 'id' = a_prac::text, 'practitioner_list');
    PERFORM sys.t_ok(NOT app.service_list() @> jsonb_build_array(jsonb_build_object('id', b_svc)), 'service_list');
    PERFORM sys.t_ok(app.settings_get() ->> 'name' = 'Alpha' AND app.settings_get() -> 'taxes' = '[]', 'settings_get');
    PERFORM app.practitioner_save(ao, 1, prac || jsonb_build_object('services', jsonb_build_array(jsonb_build_object('id', b_svc, 'price', '1'), jsonb_build_object('id', a_svc, 'price', '99.90'))));
    PERFORM sys.t_ok(app.staff_list() -> 0 #> '{practitioner,services}' = jsonb_build_array(jsonb_build_object('id', a_svc, 'price', '99.90')), 'own price; foreign service left out');

    -- ---- A's user in B's clinic (a forged mix), then nobody at all: every function refuses.
    FOR f IN SELECT unnest(ARRAY['app.settings_get()', 'app.service_list()', 'app.setup_get()', 'app.staff_reference_get()', 'app.staff_list()', 'app.practitioner_list()',
        format('app.branch_get(%L)', bb), format('app.schedule_get(%L)', b_prac), 'app.settings_update(1, ''billing'', ''{}'')', 'app.number_format_set(''invoice'', ''X'', 5, 9)', 'app.currency_set(1, ''EUR'', true)'])
    LOOP
        FOR s IN SELECT unnest(ARRAY[b::text, '']) LOOP
            PERFORM set_config('app.tenant_id', s, true);
            BEGIN EXECUTE 'SELECT ' || f; RAISE EXCEPTION 'FAIL: % answered in a forged context', f;
            EXCEPTION WHEN SQLSTATE 'RC401' OR SQLSTATE 'RC403' THEN NULL; END;
        END LOOP;
    END LOOP;
    PERFORM sys.t_as(a, ao);

    -- ---- Settings: a section at a time, versioned, over defaults.
    r := app.settings_get(); v := r ->> 'version';
    PERFORM sys.t_ok(r #>> '{booking,slotMinutes}' = '15' AND jsonb_array_length(r -> 'numbers') = 6, 'defaults');
    v := app.settings_update(v, 'profile', '{"name":"Alpha Two","theme":"forest","phone":"1"}');
    PERFORM sys.t_ok(app.settings_get() ->> 'name' = 'Alpha Two' AND app.settings_get() #>> '{profile,phone}' = '1' AND NOT app.settings_get() -> 'profile' ? 'name', 'profile saved');
    PERFORM sys.t_fails(format('SELECT app.settings_update(%s, ''billing'', ''{}'')', v - 1), 'version_conflict');
    PERFORM sys.t_fails(format('SELECT app.settings_update(%s, ''nonsense'', ''{}'')', v), 'invalid_input');
    PERFORM sys.t_fails(format('SELECT app.settings_update(%s, ''security'', ''{"twoStepRoles":["king"]}'')', v), 'invalid_input');

    -- ---- Numbers: no gaps, never backwards.
    PERFORM sys.t_ok(sys.t_next('invoice') = 'INV-00001' AND sys.t_next('invoice') = 'INV-00002', 'first numbers');
    PERFORM sys.t_fails('SELECT app.number_format_set(''invoice'', ''A-'', 4, 2)', 'number_used');
    PERFORM app.number_format_set('invoice', 'A-', 4, 12345);
    PERFORM sys.t_ok(sys.t_next('invoice') = 'A-12345', 'a number longer than its digits is not cut');

    -- ---- Taxes, payment methods, rooms, services.
    b_tax := app.tax_rate_save(NULL, NULL, '{"name":"VAT","rate":"17.5"}') ->> 'id';
    PERFORM sys.t_fails('SELECT app.tax_rate_save(NULL, NULL, ''{"name":"vat","rate":"5"}'')', 'duplicate');
    PERFORM app.service_save(a_svc, 1, svc || jsonb_build_object('taxRateId', b_tax));
    PERFORM sys.t_fails(format('SELECT app.service_save(%L, 1, %L)', a_svc, svc), 'version_conflict');
    PERFORM sys.t_fails(format('SELECT app.tax_rate_save(%L, 1, ''{"name":"VAT","archived":true}'')', b_tax), 'in_use');
    FOR r IN SELECT jsonb_array_elements(app.settings_get() -> 'paymentMethods') OFFSET 1 LOOP PERFORM app.payment_method_save((r ->> 'id')::uuid, 1, r || '{"archived":true}'); END LOOP;
    PERFORM sys.t_fails(format('SELECT app.payment_method_save(%L, 1, ''{"name":"Cash","kind":"cash","archived":true}'')', app.settings_get() -> 'paymentMethods' -> 0 ->> 'id'), 'last_one');
    PERFORM sys.t_fails(format('SELECT app.room_save(NULL, NULL, %L, %L)', ab, room), 'duplicate');

    -- ---- Hours.
    v := app.branch_hours_set(ab, 1, '[{"weekday":1,"from":"09:00","to":"13:00"},{"weekday":1,"from":"14:00","to":"18:00"}]', '[{"day":"2027-01-01","name":"New Year"}]');
    PERFORM sys.t_ok(app.branch_get(ab) -> 'hours' -> 1 ->> 'from' = '14:00' AND app.branch_get(ab) #>> '{holidays,0,day}' = '2027-01-01', 'hours saved');
    PERFORM sys.t_fails(format('SELECT app.branch_hours_set(%L, 1, ''[]'', ''[]'')', ab), 'version_conflict');
    PERFORM sys.t_fails(format('SELECT app.branch_hours_set(%L, %s, ''[{"weekday":1,"from":"09:00","to":"13:00"},{"weekday":1,"from":"12:00","to":"18:00"}]'', ''[]'')', ab, v), 'overlap');
    PERFORM sys.t_ok(jsonb_array_length(app.branch_get(ab) -> 'hours') = 2, 'a refused change leaves the old hours');

    -- ---- Schedules: overlaps also across branches; the last branch stays.
    PERFORM sys.t_fails(format('SELECT app.branch_archive(%L, %s)', ab, v), 'last_one');
    ab2 := app.branch_save(NULL, NULL, '{"name":"West","timezone":"UTC"}') ->> 'id';
    v := app.schedule_set(a_prac, 2, ab, format('[{"weekday":1,"from":"09:00","to":"12:00","roomId":"%s"}]', a_room)::jsonb);
    PERFORM sys.t_fails(format('SELECT app.schedule_set(%L, 2, %L, ''[]'')', a_prac, ab), 'version_conflict');
    PERFORM sys.t_fails(format('SELECT app.schedule_set(%L, %s, %L, ''[{"weekday":1,"from":"11:00","to":"15:00"}]'')', a_prac, v, ab2), 'overlap');
    v := app.schedule_set(a_prac, v, ab2, '[{"weekday":1,"from":"12:00","to":"15:00"}]');
    PERFORM sys.t_ok(jsonb_array_length(app.schedule_get(a_prac) -> 'week') = 2, 'one week in two branches');
    PERFORM sys.t_fails(format('SELECT app.room_save(%L, 1, %L, %L)', a_room, ab, room || '{"archived":true}'), 'in_use');
    b_exc := app.schedule_exception_add(a_prac, leave);
    PERFORM sys.t_ok(app.schedule_get(a_prac) #>> '{exceptions,0,kind}' = 'leave', 'leave shown');
    PERFORM app.schedule_exception_cancel(b_exc);
    PERFORM sys.t_ok(app.schedule_get(a_prac) -> 'exceptions' = '[]', 'leave cancelled');

    -- ---- Staff: invitations, who manages whom.
    PERFORM sys.t_fails(format('SELECT app.staff_save(NULL, NULL, %L, %L)', person, sys.t_h('i')), 'branch_required');
    PERFORM sys.t_fails(format('SELECT app.staff_save(NULL, NULL, %L, %L)', person || '{"roles":["owner"],"email":"b@t004.test"}', sys.t_h('i')), 'email_taken');
    r := app.staff_save(NULL, NULL, person || jsonb_build_object('email', 'Mgr@t004.test', 'roles', '["branch_manager"]'::jsonb, 'branchIds', jsonb_build_array(ab)), sys.t_h('m'));
    mgr := r ->> 'id';
    PERFORM sys.t_ok(r ->> 'email' = 'mgr@t004.test' AND r ->> 'organisation' = 'Alpha Two', 'invitation');
    PERFORM sys.t_ok(sys.auth_link_get('staff', sys.t_h('m')) ->> 'kind' = 'invitation', 'the link works');
    PERFORM app.staff_reinvite(mgr, sys.t_h('m2'));
    PERFORM sys.t_fails(format('SELECT sys.auth_link_get(''staff'', %L)', sys.t_h('m')), 'link_expired');
    PERFORM sys.t_join(mgr);
    PERFORM sys.t_fails(format('SELECT app.staff_reinvite(%L, %L)', mgr, sys.t_h('m3')), 'not_found'); -- has joined
    doc := app.staff_save(NULL, NULL, person || jsonb_build_object('email', 'doc@t004.test', 'branchIds', jsonb_build_array(ab, ab2)), sys.t_h('d')) ->> 'id';
    PERFORM sys.t_fails(format('SELECT app.staff_save(%L, 1, %L, NULL)', ao, person || '{"roles":["admin"]}'), 'own_access');
    PERFORM sys.t_fails(format('SELECT app.staff_enable(%L, 1, false)', ao), 'own_access');
    PERFORM app.staff_save(ao, (app.staff_list() -> 0 ->> 'version')::int, '{"fullName":"Olive","roles":["owner","doctor"],"branchIds":[]}', NULL); -- an owner who also treats patients

    -- The manager of branch 1: only people of branch 1 alone, and no clinic-wide access.
    PERFORM sys.t_as(a, mgr);
    desk := app.staff_save(NULL, NULL, person || jsonb_build_object('email', 'desk@t004.test', 'roles', '["receptionist"]'::jsonb, 'branchIds', jsonb_build_array(ab)), sys.t_h('k')) ->> 'id';
    PERFORM sys.t_ok(jsonb_array_length(app.staff_list()) = 2, 'a manager sees their own branch''s people');
    PERFORM sys.t_fails(format('SELECT app.staff_enable(%L, 1, false)', ao), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.staff_enable(%L, 1, false)', doc), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.staff_save(%L, 1, %L, NULL)', desk, person || jsonb_build_object('roles', '["admin"]'::jsonb, 'branchIds', jsonb_build_array(ab))), 'permission_denied');
    PERFORM sys.t_fails(format('SELECT app.staff_save(%L, 1, %L, NULL)', desk, person || jsonb_build_object('branchIds', jsonb_build_array(ab, ab2))), 'permission_denied');
    PERFORM sys.t_fails(format('SELECT app.service_save(NULL, NULL, %L)', svc || '{"name":"Mine"}'), 'permission_denied');
    PERFORM sys.t_fails(format('SELECT app.branch_get(%L)', ab2), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.schedule_exception_add(%L, %L)', a_prac, leave), 'permission_denied'); -- every branch
    PERFORM sys.t_ok(jsonb_array_length(app.schedule_get(a_prac) -> 'week') = 1, 'hours in other branches are not shown');
    PERFORM sys.t_fails('SELECT app.setup_get()', 'permission_denied');

    -- Reception reads what it needs and changes nothing.
    PERFORM sys.t_join(desk), sys.t_as(a, desk);
    PERFORM app.service_list(), app.practitioner_list(), app.staff_reference_get(), app.branch_get(ab);
    PERFORM sys.t_fails('SELECT app.staff_list()', 'permission_denied');
    PERFORM sys.t_fails('SELECT app.settings_get()', 'permission_denied');
    PERFORM sys.t_fails(format('SELECT app.schedule_set(%L, 1, %L, ''[]'')', a_prac, ab), 'permission_denied');
    PERFORM sys.t_fails(format('SELECT app.practitioner_save(%L, NULL, %L)', desk, prac), 'permission_denied');

    -- ---- Two-step sign-in required for a role; switching somebody off.
    PERFORM sys.t_as(a, ao);
    PERFORM sys.t_ok(sys.auth_begin((sys.auth_password_get('staff', 'desk@t004.test') ->> 'accountId')::uuid, sys.t_h('s1'), NULL) ->> 'step' = 'signed_in', 'not required');
    PERFORM app.settings_update((app.settings_get() ->> 'version')::int, 'security', '{"idleMinutes":10,"twoStepRoles":["receptionist"]}');
    PERFORM sys.t_ok(sys.auth_begin((sys.auth_password_get('staff', 'desk@t004.test') ->> 'accountId')::uuid, sys.t_h('s2'), NULL) ->> 'step' = 'setup', 'required now');
    PERFORM sys.t_ok((sys.auth_totp_get('staff', desk) ->> 'required')::boolean AND NOT (sys.auth_totp_get('staff', mgr) ->> 'required')::boolean, 'told on the account page');
    PERFORM sys.t_fails(format('SELECT sys.auth_totp_off(%L)', desk), 'two_step_required');
    PERFORM sys.t_ok(app.tenant_get() ->> 'idleMinutes' = '10', 'idle limit reaches the app');
    PERFORM app.staff_two_step_reset(desk);
    PERFORM app.staff_enable(desk, 2, false);
    PERFORM sys.t_ok(sys.auth_password_get('staff', 'desk@t004.test') IS NULL, 'a disabled person cannot sign in');
    PERFORM app.staff_enable(desk, 3, true);
    PERFORM sys.t_ok(sys.auth_password_get('staff', 'desk@t004.test') IS NOT NULL, 'and can again');

    -- ---- A temporary password: opens no session, only the choice of an own one.
    PERFORM sys.t_fails(format('SELECT app.staff_temporary_password(%L, ''$argon2id$x'')', ao), 'own_access');
    tmp := app.staff_save(NULL, NULL, person || jsonb_build_object('email', 'tmp@t004.test', 'roles', '["nurse"]'::jsonb, 'branchIds', jsonb_build_array(ab)), NULL) ->> 'id';
    PERFORM sys.t_ok(sys.auth_password_get('staff', 'tmp@t004.test') IS NULL, 'nothing to sign in with yet');
    PERFORM sys.t_ok(app.staff_temporary_password(tmp, '$argon2id$temporary') = now() + interval '7 days', 'works for 7 days');
    PERFORM sys.t_ok((SELECT x ->> 'status' = 'invited' AND x ->> 'temporaryUntil' IS NOT NULL FROM jsonb_array_elements(app.staff_list()) x WHERE x ->> 'id' = tmp::text), 'the list says so');
    acc := sys.auth_password_get('staff', 'tmp@t004.test') ->> 'accountId';
    PERFORM sys.t_ok(sys.auth_begin(acc, sys.t_h('n1'), NULL) ->> 'step' = 'new_password', 'an own password first');
    PERFORM sys.t_fails(format('SELECT sys.auth_challenge_get(''staff'', %L)', sys.t_h('n1')), 'challenge_expired');
    PERFORM sys.t_ok(sys.auth_link_get('staff', sys.t_h('n1')) ->> 'kind' = 'new_password', 'the token is for the password');
    PERFORM sys.auth_password_set('staff', sys.t_h('n1'), '$argon2id$own');
    PERFORM sys.t_ok(sys.auth_begin(acc, sys.t_h('n2'), NULL) ->> 'step' = 'signed_in', 'then in');
    PERFORM sys.t_ok((SELECT x ->> 'status' = 'active' AND x ->> 'temporaryUntil' IS NULL FROM jsonb_array_elements(app.staff_list()) x WHERE x ->> 'id' = tmp::text), 'and active');
    PERFORM sys.t_fails(format('SELECT sys.auth_password_set(''staff'', %L, ''$argon2id$again'')', sys.t_h('n1')), 'link_expired');
    -- For somebody who works here already: their password and sessions end; it expires; nobody who was stopped.
    PERFORM app.staff_temporary_password(tmp, '$argon2id$second');
    PERFORM sys.t_ok(sys.t_sessions(acc) = 0, 'signed out');
    PERFORM sys.t_expire(acc);
    PERFORM sys.t_fails(format('SELECT sys.auth_begin(%L, %L, NULL)', acc, sys.t_h('n3')), 'temporary_password_expired');
    PERFORM app.staff_enable(tmp, 2, false);
    PERFORM sys.t_ok(sys.auth_password_get('staff', 'tmp@t004.test') IS NULL, 'stopped');
    PERFORM sys.t_fails(format('SELECT app.staff_temporary_password(%L, ''$argon2id$x'')', tmp), 'person_disabled');

    -- ---- The plan decides how many people. A stopped one frees the place.
    r := app.staff_reference_get() -> 'places';
    PERFORM sys.t_ok((r ->> 'used')::int = 4, 'who is stopped does not count: ' || r::text);
    PERFORM sys.t_staff_limit(a, 4);
    PERFORM sys.t_ok(app.staff_reference_get() #>> '{places,max}' = '4', 'the clinic''s own limit');
    PERFORM sys.t_fails(format('SELECT app.staff_save(NULL, NULL, %L, NULL)', person || jsonb_build_object('email', 'five@t004.test', 'branchIds', jsonb_build_array(ab))), 'plan_limit');
    PERFORM sys.t_fails(format('SELECT app.staff_enable(%L, 3, true)', tmp), 'plan_limit');
    PERFORM sys.t_staff_limit(a, 5);
    PERFORM app.staff_enable(tmp, 3, true);

    -- ---- Deleted: gone from the list, the address is free, the name stays.
    PERFORM sys.t_fails(format('SELECT app.staff_delete(%L, 1)', ao), 'own_access');
    PERFORM sys.t_fails(format('SELECT app.staff_delete(%L, 1)', tmp), 'version_conflict');
    PERFORM app.practitioner_save(tmp, NULL, prac);
    PERFORM app.staff_delete(tmp, 4);
    PERFORM sys.t_ok(NOT app.staff_list() @> jsonb_build_array(jsonb_build_object('id', tmp)) AND NOT app.practitioner_list() @> jsonb_build_array(jsonb_build_object('userId', tmp)), 'not in the lists');
    PERFORM sys.t_ok(sys.auth_password_get('staff', 'tmp@t004.test') IS NULL, 'cannot sign in');
    PERFORM sys.t_fails(format('SELECT app.staff_delete(%L, 5)', tmp), 'not_found');
    PERFORM sys.t_ok(app.staff_reference_get() #>> '{places,used}' = '4', 'the place is free');
    tmp := app.staff_save(NULL, NULL, person || jsonb_build_object('email', 'tmp@t004.test', 'branchIds', jsonb_build_array(ab)), sys.t_h('t2')) ->> 'id';
    PERFORM app.staff_delete(tmp, 1);
    PERFORM sys.t_fails(format('SELECT sys.auth_link_get(''staff'', %L)', sys.t_h('t2')), 'link_expired');

    -- ---- Modules of one person: the role brings them, the clinic takes one away or adds one.
    PERFORM sys.t_ok(sys.t_roles_open(), 'a role brings the module of each of its permissions');
    person := person || jsonb_build_object('roles', '["receptionist"]'::jsonb, 'branchIds', jsonb_build_array(ab));
    tmp := app.staff_save(NULL, NULL, person || '{"email":"mod@t004.test"}', sys.t_h('mod')) ->> 'id'; v := 1;
    PERFORM app.staff_save(tmp, v, person || '{"modules":[{"code":"billing","on":false},{"code":"stock","on":true},{"code":"patients","on":true}]}', NULL);
    r := (SELECT x -> 'modules' FROM jsonb_array_elements(app.staff_list()) x WHERE x ->> 'id' = tmp::text);
    PERFORM sys.t_ok(r = '[{"on": false, "code": "billing"}, {"on": true, "code": "stock"}]', 'only what differs from the role: ' || r::text);
    PERFORM sys.t_join(tmp); v := 2; -- joining is a change too
    PERFORM sys.t_as(a, tmp);
    r := app.tenant_get() #> '{user,permissions}';
    PERFORM sys.t_ok(r ? 'inventory.view' AND r ? 'patient.view' AND NOT r ? 'billing.view' AND NOT r ? 'billing.create' AND NOT r ? 'inventory.adjust', 'what the person may do: ' || r::text);
    PERFORM sys.t_ok(sys.t_agree(r), 'the menu and the functions agree');
    PERFORM sys.t_fails(format('SELECT app.staff_save(%L, %s, %L, NULL)', tmp, v + 1, person), 'permission_denied');
    PERFORM sys.t_as(a, ao);
    PERFORM sys.t_fails(format('SELECT app.staff_save(%L, %s, %L, NULL)', tmp, v + 1, person || '{"modules":[{"code":"patients","on":false}]}'), 'needs_patients');
    PERFORM sys.t_fails(format('SELECT app.staff_save(%L, %s, %L, NULL)', tmp, v + 1, person || '{"modules":[{"code":"magic","on":true}]}'), 'invalid_input');
    -- Saved without the modules: they stay. An accountant reads invoices without patients.
    PERFORM app.staff_save(tmp, v + 1, person, NULL);
    PERFORM sys.t_ok((SELECT jsonb_array_length(x -> 'modules') FROM jsonb_array_elements(app.staff_list()) x WHERE x ->> 'id' = tmp::text) = 2, 'kept');
    PERFORM app.staff_save(tmp, v + 2, person || '{"roles":["accountant"],"modules":[]}', NULL);
    -- A branch manager gives only what they have; what an owner gave stays.
    PERFORM app.staff_save(tmp, v + 3, person || '{"modules":[{"code":"payroll","on":true}]}', NULL);
    PERFORM sys.t_as(a, mgr);
    PERFORM sys.t_fails(format('SELECT app.staff_save(%L, %s, %L, NULL)', tmp, v + 4, person || '{"modules":[{"code":"visits","on":true}]}'), 'permission_denied');
    PERFORM app.staff_save(tmp, v + 4, person || '{"modules":[{"code":"payroll","on":true},{"code":"expenses","on":true}]}', NULL);
    PERFORM sys.t_as(a, ao);
    -- An owner is never locked out.
    PERFORM app.staff_save(ao, (SELECT (x ->> 'version')::int FROM jsonb_array_elements(app.staff_list()) x WHERE x ->> 'id' = ao::text), '{"fullName":"Owner","roles":["owner"],"branchIds":[],"modules":[{"code":"settings","on":false}]}', NULL);
    PERFORM sys.t_ok(app.tenant_get() #> '{user,permissions}' ? 'settings.manage', 'an owner keeps everything');

    -- ---- The currency: free to change until money is written down, then only with a second yes.
    r := app.settings_get();
    PERFORM sys.t_ok(r ->> 'currency' = 'USD' AND NOT (r ->> 'currencyInUse')::boolean, 'nothing recorded yet');
    v := app.currency_set((r ->> 'version')::int, 'INR', false);
    PERFORM sys.t_ok(app.tenant_get() ->> 'currency' = 'INR', 'changed');
    PERFORM sys.t_fails(format('SELECT app.currency_set(%s, ''EUR'', false)', v - 1), 'version_conflict');
    PERFORM sys.t_fails(format('SELECT app.currency_set(%s, ''Rupees'', false)', v), 'invalid_input');
    PERFORM sys.t_spend(a, ab, ao);
    PERFORM sys.t_fails(format('SELECT app.currency_set(%s, ''EUR'', false)', v), 'currency_in_use');
    v := app.currency_set(v, 'EUR', true);
    PERFORM sys.t_as(a, mgr);
    PERFORM sys.t_fails(format('SELECT app.currency_set(%s, ''USD'', true)', v), 'permission_denied');
    PERFORM sys.t_as(a, ao);

    -- ---- Leaving a branch ends the working hours there; archiving a branch too.
    PERFORM app.practitioner_save(doc, NULL, prac);
    r := (SELECT x FROM jsonb_array_elements(app.practitioner_list()) x WHERE x ->> 'userId' = doc::text);
    PERFORM app.schedule_set((r ->> 'id')::uuid, 1, ab2, '[{"weekday":2,"from":"09:00","to":"12:00"}]');
    PERFORM app.staff_save(doc, 1, person || jsonb_build_object('branchIds', jsonb_build_array(ab)), NULL);
    PERFORM sys.t_ok(app.schedule_get((r ->> 'id')::uuid) -> 'week' = '[]', 'no hours in a branch the person left');
    PERFORM app.branch_archive(ab2, 1);
    PERFORM sys.t_ok(jsonb_array_length(app.branch_list()) = 1 AND jsonb_array_length(app.schedule_get(a_prac) -> 'week') = 1, 'archived');

    r := app.setup_get();
    PERFORM sys.t_ok(r -> 'steps' = '{"profile":true,"hours":true,"practitioner":true,"schedule":true,"prices":true,"staff":true}', 'checklist ' || r::text);
    RAISE NOTICE 'ALL CHECKS PASSED';
END $$;
ROLLBACK;
