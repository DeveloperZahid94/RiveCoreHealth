-- =============================================================================
-- Sign-in, two-step, sessions, links, and the Super Admin functions, as the API role.
-- Rolls back.
-- =============================================================================
BEGIN;
INSERT INTO core.platform_admins (id, email, full_name, role, status) VALUES
    ('00000000-0000-7000-8000-0000000000c1', 'root@t003.test', 'Root', 'super_admin', 'active'),
    ('00000000-0000-7000-8000-0000000000c2', 'bill@t003.test', 'Bill', 'billing', 'active'),
    ('00000000-0000-7000-8000-0000000000c3', 'look@t003.test', 'Look', 'support', 'active');
INSERT INTO auth.accounts (admin_id, password_hash) SELECT id, '$argon2id$x' FROM core.platform_admins WHERE email LIKE '%@t003.test';

-- Test helpers; rolled back with everything else.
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

CREATE FUNCTION sys.t_one_device(p_tenant uuid, p_on boolean) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ UPDATE core.tenants SET settings = jsonb_build_object('security', jsonb_build_object('oneDevice', p_on)) || settings WHERE id = p_tenant $$;
GRANT EXECUTE ON FUNCTION sys.t_one_device(uuid, boolean) TO rivecore_app;
SET LOCAL ROLE rivecore_app;
DO $$
DECLARE
    root text := '00000000-0000-7000-8000-0000000000c1'; r jsonb; t uuid; acc uuid; sid uuid; owner_id uuid; v int;
    clinic jsonb := '{"name":"Smile Dental","slug":"t003-smile","categories":["dental"],"planCode":"starter","currency":"USD","theme":"teal",
                      "trialDays":14,"branchName":"Main","timezone":"UTC","ownerName":"Olive Owner","ownerEmail":"Olive@T003.test"}';
BEGIN
    -- ---- Nobody signed in, then roles.
    PERFORM sys.t_fails('SELECT plat.tenant_list(NULL, NULL, NULL, 10)', 'session_ended');
    PERFORM sys.t_fails('SELECT plat.me_get()', 'session_ended');
    PERFORM set_config('app.platform_admin_id', '00000000-0000-7000-8000-0000000000c3', true);
    PERFORM plat.tenant_list(NULL, NULL, NULL, 10);
    PERFORM sys.t_fails(format('SELECT plat.tenant_create(%L, %L)', clinic, sys.t_h('i')), 'permission_denied');
    PERFORM sys.t_fails('SELECT plat.plan_save(''starter'', 1, ''{"features":[]}'')', 'permission_denied');
    PERFORM sys.t_fails('SELECT plat.admin_list()', 'permission_denied');

    -- ---- Onboarding.
    PERFORM set_config('app.platform_admin_id', root, true);
    r := plat.tenant_create(clinic, sys.t_h('i1'));
    t := r ->> 'id';
    PERFORM sys.t_fails(format('SELECT plat.tenant_create(%L, %L)', clinic, sys.t_h('i')), 'slug_taken');
    PERFORM sys.t_fails(format('SELECT plat.tenant_create(%L, %L)', clinic || '{"slug":"t003-other"}', sys.t_h('i')), 'email_taken');
    PERFORM sys.t_fails(format('SELECT plat.tenant_create(%L, %L)', clinic || '{"slug":"t003-other","ownerEmail":"x@t003.test","categories":["zoo"]}', sys.t_h('i')), 'invalid_input');
    r := plat.tenant_get(t);
    owner_id := r -> 'owners' -> 0 ->> 'id';
    PERFORM sys.t_ok(r ->> 'status' = 'trial' AND r -> 'owners' -> 0 ->> 'status' = 'invited' AND r -> 'categories' ? 'dental', 'tenant_get ' || r::text);
    PERFORM sys.t_ok(plat.tenant_list('t003-SMI', 'trial', NULL, 10) -> 'items' -> 0 ->> 'id' = t::text, 'search by address');
    PERFORM sys.t_ok(jsonb_array_length(plat.tenant_list('%', NULL, NULL, 10) -> 'items') = 0, 'wildcards are escaped');

    -- ---- Invitation: not usable for sign-in, in the other realm, twice, or after a newer one.
    PERFORM sys.t_ok(sys.auth_password_get('staff', 'olive@t003.test') IS NULL, 'invited person cannot sign in');
    -- Or a temporary password, which ends the link and opens nothing but the choice of an own one.
    PERFORM sys.t_ok(plat.owner_temporary_password(t, owner_id, '$argon2id$given') = now() + interval '7 days', 'works for 7 days');
    PERFORM sys.t_ok(plat.tenant_get(t) #>> '{owners,0,temporaryUntil}' IS NOT NULL AND plat.tenant_get(t) #>> '{owners,0,status}' = 'invited', 'the console says so');
    PERFORM sys.t_fails(format('SELECT sys.auth_link_get(''staff'', %L)', sys.t_h('i1')), 'link_expired');
    PERFORM sys.t_ok(sys.auth_begin((sys.auth_password_get('staff', 'olive@t003.test') ->> 'accountId')::uuid, sys.t_h('t1'), NULL) ->> 'step' = 'new_password', 'an own password first');
    PERFORM sys.t_fails(format('SELECT plat.owner_temporary_password(%L, %L, ''$argon2id$x'')', gen_random_uuid(), owner_id), 'not_found');
    PERFORM set_config('app.platform_admin_id', '00000000-0000-7000-8000-0000000000c3', true);
    PERFORM sys.t_fails(format('SELECT plat.owner_temporary_password(%L, %L, ''$argon2id$x'')', t, owner_id), 'permission_denied');
    PERFORM set_config('app.platform_admin_id', root, true);
    PERFORM plat.owner_invite(t, owner_id, sys.t_h('i2'));
    PERFORM sys.t_fails(format('SELECT sys.auth_link_get(''staff'', %L)', sys.t_h('i1')), 'link_expired');
    PERFORM sys.t_fails(format('SELECT sys.auth_link_get(''platform'', %L)', sys.t_h('i2')), 'link_expired');
    PERFORM sys.t_ok(sys.auth_link_get('staff', sys.t_h('i2')) ->> 'organisation' = 'Smile Dental', 'link_get');
    acc := sys.auth_password_set('staff', sys.t_h('i2'), '$argon2id$one');
    PERFORM sys.t_fails(format('SELECT sys.auth_password_set(''staff'', %L, ''$argon2id$two'')', sys.t_h('i2')), 'link_expired');
    PERFORM sys.t_fails(format('SELECT plat.owner_invite(%L, %L, %L)', t, owner_id, sys.t_h('i3')), 'not_found');
    PERFORM sys.t_fails(format('SELECT plat.owner_temporary_password(%L, %L, ''$argon2id$x'')', t, owner_id), 'not_found'); -- has an own one: nobody takes the account over

    -- ---- Staff sign-in and rotation.
    r := sys.auth_begin(acc, sys.t_h('r1'), 'Test browser');
    sid := r -> 'session' ->> 'sessionId';
    PERFORM sys.t_ok(r ->> 'step' = 'signed_in' AND r -> 'session' ->> 'tenantId' = t::text, 'begin ' || r::text);
    PERFORM sys.t_ok(sys.auth_session_active('staff', sid) AND NOT sys.auth_session_active('platform', sid), 'session belongs to its realm');
    PERFORM sys.t_ok(sys.auth_session_rotate('platform', sys.t_h('r1'), sys.t_h('x')) IS NULL, 'refresh token of another realm');
    PERFORM sys.t_ok(sys.auth_session_rotate('staff', sys.t_h('r1'), sys.t_h('r2')) IS NOT NULL, 'rotate');
    -- A reload that lost its answer may use the old token once more, right away...
    PERFORM sys.t_ok(sys.auth_session_rotate('staff', sys.t_h('r1'), sys.t_h('r3')) IS NOT NULL, 'lost answer');
    -- ...and the token that was lost is now a stolen one.
    PERFORM sys.t_ok(sys.auth_session_rotate('staff', sys.t_h('r2'), sys.t_h('r4')) IS NULL, 'reuse detected');
    PERFORM sys.t_ok(NOT sys.auth_session_active('staff', sid), 'reuse ends the session');
    PERFORM sys.t_ok(sys.auth_session_rotate('staff', sys.t_h('r3'), sys.t_h('r5')) IS NULL, 'whole family ended');

    -- ---- Lock-out: five failures; the right password is then refused too.
    FOR i IN 1..5 LOOP PERFORM sys.auth_failed(acc); END LOOP;
    PERFORM sys.t_fails(format('SELECT sys.auth_begin(%L, %L, NULL)', acc, sys.t_h('r6')), 'invalid_credentials');

    -- ---- Reset clears the lock, ends sessions, and says nothing for unknown emails.
    PERFORM sys.t_ok(sys.auth_reset_request('staff', 'nobody@t003.test', sys.t_h('p0')) IS NULL, 'unknown email');
    PERFORM sys.t_ok(sys.auth_reset_request('platform', 'olive@t003.test', sys.t_h('p0')) IS NULL, 'email of another realm');
    PERFORM sys.t_ok(sys.auth_reset_request('staff', ' OLIVE@t003.test', sys.t_h('p1')) ->> 'email' = 'olive@t003.test', 'reset request');
    PERFORM sys.auth_password_set('staff', sys.t_h('p1'), '$argon2id$two');
    sid := sys.auth_begin(acc, sys.t_h('s1'), NULL) -> 'session' ->> 'sessionId';

    -- ---- Optional two-step for staff: a code works once, a recovery code works once.
    PERFORM sys.auth_totp_start(acc, 'enc');
    PERFORM sys.t_ok(sys.auth_begin(acc, sys.t_h('s2'), NULL) ->> 'step' = 'signed_in', 'not asked before it is confirmed');
    PERFORM sys.t_ok(sys.auth_totp_confirm('staff', owner_id, 100, ARRAY[sys.t_h('rc1'), sys.t_h('rc2')]), 'confirm');
    PERFORM sys.t_fails(format('SELECT sys.auth_totp_start(%L, ''other'')', acc), 'totp_active');
    PERFORM sys.t_ok(sys.auth_begin(acc, sys.t_h('c1'), NULL) ->> 'step' = 'code', 'code asked');
    PERFORM sys.t_fails(format('SELECT sys.auth_challenge_get(''platform'', %L)', sys.t_h('c1')), 'challenge_expired');
    PERFORM sys.t_ok(sys.auth_challenge_passed(sys.t_h('c1'), 100, NULL, NULL, sys.t_h('s3'), NULL) IS NULL, 'same code twice');
    PERFORM sys.t_ok(sys.auth_challenge_passed(sys.t_h('c1'), 101, NULL, NULL, sys.t_h('s3'), NULL) IS NOT NULL, 'next code');
    PERFORM sys.t_fails(format('SELECT sys.auth_challenge_get(''staff'', %L)', sys.t_h('c1')), 'challenge_expired');
    PERFORM sys.auth_begin(acc, sys.t_h('c2'), NULL);
    PERFORM sys.t_ok(sys.auth_challenge_passed(sys.t_h('c2'), NULL, sys.t_h('rc1'), NULL, sys.t_h('s4'), NULL) IS NOT NULL, 'recovery code');
    PERFORM sys.auth_begin(acc, sys.t_h('c3'), NULL);
    PERFORM sys.t_ok(sys.auth_challenge_passed(sys.t_h('c3'), NULL, sys.t_h('rc1'), NULL, sys.t_h('s5'), NULL) IS NULL, 'recovery code twice');
    -- Asked again before something that cannot be undone: also once, and not for somebody without two steps.
    PERFORM sys.t_ok(NOT sys.auth_code_use('staff', owner_id, 101, NULL) AND sys.auth_code_use('staff', owner_id, 102, NULL) AND NOT sys.auth_code_use('staff', owner_id, 102, NULL), 'a code is used up');
    PERFORM sys.t_ok(sys.auth_code_use('staff', owner_id, NULL, sys.t_h('rc2')) AND NOT sys.auth_code_use('staff', owner_id, NULL, sys.t_h('rc2')) AND NOT sys.auth_code_use('platform', root::uuid, 200, NULL), 'a recovery code too');
    -- The right password must not reset the count of wrong codes.
    FOR i IN 1..5 LOOP PERFORM sys.auth_failed(acc); IF i < 5 THEN PERFORM sys.auth_begin(acc, sys.t_h('g' || i), NULL); END IF; END LOOP;
    PERFORM sys.t_fails(format('SELECT sys.auth_challenge_get(''staff'', %L)', sys.t_h('c3')), 'challenge_expired');
    PERFORM sys.auth_reset_request('staff', 'olive@t003.test', sys.t_h('p2'));
    PERFORM sys.auth_reset_request('staff', 'olive@t003.test', sys.t_h('p3'));
    PERFORM sys.t_ok(sys.auth_reset_request('staff', 'olive@t003.test', sys.t_h('p4')) IS NULL, 'three emails an hour');
    PERFORM sys.auth_password_set('staff', sys.t_h('p2'), '$argon2id$three'); -- a later request did not cancel it
    PERFORM sys.t_fails(format('SELECT sys.auth_link_get(''staff'', %L)', sys.t_h('p3')), 'link_expired');
    PERFORM sys.t_ok(sys.auth_begin(acc, sys.t_h('c4'), NULL) ->> 'step' = 'code', 'a reset does not remove two-step');
    PERFORM sys.auth_totp_off(owner_id);
    sid := sys.auth_begin(acc, sys.t_h('s6'), 'Desk') -> 'session' ->> 'sessionId';

    -- ---- Own sessions; nobody else's.
    r := sys.auth_session_list('staff', owner_id, sid);
    PERFORM sys.t_ok(jsonb_array_length(r) = 1 AND (r -> 0 ->> 'current')::boolean, 'session list ' || r::text);
    PERFORM sys.t_fails(format('SELECT sys.auth_session_end(''platform'', %L, %L)', root, sid), 'not_found');
    -- One device at a time: the newer sign-in counts, and the older device can be told why (A-14).
    PERFORM sys.auth_begin(acc, sys.t_h('s7a'), 'Phone');
    PERFORM sys.t_ok(NOT sys.auth_session_active('staff', sid) AND sys.auth_session_rotate('staff', sys.t_h('s6'), sys.t_h('s6b')) IS NULL AND sys.auth_session_why('staff', sys.t_h('s6')) = 'replaced', 'the desk was signed out');
    PERFORM sys.t_ok(sys.auth_session_why('platform', sys.t_h('s6')) IS NULL AND sys.auth_session_why('staff', sys.t_h('nothing')) IS NULL, 'nothing for another area');
    PERFORM sys.t_one_device(t, false); -- a clinic that allows several
    sid := sys.auth_begin(acc, sys.t_h('s6c'), 'Desk') -> 'session' ->> 'sessionId';
    PERFORM sys.auth_begin(acc, sys.t_h('s7'), 'Phone');
    PERFORM sys.t_ok(jsonb_array_length(sys.auth_session_list('staff', owner_id, sid)) = 3, 'three devices');
    PERFORM sys.auth_password_change('staff', owner_id, '$argon2id$four', sid);
    PERFORM sys.t_ok(jsonb_array_length(sys.auth_session_list('staff', owner_id, sid)) = 1 AND sys.auth_session_active('staff', sid), 'password change keeps only this session');

    -- ---- Plan and exceptions: Pharmacy only counts together with Inventory.
    PERFORM set_config('app.platform_admin_id', '00000000-0000-7000-8000-0000000000c2', true);
    v := (plat.tenant_get(t) ->> 'version')::int;
    PERFORM plat.subscription_set(t, v, '{"planCode":"starter","maxBranches":3,"features":{"pharmacy":true,"billing":false}}');
    PERFORM sys.t_fails(format('SELECT plat.subscription_set(%L, %s, ''{"planCode":"starter","features":{}}'')', t, v), 'version_conflict');
    PERFORM set_config('app.tenant_id', t::text, true), set_config('app.user_id', owner_id::text, true);
    r := app.tenant_get() -> 'features';
    PERFORM sys.t_ok(NOT r ? 'pharmacy' AND NOT r ? 'billing' AND r ? 'emr', 'effective modules ' || r::text);
    PERFORM plat.subscription_set(t, v + 1, '{"planCode":"starter","maxBranches":2,"features":{"pharmacy":true,"inventory":true}}');
    r := app.tenant_get() -> 'features';
    PERFORM sys.t_ok(r ? 'pharmacy' AND r ? 'billing', 'effective modules ' || r::text);
    PERFORM app.branch_save(NULL, NULL, '{"name":"Second","timezone":"UTC"}');
    PERFORM sys.t_fails('SELECT app.branch_save(NULL, NULL, ''{"name":"Third","timezone":"UTC"}'')', 'plan_limit');
    PERFORM sys.t_fails('SELECT plat.plan_save(''t_new'', NULL, ''{"name":"New","maxBranches":1,"maxStaff":1,"maxStorageMb":1,"isActive":true,"features":["pharmacy"]}'')', 'feature_required');
    PERFORM plat.plan_save('t_new', NULL, '{"name":"New","maxBranches":1,"maxStaff":1,"maxStorageMb":1,"isActive":true,"features":["emr"]}');
    PERFORM sys.t_fails('SELECT plat.plan_save(''t_new'', NULL, ''{"name":"New","maxBranches":1,"maxStaff":1,"maxStorageMb":1,"isActive":true,"features":[]}'')', 'duplicate');
    PERFORM sys.t_fails(format('SELECT plat.tenant_status_set(%L, ''suspended'', ''Not paid'')', t), 'permission_denied');

    -- ---- Admins: never your own access; disabling and two-step reset act at once.
    PERFORM set_config('app.platform_admin_id', root, true);
    PERFORM sys.t_fails(format('SELECT plat.admin_update(%L, 1, ''support'', true)', root), 'own_access');
    acc := sys.auth_password_get('platform', 'bill@t003.test') ->> 'accountId';
    PERFORM sys.t_ok(sys.auth_begin(acc, sys.t_h('a1'), NULL) ->> 'step' = 'setup', 'platform admins must set up two-step');
    PERFORM sys.t_ok(sys.auth_begin(acc, sys.t_h('a0'), NULL, false) ->> 'step' = 'signed_in', 'unless the setting is off');
    PERFORM sys.auth_totp_start(acc, 'enc');
    r := sys.auth_challenge_passed(sys.t_h('a1'), 5, NULL, ARRAY[sys.t_h('x1')], sys.t_h('a2'), NULL);
    sid := r ->> 'sessionId';
    PERFORM sys.t_ok(sys.auth_session_active('platform', sid), 'platform session');
    PERFORM plat.admin_two_step_reset('00000000-0000-7000-8000-0000000000c2');
    PERFORM sys.t_ok(NOT sys.auth_session_active('platform', sid) AND sys.auth_begin(acc, sys.t_h('a3'), NULL) ->> 'step' = 'setup', 'two-step reset');
    PERFORM plat.admin_update('00000000-0000-7000-8000-0000000000c2', 1, 'billing', false);
    PERFORM sys.t_ok(sys.auth_password_get('platform', 'bill@t003.test') IS NULL, 'disabled admin');
    PERFORM plat.admin_invite('new@t003.test', 'New', 'support', sys.t_h('n1'));
    PERFORM sys.t_fails(format('SELECT plat.admin_invite(''NEW@t003.test'', ''New'', ''support'', %L)', sys.t_h('n2')), 'email_taken');

    -- ---- Suspension: staff are out at once; the owner may sign in but gets nothing.
    PERFORM plat.tenant_status_set(t, 'suspended', 'Not paid');
    PERFORM sys.t_fails('SELECT app.tenant_get()', 'tenant_suspended');
    PERFORM sys.t_fails(format('SELECT plat.tenant_status_set(%L, ''suspended'', ''Again'')', t), 'status_unchanged');
    PERFORM sys.t_fails(format('SELECT plat.tenant_status_set(%L, ''active'', '''')', t), 'invalid_input');
    PERFORM sys.t_ok(plat.audit_list(t, NULL, 1) -> 'items' -> 0 ->> 'reason' = 'Not paid', 'platform audit');
END $$;
RESET ROLE;

-- The same clinic's receptionist, whose session was open when the clinic was suspended.
DO $$
DECLARE t uuid; u uuid; acc uuid; sid uuid;
BEGIN
    SELECT id INTO t FROM core.tenants WHERE slug = 't003-smile';
    UPDATE core.tenants SET status = 'active' WHERE id = t;
    INSERT INTO core.users (tenant_id, email, full_name, status) VALUES (t, 'desk@t003.test', 'Desk', 'active') RETURNING id INTO u;
    INSERT INTO core.user_roles VALUES (t, u, 'receptionist');
    INSERT INTO auth.accounts (user_id, password_hash) VALUES (u, '$argon2id$x') RETURNING id INTO acc;
    sid := sys.auth_begin(acc, sha256('d1'), NULL) -> 'session' ->> 'sessionId';
    PERFORM plat.tenant_status_set(t, 'suspended', 'Not paid');
    PERFORM sys.t_ok(NOT sys.auth_session_active('staff', sid), 'suspension ends staff sessions');
    PERFORM sys.t_fails(format('SELECT sys.auth_begin(%L, sha256(''d2''), NULL)', acc), 'tenant_suspended');
    PERFORM sys.t_ok(sys.auth_begin((SELECT account_id FROM auth.people WHERE email = 'olive@t003.test'), sha256('d3'), NULL) ->> 'step' = 'signed_in', 'the owner can still sign in');
    PERFORM plat.tenant_status_set(t, 'active', 'Paid');
    PERFORM sys.t_ok(NOT sys.auth_session_active('staff', sid), 'reactivating does not reopen old sessions');
    PERFORM plat.tenant_status_set(t, 'closed', 'Left');
    PERFORM sys.t_fails(format('SELECT sys.auth_begin(%L, sha256(''d4''), NULL)', (SELECT account_id FROM auth.people WHERE email = 'olive@t003.test')), 'tenant_closed');

    -- What the platform did is in the clinic's own log as well.
    PERFORM sys.t_ok((SELECT count(*) FROM core.audit_log WHERE tenant_id = t AND actor_type = 'platform_admin' AND action = 'clinic.status_changed') = 4, 'clinic audit log');
    BEGIN DELETE FROM core.platform_audit; RAISE EXCEPTION 'FAIL: platform audit deleted';
    EXCEPTION WHEN SQLSTATE 'RC403' THEN NULL; END;
    RAISE NOTICE 'ALL CHECKS PASSED';
END $$;
ROLLBACK;
