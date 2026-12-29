-- =============================================================================
-- Email and WhatsApp service of a clinic, who hears what by which way, and staff sign-in with a
-- code by email (docs 2.12, 5.3, 6.2). Rolls back.
-- =============================================================================
BEGIN;
INSERT INTO core.platform_admins (id, email, full_name, role, status) VALUES
    ('00000000-0000-7000-8000-00000000017a', 'root@t017.test', 'Rita Root', 'super_admin', 'active'), ('00000000-0000-7000-8000-00000000017b', 'help@t017.test', 'Hugo Help', 'support', 'active');
INSERT INTO auth.accounts (admin_id) VALUES ('00000000-0000-7000-8000-00000000017a'), ('00000000-0000-7000-8000-00000000017b');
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
CREATE FUNCTION sys.t_ok(p boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF p IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', p_what; END IF; END $$;
CREATE FUNCTION sys.t_is(p_got text, p_want text, p_what text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL: %: got %, expected %', p_what, p_got, p_want; END IF; END $$;
CREATE FUNCTION sys.t_as(p_tenant uuid, p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('app.tenant_id', coalesce(p_tenant::text, ''), true), set_config('app.user_id', coalesce(p_user::text, ''), true), set_config('app.platform_admin_id', '', true) $$;
CREATE FUNCTION sys.t_admin(p_end text) RETURNS void LANGUAGE sql AS $$ SELECT sys.t_as(NULL, NULL); SELECT set_config('app.platform_admin_id', '00000000-0000-7000-8000-00000000017' || p_end, true) $$;
CREATE FUNCTION sys.t_direct(p_sql text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN EXECUTE p_sql; END $$;
CREATE FUNCTION sys.t_one(p_sql text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v text; BEGIN EXECUTE p_sql INTO v; RETURN v; END $$;
-- What is in the queue for this kind, as "channel channel"; and empties it.
CREATE FUNCTION sys.t_ways(p_tenant uuid, p_kind text) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
    SELECT coalesce(string_agg(channel, ' ' ORDER BY channel), '') FROM core.notifications WHERE tenant_id = p_tenant AND kind = p_kind AND status = 'queued' $$;
CREATE FUNCTION sys.t_only(p_tenant uuid, p_kind text) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
    UPDATE core.notifications SET next_try_at = CASE WHEN tenant_id = p_tenant AND kind = p_kind THEN now() - interval '1 year' ELSE now() + interval '1 day' END WHERE status = 'queued' $$;
SET LOCAL ROLE rivecore_app;

DO $$
DECLARE
    base jsonb := '{"planCode":"clinic","currency":"USD","locale":"en-US","theme":"teal","categories":["general_practice"],"branchName":"Main","timezone":"UTC","ownerName":"Olive Owner","slug":"t017-alpha","name":"Alpha","ownerEmail":"olive@t017.test"}';
    a uuid; b uuid; ao uuid; branch uuid; prac uuid; svc uuid; p uuid; quiet uuid; one uuid; two uuid; r jsonb; v uuid; today date := current_date; mon date; n int;
    mail jsonb := '{"provider":"brevo","enabled":true,"signInCodes":true,"config":{"fromEmail":"hello@alpha.test"}}';
    wa jsonb := '{"provider":"meta","enabled":true,"config":{"country":"1","sender":"12345","templates":{"booked":{"name":"a","language":"en"},"confirmed":{"name":"b","language":"en"},"cancelled":{"name":"c","language":"en"},"reminder":{"name":"d","language":"en"}}}}';
    hash bytea := sha256('code'); wrong bytea := sha256('wrong');
BEGIN
    PERFORM sys.t_admin('a');
    a := plat.tenant_create(base, sha256('a')) ->> 'id';
    b := plat.tenant_create(base || '{"slug":"t017-beta","name":"Beta","ownerEmail":"boris@t017.test"}', sha256('b')) ->> 'id';
    ao := sys.t_one(format('SELECT id FROM core.users WHERE tenant_id = %L', a));
    PERFORM sys.t_direct(format('UPDATE core.users SET status = ''active'' WHERE tenant_id IN (%L, %L)', a, b));

    -- ---- The settings: seen by the platform team, changed by a super admin, without the key ----------------------
    r := plat.channels_get(a);
    PERFORM sys.t_ok(r #>> '{email,provider}' = 'platform' AND (r #>> '{email,enabled}')::boolean AND NOT (r #>> '{whatsapp,enabled}')::boolean AND r #>> '{email,version}' IS NULL, 'before anybody set anything: ' || r::text);
    PERFORM sys.t_ok(sys.channel_get(a, 'email') IS NULL, 'the mail server of the platform');
    PERFORM sys.t_fails(format('SELECT plat.channel_save(%L, ''email'', NULL, %L, NULL, NULL)', a, mail), 'secret_required');
    PERFORM plat.channel_save(a, 'email', NULL, mail, 'v1.sealed', 'wxyz');
    r := plat.channels_get(a);
    PERFORM sys.t_ok(r::text !~ 'sealed' AND (r #>> '{email,saved}')::boolean AND r #>> '{email,hint}' = 'wxyz' AND r #>> '{email,version}' = '1', 'a hint, not the key: ' || r::text);
    PERFORM sys.t_ok(sys.channel_get(a, 'email') @> '{"provider":"brevo","sealed":"v1.sealed"}' AND sys.channel_get(b, 'email') IS NULL, 'for the worker, and for this clinic only');
    PERFORM sys.t_fails(format('SELECT plat.channel_save(%L, ''email'', NULL, %L, ''x'', NULL)', a, mail), 'version_conflict');
    PERFORM plat.channel_save(a, 'email', 1, mail || '{"config":{"fromEmail":"new@alpha.test"}}', NULL, NULL);
    PERFORM sys.t_ok(sys.channel_get(a, 'email') @> '{"sealed":"v1.sealed","config":{"fromEmail":"new@alpha.test"}}' AND plat.channels_get(a) #>> '{email,hint}' = 'wxyz', 'the key stays');
    PERFORM sys.t_fails(format('SELECT plat.channel_save(%L, ''email'', 2, %L, NULL, NULL)', a, mail || '{"provider":"resend"}'), 'secret_required'); -- never to another service
    PERFORM plat.channel_save(a, 'email', 2, mail || '{"provider":"smtp","config":{"host":"one.test"}}', 'v1.password', NULL);
    PERFORM sys.t_fails(format('SELECT plat.channel_save(%L, ''email'', 3, %L, NULL, NULL)', a, mail || '{"provider":"smtp","config":{"host":"two.test"}}'), 'secret_required');
    PERFORM sys.channel_result(a, 'email', 'key_refused');
    PERFORM sys.t_ok(plat.channels_get(a) @> '{"email":{"error":"key_refused","version":3}}', 'how it goes is no change of the settings');
    PERFORM sys.channel_result(a, 'email', NULL);
    PERFORM sys.t_ok(plat.channels_get(a) #>> '{email,error}' IS NULL AND plat.channels_get(a) #>> '{email,sentAt}' IS NOT NULL, 'and it goes again');
    PERFORM sys.t_ok(plat.channel_open(a, 'email') @> '{"clinic":"Alpha","provider":"smtp"}', 'a test');
    PERFORM sys.t_fails(format('SELECT plat.channel_open(%L, ''whatsapp'')', a), 'channel_missing');
    PERFORM sys.t_admin('b');
    PERFORM sys.t_ok(plat.channels_get(a) #>> '{email,provider}' = 'smtp', 'support may look');
    PERFORM sys.t_fails(format('SELECT plat.channel_save(%L, ''email'', 3, %L, NULL, NULL)', a, mail), 'permission_denied');
    PERFORM sys.t_fails(format('SELECT plat.channel_open(%L, ''email'')', a), 'permission_denied');
    PERFORM sys.t_as(a, ao);
    PERFORM sys.t_fails(format('SELECT plat.channels_get(%L)', a), 'session_ended');
    PERFORM sys.t_is(sys.t_one(format('SELECT count(*) FROM core.audit_log WHERE tenant_id = %L AND action = ''clinic.channel_saved'' AND changes::text !~ ''sealed|password''', a)), '3', 'in the log, without the key');

    -- ---- Who hears what, by which way ----------------------------------------------------------------------------
    branch := app.branch_list() #>> '{0,id}';
    PERFORM app.settings_update((app.settings_get() ->> 'version')::int, 'booking', '{"reminderHours":[24]}');
    svc := app.service_save(NULL, NULL, '{"name":"Check-up","category":"General","durationMin":30,"bufferMin":0,"price":"10","taxRateId":null,"portalBookable":true,"archived":false}') ->> 'id';
    prac := app.practitioner_save(ao, NULL, '{"title":"Dr","registrationNo":"R1","portalVisible":true,"active":true,"specialties":[],"services":null}') ->> 'id';
    p := app.patient_save(NULL, NULL, jsonb_build_object('fullName', 'Maria Lopez', 'sex', 'female', 'birthDate', '1990-05-01', 'phone', '+1 555 010 0001', 'email', 'maria@t017.test', 'branchId', branch, 'wantsWhatsapp', true)) ->> 'id';
    quiet := app.patient_save(NULL, NULL, jsonb_build_object('fullName', 'Quentin Quiet', 'sex', 'male', 'birthDate', '1980-05-01', 'phone', '+1 555 010 0002', 'branchId', branch)) ->> 'id';
    PERFORM sys.t_ok((app.patient_get(p) ->> 'wantsWhatsapp')::boolean AND NOT (app.patient_get(quiet) ->> 'wantsWhatsapp')::boolean AND NOT (app.tenant_get() ->> 'whatsapp')::boolean, 'agreed, or not');
    mon := today + 3;
    one := app.appointment_book(gen_random_uuid(), jsonb_build_object('patientId', p, 'practitionerId', prac, 'serviceId', svc, 'branchId', branch, 'day', mon, 'time', '09:00', 'overbook', true));
    PERFORM sys.t_is(sys.t_ways(a, 'booked'), 'email', 'no WhatsApp before it is set up');
    PERFORM sys.t_admin('a'); PERFORM plat.channel_save(a, 'whatsapp', NULL, wa, 'v1.token', 'abcd'); PERFORM sys.t_as(a, ao);
    PERFORM sys.t_ok((app.tenant_get() ->> 'whatsapp')::boolean, 'the clinic knows it is there');
    PERFORM app.appointment_confirm(one);
    PERFORM sys.t_is(sys.t_ways(a, 'confirmed'), 'email whatsapp', 'confirmed: both ways');
    PERFORM sys.t_only(a, 'confirmed');
    FOR n IN 1 .. 2 LOOP
        r := sys.notification_claim(sha256(('l' || n)::bytea));
        PERFORM sys.t_ok(r ->> 'tenantId' = a::text AND r ->> 'to' = CASE r ->> 'channel' WHEN 'email' THEN 'maria@t017.test' ELSE '+1 555 010 0001' END AND r #>> '{times,0,time}' = '09:00' AND r::text !~ 'Lopez|Check-up', 'the message: ' || r::text);
        PERFORM sys.notification_done((r ->> 'id')::uuid, r ->> 'channel' = 'email', 'bad_number', r ->> 'channel' = 'whatsapp');
    END LOOP;
    PERFORM sys.t_is(sys.t_one(format('SELECT string_agg(channel || '':'' || status || '':'' || attempts, '' '' ORDER BY channel) FROM core.notifications WHERE tenant_id = %L AND kind = ''confirmed''', a)), 'email:sent:1 whatsapp:failed:1', 'a number that is none is not tried again');
    PERFORM app.appointment_reschedule(one, (app.appointment_get(one) ->> 'version')::int, '{"time":"10:00","overbook":true}');
    PERFORM sys.t_is(sys.t_ways(a, 'moved'), 'email', 'WhatsApp has no template for this one');
    PERFORM app.appointment_cancel(one, 'Moved away', false);
    PERFORM sys.t_is(sys.t_ways(a, 'cancelled'), 'email whatsapp', 'cancelled: both ways');
    -- What the patient no longer wants is not sent, also when it waits already.
    PERFORM app.patient_save(p, (app.patient_get(p) ->> 'version')::int, jsonb_build_object('fullName', 'Maria Lopez', 'sex', 'female', 'birthDate', '1990-05-01', 'phone', '+1 555 010 0001', 'email', 'maria@t017.test', 'wantsWhatsapp', false));
    PERFORM sys.t_only(a, 'cancelled');
    PERFORM sys.t_ok(sys.notification_claim(sha256('l3')) ->> 'channel' = 'email' AND sys.notification_claim(sha256('l4')) IS NULL, 'only the email is left');
    -- Without an address and without WhatsApp: reception calls. With WhatsApp nobody has to.
    two := app.appointment_book(gen_random_uuid(), jsonb_build_object('patientId', quiet, 'practitionerId', prac, 'serviceId', svc, 'branchId', branch, 'day', today + 1, 'time', '00:05', 'overbook', true));
    PERFORM sys.t_ok(app.reminder_list(branch) @> jsonb_build_array(jsonb_build_object('id', two, 'emailFailed', false)), 'to call');
    PERFORM app.patient_save(quiet, (app.patient_get(quiet) ->> 'version')::int, '{"fullName":"Quentin Quiet","sex":"male","birthDate":"1980-05-01","phone":"+1 555 010 0002","wantsWhatsapp":true}');
    PERFORM sys.t_is(app.reminder_list(branch)::text, '[]', 'WhatsApp reminds');
    PERFORM sys.t_direct(format('UPDATE sched.appointments SET created_at = now() - interval ''3 days'' WHERE id = %L', two));
    PERFORM sys.t_direct(format('DELETE FROM core.notifications WHERE appointment_id = %L', two));
    PERFORM sys.notifications_plan(), sys.notifications_plan();
    PERFORM sys.t_is(sys.t_ways(a, 'reminder'), 'whatsapp', 'one reminder, to a patient without email');
    -- The clinic can switch it off for itself; the Super Admin for all.
    PERFORM app.settings_update((app.settings_get() ->> 'version')::int, 'booking', '{"whatsapp":false}');
    PERFORM sys.t_only(a, 'reminder');
    PERFORM sys.t_ok(sys.notification_claim(sha256('l5')) IS NULL, 'switched off by the clinic');
    -- A copy of the clinic has no keys in it.
    PERFORM sys.t_is(sys.t_one('SELECT count(*) FROM core.clinic_tables(''backup'') WHERE rel = ''core.message_channels''::regclass'), '0', 'not in a copy');

    -- ---- Signing in with a code ----------------------------------------------------------------------------------
    PERFORM sys.t_direct('UPDATE auth.accounts SET password_hash = ''$argon2id$t017''');
    PERFORM sys.t_ok(sys.auth_email_code_request('nobody@t017.test', hash) IS NULL AND sys.auth_email_code_request('root@t017.test', hash) IS NULL, 'nobody, and nobody of the platform');
    r := sys.auth_email_code_request(' Olive@T017.test', hash);
    PERFORM sys.t_ok(r ->> 'email' = 'olive@t017.test' AND r ->> 'tenantId' = a::text, 'a code for Olive');
    PERFORM sys.t_ok(sys.auth_email_code_request('olive@t017.test', wrong) IS NULL, 'one in half a minute');
    PERFORM sys.t_ok(sys.auth_email_code_use('boris@t017.test', hash) IS NULL, 'not for somebody else');
    PERFORM sys.t_ok(sys.auth_email_code_use('olive@t017.test', wrong) IS NULL, 'a wrong one');
    PERFORM sys.t_is(sys.t_one('SELECT failed_count FROM auth.accounts a JOIN core.users u ON u.id = a.user_id WHERE u.email = ''olive@t017.test'''), '1', 'counts like a wrong password');
    v := sys.auth_email_code_use('olive@t017.test', hash);
    PERFORM sys.t_ok(v IS NOT NULL AND sys.auth_begin(v, sha256('session'), 'test') ->> 'step' = 'signed_in', 'in');
    PERFORM sys.t_ok(sys.auth_email_code_use('olive@t017.test', hash) IS NULL, 'once');
    -- Too old; locked after five wrong ones; off when the clinic's email is off or codes are not wanted.
    PERFORM sys.t_direct('UPDATE auth.sign_in_codes SET created_at = now() - interval ''10 minutes'''); PERFORM sys.auth_email_code_request('olive@t017.test', hash);
    PERFORM sys.t_direct('UPDATE auth.sign_in_codes SET expires_at = now()');
    PERFORM sys.t_ok(sys.auth_email_code_use('olive@t017.test', hash) IS NULL, 'too old');
    PERFORM sys.t_direct('UPDATE auth.sign_in_codes SET created_at = now() - interval ''10 minutes'''); PERFORM sys.auth_email_code_request('olive@t017.test', hash);
    FOR n IN 1 .. 5 LOOP PERFORM sys.auth_email_code_use('olive@t017.test', wrong); END LOOP;
    PERFORM sys.t_ok(sys.auth_email_code_use('olive@t017.test', hash) IS NULL, 'locked');
    PERFORM sys.t_direct('UPDATE auth.accounts SET locked_until = NULL, failed_count = 0'); PERFORM sys.t_direct('DELETE FROM auth.sign_in_codes');
    PERFORM sys.t_admin('a');
    PERFORM plat.channel_save(a, 'email', 3, '{"provider":"platform","enabled":true,"signInCodes":false,"config":{}}', NULL, NULL);
    PERFORM sys.t_ok(sys.auth_email_code_request('olive@t017.test', hash) IS NULL, 'no codes at this clinic');
    PERFORM plat.channel_save(a, 'email', 4, '{"provider":"platform","enabled":false,"signInCodes":true,"config":{}}', NULL, NULL);
    PERFORM sys.t_ok(sys.auth_email_code_request('olive@t017.test', hash) IS NULL AND sys.t_one(format('SELECT sealed FROM core.message_channels WHERE tenant_id = %L AND channel = ''email''', a)) IS NULL, 'email is off, and the old key is gone');
    PERFORM sys.t_ok(sys.auth_email_code_request('boris@t017.test', hash) IS NOT NULL, 'the other clinic is untouched');
    PERFORM sys.t_direct('UPDATE auth.accounts SET password_temporary_until = now() + interval ''1 day'' WHERE user_id IS NOT NULL');
    PERFORM sys.t_ok(sys.auth_email_code_use('boris@t017.test', hash) IS NULL, 'not around a temporary password');
    RAISE NOTICE 'ALL CHECKS PASSED';
END $$;
ROLLBACK;
