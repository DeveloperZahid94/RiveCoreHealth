-- =============================================================================
-- Patient portal: each function with another clinic's ids and with a forged context (T-6),
-- then the rules of docs 5: holds, codes, linking, what is visible, changes. Rolls back.
-- =============================================================================
BEGIN;
INSERT INTO core.platform_admins (id, email, full_name, role, status) VALUES ('00000000-0000-7000-8000-0000000000fa', 'root@t011.test', 'Root', 'super_admin', 'active');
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
CREATE FUNCTION sys.t_join(p_user uuid) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ UPDATE core.users SET status = 'active' WHERE id = p_user $$;
CREATE FUNCTION sys.t_feature(p_tenant uuid, p_code text, p_on boolean) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
    INSERT INTO core.tenant_features (tenant_id, feature_code, enabled) VALUES (p_tenant, p_code, p_on) ON CONFLICT (tenant_id, feature_code) DO UPDATE SET enabled = p_on $$;
CREATE FUNCTION sys.t_direct(p_sql text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN EXECUTE p_sql; END $$;
CREATE FUNCTION sys.t_one(p_sql text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v text; BEGIN EXECUTE p_sql INTO v; RETURN v; END $$;
CREATE FUNCTION sys.t_file(p_tenant uuid, p_user uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid := gen_random_uuid(); BEGIN PERFORM sys.t_as(p_tenant, p_user); PERFORM app.media_register(v, 'image/png', 1000, sha256('x')); RETURN v; END $$;

-- A signed-in patient; p_minutes: how long ago they entered a code.
CREATE FUNCTION sys.t_pat(p_tenant uuid, p_account uuid, p_minutes int DEFAULT 0) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('app.tenant_id', p_tenant::text, true), set_config('app.user_id', '', true), set_config('app.patient_account_id', p_account::text, true), set_config('app.code_at', (now() - make_interval(mins => p_minutes))::text, true) $$;
CREATE FUNCTION sys.t_out() RETURNS void LANGUAGE sql AS $$
    SELECT set_config('app.tenant_id', '', true), set_config('app.user_id', '', true), set_config('app.patient_account_id', '', true), set_config('app.code_at', '', true) $$;
CREATE FUNCTION sys.t_staff(p_tenant uuid, p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT sys.t_out(); SELECT sys.t_as(p_tenant, p_user) $$;
-- Signs in with a code, like the API does; returns the account.
CREATE FUNCTION sys.t_code(p_slug text, p_email text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
    PERFORM sys.t_out();
    PERFORM sys.portal_code_request(p_slug, p_email, sys.t_h('123456'));
    r := sys.portal_code_verify(p_slug, p_email, sys.t_h('123456'), sha256(gen_random_uuid()::text::bytea), 'test');
    RETURN r ->> 'subjectId';
END $$;

SET LOCAL ROLE rivecore_app;
DO $$
DECLARE
    base jsonb := '{"categories":["dental"],"planCode":"multi_branch","currency":"USD","theme":"teal","trialDays":14,"branchName":"Main","timezone":"UTC","ownerName":"Owner"}';
    prac jsonb := '{"title":"Dr","registrationNo":"R1","portalVisible":true,"about":"Kind","active":true,"specialties":[],"services":null}';
    pat jsonb := '{"fullName":"Maria Lopez","sex":"female","birthDate":"1990-05-01","phone":"+1 555 010 2030","email":"maria@t011.test"}';
    open jsonb := '{"open":true,"approval":false,"prices":true,"noticeHours":0,"daysAhead":30,"cancelHours":24,"dailyLimit":1,"guardianAge":18,"policy":"Be on time"}';
    week jsonb := (SELECT jsonb_agg(jsonb_build_object('weekday', d, 'from', '09:00', 'to', '11:00')) FROM generate_series(1, 7) d);
    a uuid; b uuid; ao uuid; bo uuid; ab uuid; bb uuid; doc uuid; doc2 uuid; dp uuid; dp2 uuid; svc uuid; hidden uuid; r jsonb; w jsonb; x jsonb; s text; v int; d date := (now() AT TIME ZONE 'UTC')::date + 3; later timestamptz;
    maria uuid; ma uuid; anna uuid; kid uuid; kid2 uuid; ap uuid; ap2 uuid; k uuid := gen_random_uuid(); lk uuid; file uuid; docu uuid; visit uuid; rx uuid; inv uuid; plan uuid; rec uuid;
    b_account uuid; b_patient uuid; b_ap uuid; b_link uuid; b_docu uuid; b_svc uuid;
BEGIN
    PERFORM set_config('app.platform_admin_id', '00000000-0000-7000-8000-0000000000fa', true);
    a := plat.tenant_create(base || '{"name":"Alpha","slug":"t011-alpha","ownerEmail":"a@t011.test"}', sys.t_h('11a')) ->> 'id';
    b := plat.tenant_create(base || '{"name":"Beta","slug":"t011-beta","ownerEmail":"b@t011.test"}', sys.t_h('11b')) ->> 'id';
    ao := plat.tenant_get(a) -> 'owners' -> 0 ->> 'id'; bo := plat.tenant_get(b) -> 'owners' -> 0 ->> 'id';
    PERFORM sys.t_join(ao), sys.t_join(bo);
    PERFORM set_config('app.platform_admin_id', '', true);

    -- ---- Both clinics: one or two doctors, every morning from nine to eleven.
    PERFORM sys.t_as(b, bo);
    bb := app.branch_list() -> 0 ->> 'id';
    v := app.settings_update((app.settings_get() ->> 'version')::int, 'portal', open);
    doc := app.staff_save(NULL, NULL, jsonb_build_object('fullName', 'Bea', 'email', 'doc@b.t011.test', 'roles', '["doctor"]'::jsonb, 'branchIds', jsonb_build_array(bb)), sys.t_h('11bd')) ->> 'id';
    PERFORM sys.t_join(doc);
    r := app.practitioner_save(doc, NULL, prac);
    PERFORM app.schedule_set((r ->> 'id')::uuid, (r ->> 'version')::int, bb, week);
    SELECT e INTO r FROM jsonb_array_elements(app.service_list()) e WHERE e ->> 'name' = 'Filling';
    b_svc := r ->> 'id';
    PERFORM app.service_save(b_svc, (r ->> 'version')::int, r || '{"price":"80","portalBookable":true,"durationMin":30,"bufferMin":0,"archived":false}');

    PERFORM sys.t_as(a, ao);
    ab := app.branch_list() -> 0 ->> 'id';
    PERFORM sys.t_ok(sys.public_clinic_get('t011-alpha') IS NULL, 'closed until the clinic opens it');
    PERFORM sys.t_fails(format('SELECT sys.portal_code_request(%L, %L, %L)', 't011-alpha', 'x@t011.test', sys.t_h('1')), 'portal_closed');
    PERFORM sys.t_as(a, ao);
    v := app.settings_update((app.settings_get() ->> 'version')::int, 'portal', open);
    FOR s IN SELECT unnest(ARRAY['doc', 'doc2']) LOOP
        r := app.staff_save(NULL, NULL, jsonb_build_object('fullName', s, 'email', s || '@a.t011.test', 'roles', '["doctor"]'::jsonb, 'branchIds', jsonb_build_array(ab)), sys.t_h('11a' || s));
        PERFORM sys.t_join((r ->> 'id')::uuid);
        x := app.practitioner_save((r ->> 'id')::uuid, NULL, prac);
        PERFORM app.schedule_set((x ->> 'id')::uuid, (x ->> 'version')::int, ab, week);
        IF s = 'doc' THEN doc := r ->> 'id'; dp := x ->> 'id'; ELSE doc2 := r ->> 'id'; dp2 := x ->> 'id'; END IF;
    END LOOP;
    SELECT e INTO r FROM jsonb_array_elements(app.service_list()) e WHERE e ->> 'name' = 'Filling';
    svc := r ->> 'id';
    PERFORM app.service_save(svc, (r ->> 'version')::int, r || '{"price":"80","portalBookable":true,"durationMin":30,"bufferMin":0,"archived":false}');
    hidden := (SELECT e ->> 'id' FROM jsonb_array_elements(app.service_list()) e WHERE e ->> 'name' = 'Crown');
    maria := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', ab)) ->> 'id';
    file := sys.t_file(a, ao); PERFORM app.practitioner_photo_set(doc, file);
    PERFORM sys.t_ok(app.practitioner_photo_get(doc) ->> 'id' = file::text, 'the photo is there');

    -- ---- The public page shows what is public and nothing else.
    PERFORM sys.t_out();
    r := sys.public_clinic_get('t011-alpha');
    PERFORM sys.t_ok((r ->> 'booking')::boolean AND jsonb_array_length(r -> 'services') = 1 AND r #>> '{services,0,price}' = '80.00' AND jsonb_array_length(r -> 'practitioners') = 2, 'the public page');
    PERFORM sys.t_ok(r::text NOT LIKE '%@a.t011.test%' AND r::text NOT LIKE '%Crown%', 'no staff address, no hidden service');
    PERFORM sys.t_ok(sys.public_clinic_get('no-such-clinic') IS NULL, 'an unknown clinic');
    PERFORM sys.t_ok(sys.public_file_get('t011-alpha', dp) ->> 'id' = file::text AND sys.public_file_get('t011-beta', dp) IS NULL AND sys.public_file_get('t011-alpha', NULL) IS NULL, 'photos stay with their clinic');
    PERFORM sys.t_fails(format('SELECT sys.public_availability_get(%L, %L, %L, NULL, NULL, 7)', 't011-alpha', ab, hidden), 'not_found');
    PERFORM sys.t_fails(format('SELECT sys.public_availability_get(%L, %L, %L, NULL, NULL, 7)', 't011-alpha', bb, b_svc), 'not_found');
    r := sys.public_availability_get('t011-alpha', ab, svc, NULL, d, 1);
    PERFORM sys.t_ok(r #>> '{days,0,times,0}' = '09:00' AND jsonb_array_length(r #> '{days,0,times}') = 7, 'every quarter of an hour, once');

    -- ---- Holds (docs 5.3).
    x := jsonb_build_object('branchId', ab, 'serviceId', svc, 'practitionerId', NULL, 'day', d, 'time', '09:00');
    PERFORM sys.portal_hold_place('t011-alpha', NULL, sys.t_h('h1'), x);
    PERFORM sys.portal_hold_place('t011-alpha', NULL, sys.t_h('h2'), x);
    PERFORM sys.t_fails(format('SELECT sys.portal_hold_place(%L, NULL, %L, %L)', 't011-alpha', sys.t_h('h3'), x), 'slot_taken');
    PERFORM sys.t_ok(sys.public_availability_get('t011-alpha', ab, svc, NULL, d, 1) #>> '{days,0,times,0}' = '09:30', 'held times are not offered');
    PERFORM sys.portal_hold_release('t011-beta', sys.t_h('h2'));
    PERFORM sys.t_ok(sys.public_availability_get('t011-alpha', ab, svc, NULL, d, 1) #>> '{days,0,times,0}' = '09:30', 'another clinic cannot release it');
    PERFORM sys.portal_hold_release('t011-alpha', sys.t_h('h2'));
    PERFORM sys.t_ok(sys.public_availability_get('t011-alpha', ab, svc, NULL, d, 1) #>> '{days,0,times,0}' = '09:00', 'released is free');
    -- The same visitor chooses another time: the first is free again.
    PERFORM sys.portal_hold_place('t011-alpha', NULL, sys.t_h('h4'), x);
    PERFORM sys.portal_hold_place('t011-alpha', sys.t_h('h4'), sys.t_h('h5'), x || '{"time":"10:30"}');
    PERFORM sys.portal_hold_place('t011-alpha', NULL, sys.t_h('h6'), x);
    -- Over time: no longer in the way, for patients and for staff.
    PERFORM sys.t_direct('UPDATE sched.appointments SET hold_expires_at = now() - interval ''1 minute'' WHERE status = ''held''');
    PERFORM sys.t_ok(sys.public_availability_get('t011-alpha', ab, svc, NULL, d, 1) #>> '{days,0,times,0}' = '09:00', 'an old hold does not count');
    PERFORM sys.portal_hold_place('t011-alpha', NULL, sys.t_h('h7'), x || jsonb_build_object('practitionerId', dp));
    PERFORM sys.t_ok(sys.holds_release() > 0, 'the job gives the others back');

    -- ---- Codes (docs 5.5).
    PERFORM sys.portal_code_request('t011-alpha', 'maria@t011.test', sys.t_h('111111'));
    PERFORM sys.t_fails(format('SELECT sys.portal_code_request(%L, %L, %L)', 't011-alpha', 'maria@t011.test', sys.t_h('1')), 'code_too_soon');
    PERFORM sys.t_ok(sys.portal_code_verify('t011-beta', 'maria@t011.test', sys.t_h('111111'), sys.t_h('rb'), 'x') IS NULL, 'a code of another clinic');
    FOR v IN 1..5 LOOP PERFORM sys.t_ok(sys.portal_code_verify('t011-alpha', 'maria@t011.test', sys.t_h('0'), sys.t_h('r0'), 'x') IS NULL, 'a wrong code'); END LOOP;
    PERFORM sys.t_ok(sys.portal_code_verify('t011-alpha', 'maria@t011.test', sys.t_h('111111'), sys.t_h('r0'), 'x') IS NULL, 'five attempts, then a new code');
    PERFORM sys.t_direct('UPDATE auth.email_codes SET created_at = created_at - interval ''1 minute''');
    ma := sys.t_code('t011-alpha', 'maria@t011.test');
    PERFORM sys.t_ok(ma IS NOT NULL, 'the right code');
    PERFORM sys.t_ok(sys.portal_code_verify('t011-alpha', 'maria@t011.test', sys.t_h('123456'), sys.t_h('r1'), 'x') IS NULL, 'a code works once');
    r := sys.auth_session_list('patient', ma, gen_random_uuid());
    PERFORM sys.t_ok(sys.auth_session_active('patient', (r #>> '{0,id}')::uuid) AND NOT sys.auth_session_active('staff', (r #>> '{0,id}')::uuid), 'a session of its own realm');
    PERFORM sys.auth_sessions_end_all('patient', ma);
    PERFORM sys.t_ok(NOT sys.auth_session_active('patient', (r #>> '{0,id}')::uuid), 'signed out everywhere');

    -- ---- Whose record (docs 5.5).
    PERFORM sys.t_pat(a, ma);
    PERFORM sys.t_ok(portal.me_get() -> 'people' = '[]', 'nobody yet');
    PERFORM sys.t_ok(portal.person_add('{"relation":"self","fullName":"maria lopez","sex":"female","birthDate":"1990-05-01","phone":"+1 555 010 2030"}') = maria, 'email, name and birthday match: the same record');
    PERFORM sys.t_ok(portal.person_add('{"relation":"self","fullName":"Maria Lopez","sex":"female","birthDate":"1990-05-01","phone":"+1 555 010 2030"}') = maria, 'sent twice');
    PERFORM sys.t_fails('SELECT portal.person_add(''{"relation":"self","fullName":"Someone Else","sex":"female","birthDate":"1990-05-01","phone":"+1 555 010 2030"}'')', 'already_linked');
    kid := portal.person_add('{"relation":"child","fullName":"Leo Lopez","sex":"male","birthDate":"2020-01-01"}');
    kid2 := portal.person_add('{"relation":"child","fullName":"Old Lopez","sex":"male","birthDate":"1999-01-01"}');
    r := portal.me_get();
    PERFORM sys.t_ok(jsonb_array_length(r -> 'people') = 3 AND r #>> '{people,0,relation}' = 'self' AND NOT (r #>> '{people,1,verified}')::boolean AND (r #>> '{people,2,closed}')::boolean, 'the family');
    -- The same details with another address: a new record, marked for the desk, and not a word about it.
    PERFORM sys.t_direct('UPDATE auth.email_codes SET created_at = created_at - interval ''1 minute''');
    anna := sys.t_code('t011-alpha', 'thief@t011.test');
    PERFORM sys.t_pat(a, anna);
    PERFORM sys.t_ok(portal.person_add('{"relation":"self","fullName":"Maria Lopez","sex":"female","birthDate":"1990-05-01","phone":"+1 555 999 0000"}') <> maria, 'never somebody else''s record');
    PERFORM sys.t_ok(portal.person_add('{"relation":"child","fullName":"Leo Lopez","sex":"male","birthDate":"2020-01-01"}') <> kid, 'nor through "my child"');

    -- ---- Booking.
    PERFORM sys.t_fails(format('SELECT portal.booking_confirm(%L, %L, %L, NULL)', k, sys.t_h('h7'), maria), 'not_found');
    PERFORM sys.t_pat(a, ma);
    PERFORM sys.t_fails(format('SELECT portal.booking_confirm(%L, %L, %L, NULL)', k, sys.t_h('h5'), maria), 'hold_expired');
    PERFORM sys.t_fails(format('SELECT portal.booking_confirm(%L, %L, %L, NULL)', k, sys.t_h('h7'), kid2), 'not_found');
    r := portal.booking_confirm(k, sys.t_h('h7'), maria, 'Tooth hurts'); ap := r ->> 'id';
    PERFORM sys.t_ok(r ->> 'status' = 'booked' AND r ->> 'from' = '09:00' AND NOT (r ->> 'needsApproval')::boolean AND (r ->> 'canMove')::boolean, 'booked');
    PERFORM sys.t_ok(portal.booking_confirm(k, sys.t_h('h7'), maria, NULL) ->> 'id' = ap::text, 'the same key, the same booking');
    PERFORM sys.t_ok(sys.t_one(format('SELECT count(*) FROM core.notifications WHERE appointment_id = %L AND kind = ''booked''', ap)) = '1', 'one email');
    PERFORM sys.t_ok(sys.t_one(format('SELECT actor_type || via FROM core.audit_log l, sched.appointment_events e WHERE l.entity_id = %L AND e.appointment_id = l.entity_id AND l.action = ''appointment.booked''', ap)) = 'patientportal', 'written down as the patient''s');
    PERFORM sys.portal_hold_place('t011-alpha', NULL, sys.t_h('h8'), x || '{"time":"10:00"}');
    PERFORM sys.t_pat(a, ma);
    PERFORM sys.t_fails(format('SELECT portal.booking_confirm(%L, %L, %L, NULL)', gen_random_uuid(), sys.t_h('h8'), maria), 'daily_limit');
    ap2 := portal.booking_confirm(gen_random_uuid(), sys.t_h('h8'), kid, NULL) ->> 'id';
    PERFORM sys.t_ok(jsonb_array_length(portal.appointment_list()) = 2, 'my own and my child''s');

    -- ---- The clinic's own questions (docs 5.3): checked, and kept in the words of that day.
    PERFORM sys.t_staff(a, ao);
    PERFORM app.settings_update((app.settings_get() ->> 'version')::int, 'questions', '{"practitioner":true,"note":true,"steps":[{"title":"About you","questions":[{"id":"q1","label":"First visit?","kind":"yes_no","options":[],"required":true},{"id":"q2","label":"Which language?","kind":"choice","options":["English","Spanish"],"required":false}]}]}');
    PERFORM sys.t_out();
    PERFORM sys.t_ok(sys.public_clinic_get('t011-alpha') #>> '{questions,steps,0,questions,0,label}' = 'First visit?', 'the page asks them');
    PERFORM sys.portal_hold_place('t011-alpha', NULL, sys.t_h('hq'), x || jsonb_build_object('day', d + 6));
    PERFORM sys.t_pat(a, ma);
    PERFORM sys.t_fails(format('SELECT portal.booking_confirm(%L, %L, %L, NULL)', gen_random_uuid(), sys.t_h('hq'), maria), 'questions_changed');
    PERFORM sys.t_fails(format('SELECT portal.booking_confirm(%L, %L, %L, NULL, %L)', gen_random_uuid(), sys.t_h('hq'), maria, '{"q1":"Yes","q2":"Klingon"}'), 'questions_changed');
    visit := portal.booking_confirm(gen_random_uuid(), sys.t_h('hq'), maria, NULL, '{"q1":"Yes","q2":"Spanish","q9":"left out"}') ->> 'id';
    PERFORM sys.t_staff(a, ao);
    PERFORM sys.t_ok(app.appointment_get(visit) -> 'answers' = '[{"question":"First visit?","answer":"Yes"},{"question":"Which language?","answer":"Spanish"}]', 'staff read the answers');
    PERFORM sys.t_fails(format('SELECT app.settings_update((app.settings_get() ->> ''version'')::int, ''questions'', jsonb_build_object(''steps'', ''[]''::jsonb, ''service'', %L::uuid))', gen_random_uuid()), 'invalid_input');
    PERFORM app.settings_update((app.settings_get() ->> 'version')::int, 'questions', '{"practitioner":true,"note":true,"steps":[]}');
    PERFORM sys.t_ok(sys.public_clinic_get('t011-alpha') -> 'questions' @> '{"sex":true,"service":null,"words":{}}', 'nothing chosen: every question, in the words of the software');

    -- ---- Reviews (docs 5.12): only after a visit, on the website only when the clinic allows it.
    PERFORM sys.t_pat(a, ma);
    PERFORM sys.t_fails(format('SELECT portal.review_save(%L, %L)', visit, '{"stars":5,"showName":true}'), 'status_changed');
    PERFORM sys.t_direct(format('UPDATE sched.appointments SET status = ''completed'', starts_at = now() - interval ''2 days'', ends_at = now() - interval ''47 hours'', busy = tstzrange(now() - interval ''2 days'', now() - interval ''47 hours'') WHERE id = %L', visit));
    PERFORM portal.review_save(visit, '{"stars":5,"comment":" Very kind. ","showName":true}');
    PERFORM sys.t_ok((SELECT e -> 'review' ->> 'status' = 'waiting' AND (e ->> 'canReview')::boolean FROM jsonb_array_elements(portal.appointment_list()) e WHERE e ->> 'id' = visit::text), 'the patient sees that it waits');
    PERFORM sys.t_out();
    PERFORM sys.t_ok(sys.public_clinic_get('t011-alpha') -> 'reviews' = '{"count":0,"average":null,"items":[]}', 'nothing before the clinic said yes');
    PERFORM sys.t_staff(a, ao);
    w := app.review_list('waiting', 0);
    PERFORM sys.t_ok(w ->> 'total' = '1' AND w #>> '{rows,0,shownAs}' = 'Maria L.' AND w #>> '{rows,0,comment}' = 'Very kind.', 'waits for the clinic');
    file := (w #>> '{rows,0,id}')::uuid;
    PERFORM app.review_decide(file, (w #>> '{rows,0,version}')::int, true, 'Thank you!');
    PERFORM sys.t_fails(format('SELECT app.review_decide(%L, 1, false, NULL)', file), 'version_conflict');
    PERFORM sys.t_staff(b, bo);
    PERFORM sys.t_fails(format('SELECT app.review_decide(%L, 2, false, NULL)', file), 'not_found');
    PERFORM sys.t_ok(app.review_list(NULL, 0) ->> 'total' = '0', 'B sees no review of A');
    PERFORM sys.t_out();
    w := sys.public_clinic_get('t011-alpha') -> 'reviews';
    PERFORM sys.t_ok(w ->> 'count' = '1' AND w #>> '{items,0,name}' = 'Maria L.' AND w #>> '{items,0,reply}' = 'Thank you!' AND w::text NOT LIKE '%Lopez%', 'on the website, without the full name');
    PERFORM sys.t_ok(sys.public_clinic_get('t011-beta') #>> '{reviews,count}' = '0', 'and only on this one');
    PERFORM sys.t_pat(a, ma);
    PERFORM portal.review_save(visit, '{"stars":1,"comment":"Changed","showName":false}');
    PERFORM sys.t_out();
    PERFORM sys.t_ok(sys.public_clinic_get('t011-alpha') #>> '{reviews,count}' = '0', 'changed, it waits again');
    PERFORM sys.t_pat(a, ma);

    -- ---- Moving and cancelling (PP-5).
    PERFORM sys.t_ok(portal.move_times_get(ap, dp, d, 1) #>> '{days,0,times,0}' = '09:00', 'its own time does not stand in the way');
    PERFORM sys.t_fails(format('SELECT portal.appointment_move(%L, 99, %L)', ap, jsonb_build_object('day', d + 1, 'time', '09:15')), 'version_conflict');
    PERFORM sys.t_fails(format('SELECT portal.appointment_move(%L, %s, %L)', ap, r ->> 'version', jsonb_build_object('day', d + 1, 'time', '09:10')), 'slot_taken');
    r := portal.appointment_move(ap, (r ->> 'version')::int, jsonb_build_object('day', d + 1, 'time', '09:15'));
    PERFORM sys.t_ok(r ->> 'day' = (d + 1)::text AND r ->> 'from' = '09:15', 'moved');
    PERFORM sys.t_ok(portal.appointment_cancel(ap2, NULL) ->> 'status' = 'cancelled' AND portal.appointment_cancel(ap2, NULL) ->> 'status' = 'cancelled', 'cancelled, also twice');
    PERFORM sys.t_direct(format('UPDATE sched.appointments SET starts_at = now() + interval ''5 hours'', ends_at = now() + interval ''6 hours'', busy = tstzrange(now() + interval ''5 hours'', now() + interval ''6 hours'') WHERE id = %L', ap));
    PERFORM sys.t_fails(format('SELECT portal.appointment_cancel(%L, NULL)', ap), 'too_late');

    -- ---- The clinic answers first, if it wants to.
    PERFORM sys.t_staff(a, ao);
    v := app.settings_update((app.settings_get() ->> 'version')::int, 'portal', open || '{"approval":true}');
    PERFORM sys.t_out();
    PERFORM sys.portal_hold_place('t011-alpha', NULL, sys.t_h('h9'), x || jsonb_build_object('day', d + 5));
    PERFORM sys.t_pat(a, ma);
    r := portal.booking_confirm(gen_random_uuid(), sys.t_h('h9'), kid, NULL); ap2 := r ->> 'id';
    PERFORM sys.t_ok((r ->> 'needsApproval')::boolean, 'waits for an answer');
    PERFORM sys.t_staff(a, ao);
    r := app.portal_inbox_get(ab);
    PERFORM sys.t_ok(jsonb_array_length(r -> 'requests') = 1 AND r #>> '{requests,0,id}' = ap2::text, 'the request is in the list');
    PERFORM sys.t_ok(EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'people') e WHERE (e ->> 'needsReview')::boolean AND e -> 'similar' @> jsonb_build_array(jsonb_build_object('id', maria))), 'the look-alike is shown to staff');
    PERFORM app.appointment_approve(ap2);
    PERFORM sys.t_ok(app.portal_inbox_get(ab) -> 'requests' = '[]' AND NOT (app.appointment_get(ap2) ->> 'needsApproval')::boolean, 'answered');

    -- ---- Records (docs 5.6): a fresh code, a confirmed relationship, released on purpose.
    file := sys.t_file(a, ao);
    docu := app.document_add(maria, jsonb_build_object('fileId', file, 'category', 'lab_result', 'title', 'Blood', 'dated', d - 3));
    PERFORM sys.t_pat(a, ma);
    PERFORM sys.t_ok(portal.records_get(maria) -> 'documents' = '[]', 'not released yet');
    PERFORM sys.t_fails(format('SELECT portal.document_open(%L)', docu), 'not_found');
    PERFORM sys.t_fails(format('SELECT portal.records_get(%L)', kid), 'link_unverified');
    PERFORM sys.t_fails(format('SELECT portal.bills_get(%L)', kid), 'link_unverified');
    PERFORM sys.t_fails(format('SELECT portal.records_get(%L)', kid2), 'not_found');
    PERFORM sys.t_staff(a, doc);
    PERFORM app.document_release(docu, true);
    PERFORM sys.t_ok((app.document_list(maria) #>> '{0,released}')::boolean, 'staff see that it is visible');
    -- On this day at whatever time the test runs: five hours from now may be tomorrow.
    PERFORM sys.t_direct(format('UPDATE sched.appointments SET starts_at = d + interval ''12 hours'', ends_at = d + interval ''13 hours'', busy = tstzrange(d + interval ''12 hours'', d + interval ''13 hours'') FROM (SELECT date_trunc(''day'', now(), ''UTC'') AS d) x WHERE id = %L', ap));
    visit := app.encounter_start(jsonb_build_object('patientId', maria, 'branchId', ab));
    r := app.prescription_save(visit, NULL, jsonb_build_object('items', '[{"name":"Paracetamol 500 mg","dose":"1 tablet","route":"oral","frequency":"as_needed","durationDays":null,"quantity":"10"}]'::jsonb));
    rx := r ->> 'id'; v := (r ->> 'version')::int;
    PERFORM sys.t_pat(a, ma);
    PERFORM sys.t_ok(portal.records_get(maria) -> 'prescriptions' = '[]', 'a draft is not a prescription');
    PERFORM sys.t_fails(format('SELECT portal.prescription_get(%L)', rx), 'not_found');
    PERFORM sys.t_staff(a, doc);
    PERFORM app.prescription_issue(rx, v);
    PERFORM sys.t_pat(a, ma);
    PERFORM sys.t_ok(portal.records_get(maria) #>> '{prescriptions,0,items,0,name}' = 'Paracetamol 500 mg' AND portal.prescription_get(rx) #>> '{patient,fullName}' = 'Maria Lopez', 'the issued prescription');
    PERFORM sys.t_ok(portal.document_open(docu) ->> 'id' = file::text, 'the released document');
    -- What belongs to which visit: by the consultation, or by the day. Never through a cancelled visit, and for people who are not confirmed not even a number.
    PERFORM sys.t_ok(portal.records_get(maria) #>> '{documents,0,appointmentId}' = ap::text AND portal.records_get(maria) #>> '{prescriptions,0,appointmentId}' = ap::text, 'the visit of that day');
    PERFORM sys.t_ok((SELECT sum((e ->> 'files')::int) = 2 AND bool_or(e ->> 'id' = ap::text AND e ->> 'files' = '2') FROM jsonb_array_elements(portal.appointment_list()) e), 'the visit counts its files');
    PERFORM sys.t_direct(format('UPDATE patient.documents SET dated = dated - 1 WHERE id = %L', docu));
    PERFORM sys.t_ok(portal.records_get(maria) #> '{documents,0,appointmentId}' = 'null', 'no appointment on that day');
    PERFORM sys.t_direct(format('UPDATE patient.documents SET encounter_id = %L WHERE id = %L', visit, docu));
    PERFORM sys.t_ok(portal.records_get(maria) #>> '{documents,0,appointmentId}' = ap::text, 'the day of the consultation counts, not that of the file');
    PERFORM sys.t_direct(format('UPDATE sched.appointments SET status = ''cancelled'' WHERE id = %L', ap));
    PERFORM sys.t_ok(portal.records_get(maria) #> '{documents,0,appointmentId}' = 'null', 'a cancelled visit has none');
    PERFORM sys.t_direct(format('UPDATE sched.appointments SET status = ''booked'' WHERE id = %L', ap));
    PERFORM sys.t_direct(format('UPDATE patient.documents SET encounter_id = NULL, dated = dated + 1 WHERE id = %L', docu));
    PERFORM sys.t_direct(format('UPDATE patient.portal_links SET verified_at = NULL WHERE patient_id = %L', maria));
    PERFORM sys.t_ok((SELECT sum((e ->> 'files')::int) = 0 FROM jsonb_array_elements(portal.appointment_list()) e), 'not confirmed: not even how many');
    PERFORM sys.t_direct(format('UPDATE patient.portal_links SET verified_at = now() WHERE patient_id = %L', maria));
    PERFORM sys.t_pat(a, ma, 31);
    PERFORM sys.t_fails(format('SELECT portal.records_get(%L)', maria), 'code_needed');
    PERFORM sys.t_fails(format('SELECT portal.document_open(%L)', docu), 'code_needed');
    PERFORM sys.t_fails(format('SELECT portal.prescription_get(%L)', rx), 'code_needed');

    -- ---- Money and estimates.
    PERFORM sys.t_staff(a, doc);
    r := app.treatment_plan_save(NULL, NULL, gen_random_uuid(), jsonb_build_object('patientId', maria, 'branchId', ab, 'name', 'Plan', 'items', jsonb_build_array(jsonb_build_object('phase', 1, 'serviceId', svc, 'tooth', 16, 'surfaces', '["O"]'::jsonb, 'price', '80'))));
    plan := r ->> 'id';
    PERFORM sys.t_pat(a, ma);
    PERFORM sys.t_ok(portal.bills_get(maria) -> 'plans' = '[]', 'a draft plan is not shown');
    PERFORM sys.t_fails(format('SELECT portal.plan_accept(%L, 1)', plan), 'not_found');
    PERFORM sys.t_staff(a, doc);
    PERFORM app.treatment_plan_move(plan, (r ->> 'version')::int, 'present', '{}');
    PERFORM sys.t_pat(a, ma, 31);
    r := portal.bills_get(maria);
    PERFORM sys.t_ok(r #>> '{plans,0,total}' = '80.00' AND r ->> 'balance' = '0.00', 'the estimate, without a new code');
    PERFORM sys.t_fails(format('SELECT portal.plan_accept(%L, %s)', plan, r #>> '{plans,0,version}'), 'code_needed');
    PERFORM sys.t_pat(a, ma);
    PERFORM portal.plan_accept(plan, (r #>> '{plans,0,version}')::int);
    PERFORM portal.plan_accept(plan, 1);
    PERFORM sys.t_ok(portal.bills_get(maria) #>> '{plans,0,status}' = 'accepted', 'accepted');
    PERFORM sys.t_staff(a, ao);
    r := app.invoice_save(NULL, NULL, gen_random_uuid(), jsonb_build_object('branchId', ab, 'patientId', maria, 'items', jsonb_build_array(jsonb_build_object('serviceId', svc, 'name', 'Filling', 'quantity', '1', 'unitPrice', '80'))));
    inv := r ->> 'id';
    PERFORM sys.t_pat(a, ma);
    PERFORM sys.t_fails(format('SELECT portal.invoice_get(%L)', inv), 'not_found');
    PERFORM sys.t_staff(a, ao);
    PERFORM app.invoice_issue(inv, (r ->> 'version')::int);
    PERFORM sys.t_pat(a, ma);
    PERFORM sys.t_ok(portal.invoice_get(inv) ->> 'due' = '80.00' AND portal.bills_get(maria) ->> 'balance' = '80.00', 'the issued invoice');

    -- ---- Contact details, preferences and the emails they stop.
    PERFORM portal.me_update('{"phone":"+1 555 010 9999","address":"New Street 1","wantsReminders":false,"wantsRecalls":true}');
    PERFORM sys.t_staff(a, ao);
    PERFORM sys.t_ok(app.patient_get(maria) ->> 'phone' = '+1 555 010 9999', 'the clinic sees the new number');
    r := app.patient_portal_get(maria);
    PERFORM sys.t_ok(r #>> '{links,0,email}' = 'maria@t011.test' AND NOT (r ->> 'wantsReminders')::boolean, 'who sees the record');
    v := app.settings_update((app.settings_get() ->> 'version')::int, 'booking', '{"slotMinutes":15,"reminderHours":[24],"emails":true,"recallEmails":true,"daySheet":false,"noShow":false}');
    PERFORM sys.t_direct(format('UPDATE sched.appointments SET status = ''cancelled'' WHERE patient_id = %L', maria));
    PERFORM sys.t_direct(format('UPDATE core.branches SET timezone = (SELECT name FROM pg_timezone_names WHERE (now() AT TIME ZONE name)::time BETWEEN ''10:00'' AND ''13:00'' AND name LIKE ''Etc/%%'' LIMIT 1) WHERE id = %L', ab));
    rec := app.recall_save(NULL, NULL, jsonb_build_object('branchId', ab, 'patientId', maria, 'reason', 'Check-up', 'dueOn', d)) ->> 'id';
    PERFORM sys.t_out();
    PERFORM sys.notifications_plan(), sys.notifications_plan();
    PERFORM sys.t_ok(sys.t_one(format('SELECT count(*) FROM core.notifications WHERE recall_id = %L', rec)) = '1', 'one recall email');
    PERFORM sys.t_direct('UPDATE core.notifications SET status = ''skipped'', finished_at = now() WHERE kind <> ''recall'' AND status = ''queued''');
    LOOP r := sys.notification_claim(sys.t_h('stop')); EXIT WHEN r IS NULL OR r ->> 'to' = 'maria@t011.test'; PERFORM sys.notification_done((r ->> 'id')::uuid, false); END LOOP;
    PERFORM sys.t_ok(r ->> 'kind' = 'recall' AND r ->> 'portal' = 't011-alpha' AND r::text NOT LIKE '%Check-up%', 'without saying what for');
    PERFORM sys.t_ok(NOT (sys.recall_link_get(sys.t_h('stop')) ->> 'stopped')::boolean AND (sys.recall_link_stop(sys.t_h('stop')) ->> 'stopped')::boolean, 'no more of these');
    PERFORM sys.t_fails(format('SELECT sys.recall_link_get(%L)', sys.t_h('nothing')), 'link_expired');

    -- ---- Staff: links, merging, the screen.
    PERFORM sys.t_staff(a, ao);
    lk := (SELECT e ->> 'id' FROM jsonb_array_elements(app.portal_inbox_get(ab) -> 'people') e WHERE e #>> '{patient,id}' = kid::text);
    PERFORM app.portal_link_update(lk, 'confirm');
    PERFORM sys.t_pat(a, ma);
    PERFORM sys.t_ok(portal.records_get(kid) -> 'prescriptions' = '[]', 'open after the clinic confirmed');
    PERFORM sys.t_staff(a, ao);
    lk := (SELECT e ->> 'id' FROM jsonb_array_elements(app.portal_inbox_get(ab) -> 'people') e WHERE e ->> 'email' = 'thief@t011.test' AND e ->> 'relation' = 'self');
    PERFORM app.portal_link_update(lk, 'end');
    PERFORM sys.t_pat(a, anna);
    PERFORM sys.t_ok(jsonb_array_length(portal.me_get() -> 'people') = 1, 'ended');
    -- A look-alike that staff join with the real record gets nothing from it until they confirm the person.
    anna := sys.t_code('t011-alpha', 'thief2@t011.test');
    PERFORM sys.t_pat(a, anna);
    rec := portal.person_add('{"relation":"self","fullName":"Maria Lopez","sex":"female","birthDate":"1990-05-01","phone":"+1 555 999 0001"}');
    PERFORM sys.t_ok(rec <> maria AND portal.records_get(rec) IS NOT NULL, 'their own, empty record');
    PERFORM sys.t_staff(a, ao); PERFORM app.patient_merge(rec, maria);
    PERFORM sys.t_pat(a, anna); PERFORM sys.t_fails(format('SELECT portal.records_get(%L)', maria), 'link_unverified');
    PERFORM sys.t_pat(a, ma); PERFORM sys.t_ok(portal.records_get(maria) IS NOT NULL, 'Maria keeps hers');
    PERFORM sys.t_staff(a, ao);
    PERFORM sys.t_ok(app.portal_inbox_get(ab) -> 'people' @> '[{"email":"thief2@t011.test","verified":false}]', 'the desk is asked');
    PERFORM app.patient_unmerge(rec);
    PERFORM sys.t_pat(a, anna); PERFORM sys.t_ok(portal.records_get(rec) IS NOT NULL, 'theirs again');
    PERFORM sys.t_staff(a, ao);
    -- A child's record with the parent's email is not the parent's own.
    rec := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', ab, 'fullName', 'Mia Moss', 'birthDate', '2020-02-02', 'phone', '+1 555 888 0001', 'email', 'mum@t011.test')) ->> 'id';
    PERFORM sys.t_pat(a, sys.t_code('t011-alpha', 'mum@t011.test'));
    PERFORM sys.t_ok(portal.person_add('{"relation":"self","fullName":"Mia Moss","sex":"female","birthDate":"2020-02-02","phone":"+1 555 999 0002"}') <> rec, 'not a child as "me"');
    -- What staff closed for an account does not open again by asking.
    PERFORM sys.t_staff(a, ao);
    rec := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', ab, 'fullName', 'Gina Gone', 'birthDate', '1980-02-02', 'phone', '+1 555 888 0002', 'email', 'gina@t011.test')) ->> 'id';
    anna := sys.t_code('t011-alpha', 'gina@t011.test');
    PERFORM sys.t_pat(a, anna);
    x := '{"relation":"self","fullName":"Gina Gone","sex":"female","birthDate":"1980-02-02","phone":"+1 555 999 0003"}';
    PERFORM sys.t_ok(portal.person_add(x) = rec, 'her own');
    PERFORM sys.t_staff(a, ao); PERFORM app.portal_link_update((app.patient_portal_get(rec) #>> '{links,0,id}')::uuid, 'end');
    PERFORM sys.t_pat(a, anna); PERFORM sys.t_ok(portal.person_add(x) <> rec, 'closed stays closed');
    -- Asking for another code does not cancel the one before; using one ends both.
    PERFORM sys.t_out();
    PERFORM sys.portal_code_request('t011-alpha', 'two@t011.test', sys.t_h('111111'));
    PERFORM sys.t_direct('UPDATE auth.email_codes SET created_at = created_at - interval ''1 minute''');
    PERFORM sys.portal_code_request('t011-alpha', 'two@t011.test', sys.t_h('222222'));
    PERFORM sys.t_ok(sys.portal_code_verify('t011-alpha', 'two@t011.test', sys.t_h('111111'), sys.t_h('two1'), 'x') IS NOT NULL AND sys.portal_code_verify('t011-alpha', 'two@t011.test', sys.t_h('222222'), sys.t_h('two2'), 'x') IS NULL, 'either code, once');
    PERFORM sys.t_staff(a, ao);
    kid2 := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', ab, 'fullName', 'Leo L', 'birthDate', '2020-01-01', 'phone', '+1 555 777 7777', 'email', NULL)) ->> 'id';
    PERFORM app.patient_merge(kid, kid2);
    PERFORM sys.t_pat(a, ma);
    PERFORM sys.t_ok(portal.records_get(kid2) IS NOT NULL, 'the account follows a merge');
    PERFORM sys.t_staff(a, ao);
    PERFORM app.patient_unmerge(kid);
    PERFORM sys.t_pat(a, ma);
    PERFORM sys.t_fails(format('SELECT portal.records_get(%L)', kid2), 'not_found');
    PERFORM sys.t_staff(a, ao);
    PERFORM app.queue_screen_set(ab, sys.t_h('screen'));
    PERFORM app.walk_in_create(gen_random_uuid(), jsonb_build_object('branchId', ab, 'patientId', maria));
    PERFORM app.queue_call_next(ab, dp);
    PERFORM sys.t_ok(sys.queue_screen_get(sys.t_h('screen')) #>> '{called,0,number}' = '1' AND sys.queue_screen_get(sys.t_h('screen'))::text NOT LIKE '%Maria%', 'numbers, no names');
    PERFORM app.queue_screen_set(ab, NULL);
    PERFORM sys.t_fails(format('SELECT sys.queue_screen_get(%L)', sys.t_h('screen')), 'link_expired');

    -- ---- Across clinics (T-6). An account of B with a patient, an appointment and a document.
    b_account := sys.t_code('t011-beta', 'maria@t011.test');
    PERFORM sys.t_ok(b_account <> ma, 'one account for each clinic');
    PERFORM sys.t_pat(b, b_account);
    b_patient := portal.person_add('{"relation":"self","fullName":"Maria Lopez","sex":"female","birthDate":"1990-05-01","phone":"+1 555 010 2030"}');
    PERFORM sys.t_ok(portal.appointment_list() = '[]', 'B knows nothing of A');
    PERFORM sys.portal_hold_place('t011-beta', NULL, sys.t_h('hb'), jsonb_build_object('branchId', bb, 'serviceId', b_svc, 'day', d, 'time', '09:00'));
    PERFORM sys.t_pat(a, ma);
    PERFORM sys.t_fails(format('SELECT portal.booking_confirm(%L, %L, %L, NULL)', gen_random_uuid(), sys.t_h('hb'), kid), 'hold_expired');
    PERFORM sys.t_pat(b, b_account);
    b_ap := portal.booking_confirm(gen_random_uuid(), sys.t_h('hb'), b_patient, NULL) ->> 'id';
    PERFORM sys.t_staff(b, bo);
    file := sys.t_file(b, bo);
    b_docu := app.document_add(b_patient, jsonb_build_object('fileId', file, 'category', 'other', 'title', 'B', 'dated', d - 3));
    b_link := app.patient_portal_get(b_patient) #>> '{links,0,id}';
    PERFORM sys.t_pat(b, b_account);
    FOREACH s IN ARRAY ARRAY[
        format('portal.booking_confirm(%L, %L, %L, NULL)', gen_random_uuid(), sys.t_h('x'), maria), format('portal.appointment_cancel(%L, NULL)', ap), format('portal.move_times_get(%L, NULL, NULL, 7)', ap),
        format('portal.appointment_move(%L, 1, %L)', ap, '{"day":"2030-01-01","time":"09:00"}'), format('portal.records_get(%L)', maria), format('portal.prescription_get(%L)', rx), format('portal.document_open(%L)', docu),
        format('portal.bills_get(%L)', maria), format('portal.invoice_get(%L)', inv), format('portal.plan_accept(%L, 1)', plan), format('portal.review_save(%L, %L)', visit, '{"stars":1,"showName":false}')] LOOP
        PERFORM sys.t_fails('SELECT ' || s, 'not_found');
    END LOOP;
    PERFORM sys.t_staff(a, ao);
    FOREACH s IN ARRAY ARRAY[format('app.appointment_approve(%L)', b_ap), format('app.portal_link_update(%L, ''end'')', b_link), format('app.patient_portal_get(%L)', b_patient), format('app.document_release(%L, true)', b_docu)] LOOP
        PERFORM sys.t_fails('SELECT ' || s, 'not_found');
    END LOOP;
    SELECT count(*) INTO v FROM (SELECT 1) one WHERE app.practitioner_photo_get(bo) IS NULL;
    PERFORM sys.t_ok(v = 1, 'no photo of B');
    -- A forged context: an account of B in clinic A; a user where a patient belongs; nobody.
    FOREACH s IN ARRAY ARRAY['portal.me_get()', 'portal.appointment_list()', 'portal.me_update(''{}'')', 'portal.person_add(''{}'')', format('portal.records_get(%L)', maria)] LOOP
        PERFORM sys.t_pat(a, b_account); PERFORM sys.t_fails('SELECT ' || s, 'session_ended');
        PERFORM sys.t_staff(a, ao); PERFORM sys.t_fails('SELECT ' || s, 'session_ended');
        PERFORM sys.t_out(); PERFORM sys.t_fails('SELECT ' || s, 'session_ended');
    END LOOP;
    PERFORM sys.t_pat(a, ma);
    FOREACH s IN ARRAY ARRAY[format('app.portal_inbox_get(%L)', ab), format('app.patient_get(%L)', maria), format('app.document_release(%L, true)', docu)] LOOP
        PERFORM sys.t_fails('SELECT ' || s, 'session_ended');
    END LOOP;
    PERFORM sys.t_staff(b, bo);
    BEGIN PERFORM app.portal_inbox_get(ab); RAISE EXCEPTION 'FAIL: inbox of A'; EXCEPTION WHEN SQLSTATE 'RC403' OR SQLSTATE 'RC404' THEN NULL; END;
    BEGIN PERFORM app.queue_screen_set(ab, NULL); RAISE EXCEPTION 'FAIL: screen of A'; EXCEPTION WHEN SQLSTATE 'RC403' OR SQLSTATE 'RC404' THEN NULL; END;
    BEGIN PERFORM app.practitioner_photo_set(doc, NULL); RAISE EXCEPTION 'FAIL: photo of A'; EXCEPTION WHEN SQLSTATE 'RC403' OR SQLSTATE 'RC404' THEN NULL; END;

    -- ---- Closed again: everything stops at once.
    PERFORM sys.t_feature(a, 'portal', false);
    PERFORM sys.t_pat(a, ma);
    PERFORM sys.t_fails('SELECT portal.me_get()', 'portal_closed');
    PERFORM sys.t_staff(a, ao);
    PERFORM sys.t_fails(format('SELECT app.portal_inbox_get(%L)', ab), 'feature_disabled');
    PERFORM sys.t_out();
    PERFORM sys.t_ok(sys.public_clinic_get('t011-alpha') IS NULL, 'and the page is gone');
    PERFORM sys.housekeeping();
    RAISE NOTICE 'ALL CHECKS PASSED';
END $$;
ROLLBACK;
