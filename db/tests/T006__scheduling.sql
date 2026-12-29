-- =============================================================================
-- Appointments, queue, recalls: each function with another clinic's ids and with a forged
-- context (T-6), then the rules: free times, double booking, series, moving, queue, reminders
-- and what the worker does. Rolls back.
-- =============================================================================
BEGIN;
INSERT INTO core.platform_admins (id, email, full_name, role, status) VALUES ('00000000-0000-7000-8000-0000000000f1', 'root@t006.test', 'Root', 'super_admin', 'active');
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
-- Moves an appointment in time, as if the clock had moved. And only this test's emails are due.
CREATE FUNCTION sys.t_shift(p_id uuid, p_start timestamptz, p_created timestamptz) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
    UPDATE sched.appointments SET starts_at = p_start, ends_at = p_start + (ends_at - starts_at), busy = tstzrange(p_start, p_start + (upper(busy) - lower(busy))), created_at = p_created WHERE id = p_id $$;
CREATE FUNCTION sys.t_only(p_tenant uuid) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
    UPDATE core.notifications SET next_try_at = now() + interval '1 day' WHERE tenant_id <> p_tenant;
    UPDATE core.mail_retries SET next_try_at = now() + interval '1 day';
    UPDATE core.outbox SET published_at = now() WHERE tenant_id <> p_tenant $$;
CREATE FUNCTION sys.t_due(p_tenant uuid, p_attempts int) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ UPDATE core.notifications SET next_try_at = now(), attempts = coalesce(p_attempts, attempts) WHERE tenant_id = p_tenant $$;
CREATE FUNCTION sys.t_kinds(p_appointment uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$ SELECT string_agg(kind || ':' || status, ' ' ORDER BY id) FROM core.notifications WHERE appointment_id = p_appointment $$;
CREATE FUNCTION sys.t_old_file(p_id uuid) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ UPDATE core.media_files SET created_at = now() - interval '2 days' WHERE id = p_id $$;

SET LOCAL ROLE rivecore_app;
DO $$
DECLARE
    base jsonb := '{"categories":["general_practice"],"planCode":"clinic","currency":"USD","theme":"teal","trialDays":14,"branchName":"Main","timezone":"UTC","ownerName":"Owner"}';
    a uuid; b uuid; ao uuid; bo uuid; ab uuid; bb uuid; desk uuid; doc uuid; r jsonb; s text; f text; v int; k uuid;
    mon date := date_trunc('week', current_date)::date + 14; today date := (now() AT TIME ZONE 'UTC')::date;
    svc jsonb := '{"name":"Check","category":"General","durationMin":30,"bufferMin":10,"price":"10","taxRateId":null,"portalBookable":true,"archived":false}';
    prac jsonb := '{"title":"Dr","registrationNo":"R1","portalVisible":true,"active":true,"specialties":[],"services":null}';
    pat jsonb := '{"fullName":"Maria Lopez","sex":"female","birthDate":"1990-05-01","phone":"+1 555 010 2030","email":"maria@example.test"}';
    a_prac uuid; a_prac2 uuid; a_svc uuid; a_room uuid; p1 uuid; p2 uuid; p3 uuid; b_prac uuid; b_svc uuid; b_room uuid; bp uuid; b_app uuid; b_ticket uuid; b_recall uuid;
    want jsonb; one uuid; two uuid; three uuid; ticket uuid; recall uuid; file uuid;
BEGIN
    PERFORM set_config('app.platform_admin_id', '00000000-0000-7000-8000-0000000000f1', true);
    a := plat.tenant_create(base || '{"name":"Alpha","slug":"t006-alpha","ownerEmail":"a@t006.test"}', sys.t_h('a')) ->> 'id';
    b := plat.tenant_create(base || '{"name":"Beta","slug":"t006-beta","ownerEmail":"b@t006.test"}', sys.t_h('b')) ->> 'id';
    ao := plat.tenant_get(a) -> 'owners' -> 0 ->> 'id'; bo := plat.tenant_get(b) -> 'owners' -> 0 ->> 'id';
    PERFORM sys.t_join(ao), sys.t_join(bo);
    PERFORM set_config('app.platform_admin_id', '', true);

    -- ---- Clinic B: the target.
    PERFORM sys.t_as(b, bo);
    bb := app.branch_list() -> 0 ->> 'id';
    b_svc := app.service_save(NULL, NULL, svc) ->> 'id'; b_prac := app.practitioner_save(bo, NULL, prac) ->> 'id';
    b_room := app.room_save(NULL, NULL, bb, '{"name":"R","kind":"consultation","archived":false}') ->> 'id';
    bp := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', bb)) ->> 'id';
    b_app := app.appointment_book(gen_random_uuid(), jsonb_build_object('branchId', bb, 'patientId', bp, 'practitionerId', b_prac, 'serviceId', b_svc, 'day', mon, 'time', '10:00', 'overbook', true));
    b_ticket := app.walk_in_create(gen_random_uuid(), jsonb_build_object('branchId', bb, 'patientId', bp)) ->> 'id';
    b_recall := app.recall_save(NULL, NULL, jsonb_build_object('branchId', bb, 'patientId', bp, 'reason', 'Cleaning', 'dueOn', mon)) ->> 'id';

    -- ---- Clinic A: opens Monday 9 to 12, the owner works 8 to 12 in a room.
    PERFORM sys.t_as(a, ao);
    ab := app.branch_list() -> 0 ->> 'id';
    PERFORM app.branch_hours_set(ab, 1, '[{"weekday":1,"from":"09:00","to":"12:00"}]', jsonb_build_array(jsonb_build_object('day', mon + 7, 'name', 'Holiday')));
    a_room := app.room_save(NULL, NULL, ab, '{"name":"Room 1","kind":"consultation","archived":false}') ->> 'id';
    a_svc := app.service_save(NULL, NULL, svc) ->> 'id'; r := app.practitioner_save(ao, NULL, prac); a_prac := r ->> 'id';
    PERFORM app.schedule_set(a_prac, (r ->> 'version')::int, ab, jsonb_build_array(jsonb_build_object('weekday', 1, 'from', '08:00', 'to', '12:00', 'roomId', a_room)));
    p1 := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', ab)) ->> 'id';
    p2 := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', ab, 'fullName', 'Bo Noble', 'phone', '99999999', 'email', NULL)) ->> 'id';
    p3 := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', ab, 'fullName', 'Cy Third', 'phone', '88888888')) ->> 'id';
    want := jsonb_build_object('branchId', ab, 'patientId', p1, 'practitionerId', a_prac, 'serviceId', a_svc, 'day', mon, 'time', '09:00');

    -- ---- With B's ids: not found, every time.
    FOREACH s IN ARRAY ARRAY[
        format('app.availability_get(%L, %L, NULL, %L, 1, NULL)', bb, b_svc, mon), format('app.calendar_get(%L, %L, 1)', bb, mon), format('app.appointment_get(%L)', b_app), format('app.patient_appointments_get(%L)', bp),
        format('app.appointment_book(gen_random_uuid(), %L)', want || jsonb_build_object('branchId', bb)), format('app.appointment_book(gen_random_uuid(), %L)', want || jsonb_build_object('patientId', bp)),
        format('app.appointment_book(gen_random_uuid(), %L)', want || jsonb_build_object('practitionerId', b_prac)), format('app.appointment_book(gen_random_uuid(), %L)', want || jsonb_build_object('roomId', b_room)),
        format('app.appointment_book(gen_random_uuid(), %L)', want || jsonb_build_object('recallId', b_recall)), format('app.appointment_reschedule(%L, 1, ''{}'')', b_app), format('app.appointment_confirm(%L)', b_app),
        format('app.appointment_cancel(%L, ''x'', true)', b_app), format('app.appointment_no_show(%L)', b_app), format('app.appointment_check_in(%L)', b_app), format('app.reminder_no_answer(%L)', b_app),
        format('app.walk_in_create(gen_random_uuid(), %L)', jsonb_build_object('branchId', bb, 'patientId', p1)), format('app.walk_in_create(gen_random_uuid(), %L)', jsonb_build_object('branchId', ab, 'patientId', bp)),
        format('app.walk_in_create(gen_random_uuid(), %L)', jsonb_build_object('branchId', ab, 'patientId', p1, 'serviceId', b_svc)), format('app.queue_get(%L)', bb), format('app.queue_call_next(%L, %L)', bb, b_prac),
        format('app.queue_call_next(%L, %L)', ab, b_prac), format('app.queue_update(%L, ''call'', NULL)', b_ticket), format('app.reminder_list(%L)', bb), format('app.recall_list(%L, 90, 0)', bb), format('app.dashboard_get(%L)', bb),
        format('app.recall_save(%L, 1, ''{"reason":"x","dueOn":"2030-01-01","status":"dismissed"}'')', b_recall), format('app.recall_save(NULL, NULL, %L)', jsonb_build_object('branchId', ab, 'patientId', bp, 'reason', 'x', 'dueOn', mon))]
    LOOP PERFORM sys.t_fails('SELECT ' || s, 'not_found'); END LOOP;
    PERFORM sys.t_fails(format('SELECT app.appointment_book(gen_random_uuid(), %L)', want || jsonb_build_object('serviceId', b_svc)), 'not_offered');
    -- A's user in B's clinic, then nobody at all.
    FOR f IN SELECT unnest(ARRAY[format('app.calendar_get(%L, %L, 1)', bb, mon), format('app.appointment_get(%L)', b_app), format('app.appointment_cancel(%L, ''x'', false)', b_app), format('app.queue_get(%L)', bb),
        format('app.queue_update(%L, ''call'', NULL)', b_ticket), format('app.dashboard_get(%L)', bb), format('app.recall_list(%L, 1, 0)', bb), format('app.patient_appointments_get(%L)', bp)])
    LOOP
        FOR s IN SELECT unnest(ARRAY[b::text, '']) LOOP
            PERFORM set_config('app.tenant_id', s, true);
            BEGIN EXECUTE 'SELECT ' || f; RAISE EXCEPTION 'FAIL: % answered in a forged context', f;
            EXCEPTION WHEN SQLSTATE 'RC401' OR SQLSTATE 'RC403' THEN NULL; END;
        END LOOP;
    END LOOP;
    PERFORM sys.t_as(a, ao);

    -- ---- Free times: opening hours, holiday, leave, extra session.
    r := app.availability_get(ab, a_svc, NULL, mon, 14, NULL);
    PERFORM sys.t_ok(jsonb_array_length(r) = 11 AND r #>> '{0,time}' = '09:00' AND r #>> '{10,time}' = '11:30' AND r #>> '{0,roomId}' = a_room::text, 'nine to half past eleven, not on the holiday: ' || r::text);
    PERFORM app.schedule_exception_add(a_prac, jsonb_build_object('kind', 'leave', 'firstDay', mon, 'lastDay', mon, 'from', '10:00', 'to', '11:00'));
    PERFORM app.schedule_exception_add(a_prac, jsonb_build_object('kind', 'extra', 'firstDay', mon + 7, 'lastDay', mon + 7, 'from', '20:00', 'to', '20:45', 'branchId', ab));
    r := app.availability_get(ab, a_svc, a_prac, mon, 14, NULL);
    PERFORM sys.t_ok((SELECT string_agg(x ->> 'time', ' ') FROM jsonb_array_elements(r) x) = '09:00 09:15 09:30 11:00 11:15 11:30 20:00 20:15', 'leave and extra session: ' || r::text);

    -- ---- Booking: once, in working hours, never twice.
    k := gen_random_uuid();
    one := app.appointment_book(k, want);
    PERFORM sys.t_ok(app.appointment_book(k, want) = one, 'the same request twice is one booking');
    r := app.appointment_get(one);
    PERFORM sys.t_ok(r ->> 'from' = '09:00' AND r ->> 'to' = '09:30' AND r ->> 'room' = 'Room 1' AND r ->> 'status' = 'booked' AND r #>> '{trail,0,kind}' = 'booked', 'booked: ' || r::text);
    r := app.availability_get(ab, a_svc, a_prac, mon, 1, NULL);
    PERFORM sys.t_ok(r #>> '{0,time}' = '11:00', 'the buffer is not offered: ' || r::text);
    PERFORM sys.t_ok(jsonb_array_length(app.availability_get(ab, a_svc, a_prac, mon, 1, one)) = 6, 'an appointment is not in its own way');
    PERFORM sys.t_fails(format('SELECT app.appointment_book(gen_random_uuid(), %L)', want || '{"time":"09:35"}'), 'slot_taken');
    PERFORM sys.t_fails(format('SELECT app.appointment_book(gen_random_uuid(), %L)', want || '{"time":"10:15"}'), 'outside_hours');
    PERFORM sys.t_fails(format('SELECT app.appointment_book(gen_random_uuid(), %L)', want || jsonb_build_object('day', today - 1, 'overbook', true)), 'in_past');
    r := app.calendar_get(ab, mon, 7);
    PERFORM sys.t_ok(jsonb_array_length(r -> 'appointments') = 1 AND jsonb_array_length(r -> 'working') = 2 AND r #>> '{me}' = a_prac::text AND r #>> '{practitioners,0,name}' = 'Dr Owner', 'calendar: ' || r::text);

    -- ---- Colleagues: reception may not double-book; a doctor may.
    desk := app.staff_save(NULL, NULL, jsonb_build_object('email', 'desk@t006.test', 'fullName', 'Desk', 'roles', '["receptionist"]'::jsonb, 'branchIds', jsonb_build_array(ab)), sys.t_h('k')) ->> 'id';
    doc := app.staff_save(NULL, NULL, jsonb_build_object('email', 'doc@t006.test', 'fullName', 'Doc', 'roles', '["doctor"]'::jsonb, 'branchIds', jsonb_build_array(ab)), sys.t_h('d')) ->> 'id';
    PERFORM sys.t_join(desk), sys.t_join(doc);
    a_prac2 := app.practitioner_save(doc, NULL, prac) ->> 'id';
    PERFORM sys.t_as(a, desk);
    PERFORM sys.t_fails(format('SELECT app.appointment_book(gen_random_uuid(), %L)', want || jsonb_build_object('patientId', p2, 'overbook', true)), 'permission_denied');
    PERFORM sys.t_fails(format('SELECT app.appointment_book(gen_random_uuid(), %L)', want || jsonb_build_object('practitionerId', a_prac2, 'roomId', a_room)), 'slot_taken'); -- the room
    PERFORM sys.t_as(a, ao);
    two := app.appointment_book(gen_random_uuid(), want || jsonb_build_object('patientId', p2, 'overbook', true));
    PERFORM sys.t_ok(app.appointment_get(two) ->> 'overbooked' = 'true', 'double-booked on purpose');
    PERFORM app.appointment_cancel(one, 'Moved away', false);
    PERFORM sys.t_fails(format('SELECT app.appointment_book(gen_random_uuid(), %L)', want), 'slot_taken'); -- the double-booked one still has the time
    PERFORM sys.t_fails(format('SELECT app.appointment_cancel(%L, ''Again'', false)', one), 'status_changed');
    PERFORM sys.t_fails(format('SELECT app.appointment_cancel(%L, '' '', false)', two), 'invalid_input');

    -- ---- Moving: keeps what is not named, checks the version and the time.
    v := app.appointment_get(two) ->> 'version';
    r := app.appointment_reschedule(two, v, '{"time":"11:00"}');
    PERFORM sys.t_fails(format('SELECT app.appointment_reschedule(%L, %s, ''{"time":"11:15"}'')', two, v), 'version_conflict');
    PERFORM sys.t_ok(app.appointment_get(two) ->> 'from' = '11:00' AND app.appointment_get(two) ->> 'overbooked' = 'false' AND app.appointment_get(two) #>> '{trail,1,kind}' = 'moved', 'moved, and no longer double');
    PERFORM sys.t_fails(format('SELECT app.appointment_reschedule(%L, %s, ''{"time":"13:00"}'')', two, r ->> 'version'), 'outside_hours');
    r := app.appointment_reschedule(two, (r ->> 'version')::int, '{"note":"Brings x-ray"}');
    PERFORM sys.t_ok(app.appointment_get(two) ->> 'note' = 'Brings x-ray' AND app.appointment_get(two) ->> 'from' = '11:00', 'only the note');
    PERFORM app.appointment_confirm(two);
    PERFORM sys.t_fails(format('SELECT app.appointment_no_show(%L)', two), 'too_early');
    PERFORM sys.t_fails(format('SELECT app.appointment_check_in(%L)', two), 'not_today');
    -- Whoever still has appointments cannot be taken away.
    PERFORM sys.t_fails(format('SELECT app.practitioner_save(%L, %s, %L)', ao, app.schedule_get(a_prac) ->> 'version', prac || '{"active":false}'), 'has_appointments');
    PERFORM sys.t_fails(format('SELECT app.room_save(%L, 1, %L, ''{"name":"Room 1","kind":"consultation","archived":true}'')', a_room, ab), 'in_use');

    -- ---- A series is all or nothing (the second week is a holiday).
    PERFORM sys.t_fails(format('SELECT app.appointment_book(gen_random_uuid(), %L)', want || '{"repeat":{"times":3,"everyWeeks":1}}'), 'outside_hours');
    PERFORM sys.t_ok(jsonb_array_length(app.calendar_get(ab, mon, 1) -> 'appointments') = 2, 'nothing was left behind');
    recall := app.recall_save(NULL, NULL, jsonb_build_object('branchId', ab, 'patientId', p1, 'practitionerId', a_prac, 'reason', 'Cleaning', 'dueOn', today)) ->> 'id';
    PERFORM sys.t_ok((app.recall_list(ab, 0, 0) -> 'rows') #>> '{0,id}' = recall::text, 'due today');
    one := app.appointment_book(gen_random_uuid(), want || jsonb_build_object('repeat', '{"times":3,"everyWeeks":2}'::jsonb, 'recallId', recall));
    PERFORM sys.t_ok(app.appointment_get(one) ->> 'laterInSeries' = '2' AND (app.recall_list(ab, 0, 0) -> 'rows') = '[]', 'three visits; the recall is done');
    r := app.patient_appointments_get(p1);
    PERFORM sys.t_ok(jsonb_array_length(r -> 'appointments') = 4 AND r #>> '{appointments,0,upcoming}' = 'true' AND app.patient_get(p1) #>> '{nextAppointment,time}' = '09:00', 'the patient''s appointments');
    PERFORM sys.t_only(a);
    r := NULL;
    FOR n IN 1 .. 9 LOOP r := sys.notification_claim(sys.t_h('link' || n)); EXIT WHEN r IS NULL OR jsonb_array_length(r -> 'times') = 3; END LOOP;
    PERFORM sys.t_ok(r ->> 'kind' = 'booked' AND r ->> 'to' = 'maria@example.test' AND r ->> 'confirm' = 'false' AND r::text !~ 'Lopez|Check|Dr', 'one email for the series, without names: ' || r::text);
    PERFORM sys.t_ok(app.appointment_cancel(one, 'Ill', true) = 3, 'all cancelled');
    PERFORM sys.t_ok((app.recall_list(ab, 0, 0) -> 'rows') #>> '{0,status}' = 'due', 'due again');
    PERFORM sys.t_due(a, NULL);
    FOR n IN 1 .. 9 LOOP r := sys.notification_claim(sys.t_h('again' || n)); EXIT WHEN r IS NULL OR (r ->> 'kind' = 'cancelled' AND jsonb_array_length(r -> 'times') = 3); END LOOP;
    PERFORM sys.t_ok(jsonb_array_length(r -> 'times') = 3 AND sys.t_kinds(one) = 'booked:skipped cancelled:queued', 'what is no longer true is not sent: ' || sys.t_kinds(one));
    PERFORM sys.notification_done((r ->> 'id')::uuid, true);
    PERFORM sys.t_ok(sys.t_kinds(one) = 'booked:skipped cancelled:sent', 'sent');
    v := (app.recall_list(ab, 0, 0) -> 'rows') #>> '{0,version}';
    PERFORM app.recall_save(recall, v, jsonb_build_object('reason', 'Cleaning', 'dueOn', today, 'status', 'contacted'));
    PERFORM sys.t_fails(format('SELECT app.recall_save(%L, %s, ''{"reason":"x","dueOn":"2030-01-01","status":"due"}'')', recall, v), 'version_conflict');

    -- ---- Today: check-in, tokens, queue.
    one := app.appointment_book(gen_random_uuid(), want || jsonb_build_object('day', today, 'time', '00:00', 'overbook', true));
    PERFORM app.appointment_no_show(one);
    r := app.appointment_check_in(one); ticket := r ->> 'id'; -- came after all
    PERFORM sys.t_ok(r ->> 'number' = '1' AND r ->> 'status' = 'waiting' AND app.appointment_get(one) ->> 'status' = 'checked_in', 'token 1');
    PERFORM sys.t_fails(format('SELECT app.appointment_check_in(%L)', one), 'status_changed');
    k := gen_random_uuid();
    r := app.walk_in_create(k, jsonb_build_object('branchId', ab, 'patientId', p2));
    PERFORM sys.t_ok(r ->> 'number' = '2' AND app.walk_in_create(k, jsonb_build_object('branchId', ab, 'patientId', p2)) ->> 'id' = r ->> 'id', 'a walk-in, once');
    PERFORM sys.t_fails(format('SELECT app.walk_in_create(gen_random_uuid(), %L)', jsonb_build_object('branchId', ab, 'patientId', p2)), 'already_waiting');
    PERFORM sys.t_ok(app.queue_call_next(ab, a_prac2) ->> 'number' = '2', 'number 1 waits for somebody else');
    PERFORM sys.t_ok(app.queue_call_next(ab, a_prac2) IS NULL, 'nobody else');
    PERFORM sys.t_ok(app.queue_call_next(ab, a_prac) ->> 'number' = '1', 'the owner''s patient');
    PERFORM app.queue_update(ticket, 'skip', NULL), app.queue_update(ticket, 'return', NULL);
    PERFORM sys.t_fails(format('SELECT app.queue_update(%L, ''done'', NULL)', ticket), 'status_changed');
    PERFORM sys.t_fails(format('SELECT app.queue_update(%L, ''nonsense'', NULL)', ticket), 'status_changed');
    PERFORM app.queue_update(ticket, 'undo', NULL);
    PERFORM sys.t_ok(app.appointment_get(one) ->> 'status' = 'booked' AND jsonb_array_length(app.queue_get(ab) -> 'tickets') = 1, 'the check-in was a mistake');
    r := app.appointment_check_in(one);
    PERFORM sys.t_ok(r ->> 'number' = '3', 'a number is never given twice');
    PERFORM app.queue_update((r ->> 'id')::uuid, 'start', NULL);
    r := app.dashboard_get(ab);
    PERFORM sys.t_ok(r ->> 'total' = '1' AND r ->> 'arrived' = '1' AND r ->> 'waiting' = '1' AND r ->> 'recallsDue' = '1', 'dashboard: ' || r::text);
    PERFORM app.queue_update((app.queue_get(ab) #>> '{tickets,1,id}')::uuid, 'done', NULL);
    PERFORM sys.t_ok(app.appointment_get(one) ->> 'status' = 'completed', 'the appointment follows its token');
    three := app.appointment_book(gen_random_uuid(), want || jsonb_build_object('day', today, 'time', '00:00', 'overbook', true, 'patientId', p3));
    PERFORM app.queue_update((app.appointment_check_in(three) ->> 'id')::uuid, 'leave', NULL);
    PERFORM sys.t_ok(app.appointment_get(three) ->> 'status' = 'cancelled' AND app.appointment_get(three) ->> 'cancelReason' ~ 'Left', 'left');

    -- ---- A restricted patient is a name and a number, also for the one who books.
    PERFORM app.patient_restrict(p2, (app.patient_get(p2) ->> 'version')::int, true, '{}');
    PERFORM sys.t_as(a, desk);
    r := app.appointment_get(two);
    PERFORM sys.t_ok(r #>> '{patient,fullName}' = 'Bo Noble' AND r #>> '{patient,phone}' IS NULL AND r ->> 'note' IS NULL, 'restricted: ' || r::text);
    PERFORM sys.t_fails(format('SELECT app.patient_appointments_get(%L)', p2), 'record_restricted');
    PERFORM sys.t_as(a, ao);
    PERFORM app.patient_restrict(p2, (app.patient_get(p2) ->> 'version')::int, false, '{}');

    -- ---- Merging takes appointments, tokens and recalls along; undoing brings them back.
    PERFORM app.patient_merge(p2, p3);
    PERFORM sys.t_ok(app.appointment_get(two) #>> '{patient,id}' = p3::text AND app.queue_get(ab)::text !~ p2::text, 'moved with the patient');
    PERFORM sys.t_fails(format('SELECT app.appointment_book(gen_random_uuid(), %L)', want || jsonb_build_object('patientId', p2)), 'patient_merged');
    PERFORM app.patient_unmerge(p2);
    PERFORM sys.t_ok(app.appointment_get(two) #>> '{patient,id}' = p2::text AND app.appointment_get(three) #>> '{patient,id}' = p3::text, 'and back');

    -- ---- Reminders: planned once; the link confirms, until the time changes.
    one := app.appointment_book(gen_random_uuid(), want || '{"time":"09:00"}');
    PERFORM sys.t_shift(one, now() + interval '20 hours', now() - interval '3 days'), sys.t_shift(two, now() + interval '30 hours', now() - interval '3 days');
    PERFORM sys.notifications_plan(), sys.notifications_plan();
    PERFORM sys.t_ok(sys.t_kinds(one) = 'booked:queued reminder:queued', 'one reminder: ' || sys.t_kinds(one));
    PERFORM sys.t_only(a), sys.t_due(a, NULL);
    FOR n IN 1 .. 9 LOOP r := sys.notification_claim(sys.t_h('go' || n)); s := 'go' || n; EXIT WHEN r IS NULL OR r ->> 'kind' = 'reminder'; END LOOP;
    PERFORM sys.t_ok(r ->> 'confirm' = 'true' AND sys.visit_link_get(sys.t_h(s)) ->> 'state' = 'open', 'the reminder has a link');
    PERFORM sys.t_ok(sys.visit_link_get(sys.t_h(s))::text !~ 'Lopez|Check|Dr', 'which names nobody');
    PERFORM sys.t_fails(format('SELECT sys.visit_link_confirm(%L)', sys.t_h('guess')), 'link_expired');
    PERFORM sys.t_ok(sys.visit_link_confirm(sys.t_h(s)) ->> 'state' = 'confirmed', 'the link confirms');
    PERFORM sys.t_ok( app.appointment_get(one) ->> 'status' = 'confirmed' AND app.appointment_get(one) #>> '{trail,1,via}' = 'link', 'confirmed');
    PERFORM sys.t_shift(one, now() + interval '22 hours', now() - interval '3 days');
    PERFORM sys.t_ok(sys.visit_link_get(sys.t_h(s)) ->> 'state' = 'changed', 'an old link says so');
    -- A reminder that fails five times: reception calls.
    three := app.appointment_book(gen_random_uuid(), want || jsonb_build_object('day', mon + 14, 'patientId', p3));
    PERFORM sys.t_shift(three, now() + interval '23 hours', now() - interval '3 days');
    PERFORM sys.notifications_plan(), sys.t_due(a, 4);
    FOR n IN 1 .. 9 LOOP r := sys.notification_claim(sys.t_h('fail' || n)); EXIT WHEN r IS NULL; PERFORM sys.notification_done((r ->> 'id')::uuid, false); END LOOP;
    PERFORM sys.t_ok(app.reminder_list(ab) @> jsonb_build_array(jsonb_build_object('id', three, 'emailFailed', true, 'calls', 0)), 'to call: ' || sys.t_kinds(three));
    PERFORM app.reminder_no_answer(three);
    PERFORM sys.t_ok(app.reminder_list(ab) @> jsonb_build_array(jsonb_build_object('id', three, 'calls', 1)), 'called once');

    -- ---- Worker: events once; yesterday's appointments; account emails; forgotten uploads.
    r := sys.outbox_take(1000);
    PERFORM sys.t_ok(r @> jsonb_build_array(jsonb_build_object('tenantId', a, 'branchId', ab, 'event', 'queue.changed')) AND r::text !~ 'Lopez|Noble|example.test' AND sys.outbox_take(1000) = '[]', 'events, once, without names');
    PERFORM sys.t_shift(three, now() - interval '30 hours', now() - interval '3 days');
    PERFORM sys.housekeeping();
    PERFORM sys.t_ok(app.appointment_get(three) ->> 'status' = 'booked', 'only where the clinic wants it');
    PERFORM app.settings_update((app.settings_get() ->> 'version')::int, 'booking', '{"noShow":true}');
    PERFORM sys.housekeeping();
    PERFORM sys.t_ok(app.appointment_get(three) ->> 'status' = 'no_show', 'did not come');
    k := gen_random_uuid();
    PERFORM sys.mail_retry_add(k, 'sealed', 30);
    PERFORM sys.t_ok(sys.mail_retry_claim() IS NULL, 'not at once');
    PERFORM sys.mail_retry_sent(k);
    file := gen_random_uuid(); PERFORM app.media_register(file, 'image/png', 10, sha256('x'));
    PERFORM sys.t_ok(NOT sys.unused_files_take(100) @> jsonb_build_array(jsonb_build_object('id', file)), 'uploaded just now');
    PERFORM sys.t_old_file(file);
    PERFORM sys.t_ok(sys.unused_files_take(100) @> jsonb_build_array(jsonb_build_object('tenantId', a, 'id', file)), 'forgotten since yesterday');
    RAISE NOTICE 'ALL CHECKS PASSED';
END $$;
ROLLBACK;
