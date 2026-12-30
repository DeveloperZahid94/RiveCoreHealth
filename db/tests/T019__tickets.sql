-- =============================================================================
-- Requests to our support team (docs 6.7): who sees what, notes stay among us, who is told. Rolls back.
-- =============================================================================
BEGIN;
INSERT INTO core.platform_admins (id, email, full_name, role, status) VALUES
    ('00000000-0000-7000-8000-00000000019a', 'root@t019.test', 'Rita Root', 'super_admin', 'active'), ('00000000-0000-7000-8000-00000000019b', 'sam@t019.test', 'Sam Support', 'support', 'active'), ('00000000-0000-7000-8000-00000000019c', 'bo@t019.test', 'Bo Billing', 'billing', 'active');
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
    SELECT set_config('app.tenant_id', coalesce(p_tenant::text, ''), true), set_config('app.user_id', coalesce(p_user::text, ''), true), set_config('app.platform_admin_id', CASE WHEN p_admin <> '' THEN '00000000-0000-7000-8000-00000000019' || p_admin ELSE '' END, true) $$;
CREATE FUNCTION sys.t_direct(p_sql text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE r text; BEGIN EXECUTE p_sql INTO r; RETURN r; END $$;

SELECT sys.t_direct('UPDATE core.tickets SET tell_at = NULL RETURNING ''''');
SET LOCAL ROLE rivecore_app;
DO $$
DECLARE
    base jsonb := '{"planCode":"multi_branch","currency":"USD","theme":"teal","trialDays":14,"branchName":"Main","timezone":"UTC","ownerName":"Olive Owner","categories":["dental"]}';
    ask jsonb := '{"subject":"Printer prints nothing","category":"problem","urgent":true,"body":"Since this morning."}'; key uuid := gen_random_uuid(); sam text := '00000000-0000-7000-8000-00000000019b';
    a uuid; b uuid; ao uuid; bo uuid; ab uuid; nurse uuid; k uuid; k2 uuid; r jsonb; f text;
BEGIN
    PERFORM sys.t_as(NULL, NULL, 'a');
    a := plat.tenant_create(base || '{"name":"Alpha","slug":"t019-alpha","ownerEmail":"owner@t019a.test"}', sha256('19a')) ->> 'id'; b := plat.tenant_create(base || '{"name":"Beta","slug":"t019-beta","ownerEmail":"owner@t019b.test"}', sha256('19b')) ->> 'id';
    ao := sys.t_direct(format('UPDATE core.users SET status = ''active'' WHERE tenant_id = %L RETURNING id', a)); bo := sys.t_direct(format('UPDATE core.users SET status = ''active'' WHERE tenant_id = %L RETURNING id', b));
    PERFORM sys.t_as(a, ao, ''); ab := app.branch_list() -> 0 ->> 'id';
    nurse := app.staff_save(NULL, NULL, jsonb_build_object('fullName', 'Nina', 'email', 'nina@t019.test', 'roles', '["nurse"]'::jsonb, 'branchIds', jsonb_build_array(ab)), sha256('n19')) ->> 'id'; PERFORM sys.t_direct(format('UPDATE core.users SET status = ''active'' WHERE id = %L RETURNING id', nurse));

    -- ---- Anybody may ask, also when the account is read-only; a request sent twice is one.
    PERFORM sys.t_direct(format('UPDATE core.tenants SET status = ''read_only'' WHERE id = %L RETURNING id', a));
    k2 := app.ticket_create(gen_random_uuid(), ask || '{"subject":"From the owner","urgent":false}');
    PERFORM sys.t_as(a, nurse, '');
    k := app.ticket_create(key, ask);
    PERFORM sys.t_ok(app.ticket_create(key, ask) = k, 'the same key, the same request');
    PERFORM sys.t_ok(app.ticket_list(true, 0) ->> 'total' = '1' AND app.ticket_get(k) #>> '{messages,0,body}' = 'Since this morning.', 'a nurse sees her own');
    PERFORM sys.t_fails(format('SELECT app.ticket_get(%L)', k2), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.ticket_reply(%L, ''x'', false)', k2), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.ticket_reply(%L, '' '', false)', k), 'invalid_input');
    PERFORM sys.t_as(a, ao, ''); PERFORM sys.t_ok(app.ticket_list(true, 0) ->> 'total' = '2', 'the owner sees all');
    -- Another clinic, and nobody.
    PERFORM sys.t_as(b, bo, '');
    PERFORM sys.t_ok(app.ticket_list(false, 0) = '{"total":0,"rows":[]}', 'B sees none');
    FOREACH f IN ARRAY ARRAY[format('app.ticket_get(%L)', k), format('app.ticket_reply(%L, ''x'', false)', k)] LOOP PERFORM sys.t_fails('SELECT ' || f, 'not_found'); END LOOP;
    FOREACH f IN ARRAY ARRAY['plat.ticket_list(''{}'', 0)', format('plat.ticket_get(%L)', k), format('plat.ticket_reply(%L, ''x'', false, ''waiting'')', k), format('plat.ticket_update(%L, 1, ''{}'')', k)] LOOP PERFORM sys.t_fails('SELECT ' || f, 'session_ended'); END LOOP;

    -- ---- Our team hears of it once: first everybody who does support, then whoever has it.
    PERFORM sys.t_as(NULL, NULL, '');
    r := sys.ticket_mail_claim(); PERFORM sys.t_ok(r -> 'to' @> '["root@t019.test","sam@t019.test"]' AND NOT r -> 'to' ? 'bo@t019.test' AND r ->> 'clinic' = 'Alpha' AND NOT r ? 'subject', 'support is told, without the text');
    PERFORM sys.ticket_mail_done((r ->> 'id')::uuid);
    PERFORM sys.ticket_mail_done((sys.ticket_mail_claim() ->> 'id')::uuid);
    PERFORM sys.t_ok(sys.ticket_mail_claim() IS NULL, 'once each');

    PERFORM sys.t_as(NULL, NULL, 'a');
    r := plat.ticket_list(jsonb_build_object('clinic', a, 'status', 'unsolved'), 0);
    PERFORM sys.t_ok(r ->> 'total' = '2' AND r #>> '{rows,0,id}' = k::text, 'the urgent one first');
    PERFORM sys.t_ok(plat.ticket_list('{"q":"alpha"}', 0) ->> 'total' = '2' AND plat.ticket_list(jsonb_build_object('q', 'T-' || (r #>> '{rows,0,number}')), 0) ->> 'total' = '1', 'found by clinic and by number');
    PERFORM plat.ticket_update(k, (plat.ticket_get(k) ->> 'version')::int, jsonb_build_object('assignedTo', sam, 'urgent', true, 'status', 'working'));
    PERFORM sys.t_fails(format('SELECT plat.ticket_update(%L, 1, ''{}'')', k), 'version_conflict');
    r := sys.ticket_mail_claim(); PERFORM sys.t_ok(r -> 'to' = '["sam@t019.test"]', 'a colleague is told'); PERFORM sys.ticket_mail_done(k);

    -- ---- Notes stay among us; an answer reaches the person.
    PERFORM sys.t_as(NULL, NULL, 'b');
    PERFORM sys.t_ok(plat.ticket_list('{"mine":true}', 0) ->> 'total' = '1', 'Sam has one');
    PERFORM plat.ticket_reply(k, 'They always forget the paper', true, 'working');
    PERFORM plat.ticket_reply(k, 'Is there paper in it?', false, 'waiting');
    PERFORM sys.t_ok(jsonb_array_length(plat.ticket_get(k) -> 'messages') = 3 AND (plat.ticket_get(k) #>> '{messages,1,note}')::boolean, 'we see both');
    PERFORM sys.t_ok(sys.t_direct(format('SELECT count(*) FROM core.owner_mails WHERE tenant_id = %L AND kind = ''ticket_reply'' AND user_id = %L', a, nurse)) = '1', 'the nurse gets an email');
    PERFORM sys.t_as(a, ao, '');
    PERFORM sys.t_ok(jsonb_array_length(app.ticket_get(k) -> 'messages') = 2 AND app.ticket_get(k)::text NOT LIKE '%forget%' AND app.ticket_get(k) ->> 'status' = 'waiting', 'the clinic sees only the answer');
    PERFORM sys.t_ok(sys.t_direct(format('SELECT count(*) FROM core.audit_log WHERE tenant_id = %L AND action = ''ticket.noted''', a)) = '0', 'and does not know of a note');
    PERFORM sys.t_ok(sys.t_direct('SELECT count(*) FROM core.clinic_tables(''clinic'') WHERE rel::text = ''core.ticket_notes''') = '0', 'nor is it in their copy of the data');

    -- ---- Solved, and open again with the next word.
    PERFORM sys.t_as(a, nurse, '');
    PERFORM app.ticket_reply(k, 'That was it, thanks', true);
    PERFORM sys.t_ok(app.ticket_get(k) ->> 'status' = 'solved' AND app.ticket_list(true, 0) ->> 'total' = '0' AND app.ticket_list(false, 0) ->> 'total' = '1', 'solved');
    PERFORM app.ticket_reply(k, 'Again', false);
    PERFORM sys.t_ok(app.ticket_get(k) ->> 'status' = 'open', 'open again');
    r := sys.ticket_mail_claim(); PERFORM sys.t_ok(r -> 'to' = '["sam@t019.test"]', 'and Sam hears of it');
    RAISE NOTICE 'ALL CHECKS PASSED';
END $$;
ROLLBACK;
