-- =============================================================================
-- Two clinics, A and B. Proves each isolation layer on its own, and the rules of
-- the clinic functions. Fixtures are made as the owner; checks run as the API role.
-- Rolls back.
-- =============================================================================
BEGIN;
INSERT INTO core.tenants (id, name, slug, plan_code, currency) VALUES
    ('00000000-0000-7000-8000-00000000000a', 'Alpha Dental', 't002-alpha', 'starter', 'USD'),
    ('00000000-0000-7000-8000-00000000000b', 'Beta Clinic',  't002-beta',  'multi_branch', 'USD');
INSERT INTO core.branches (id, tenant_id, name, timezone) VALUES
    ('00000000-0000-7000-8000-0000000000a1', '00000000-0000-7000-8000-00000000000a', 'Alpha Main', 'Asia/Karachi'),
    ('00000000-0000-7000-8000-0000000000b1', '00000000-0000-7000-8000-00000000000b', 'Beta Main',  'Europe/London'),
    ('00000000-0000-7000-8000-0000000000b2', '00000000-0000-7000-8000-00000000000b', 'Beta West',  'Europe/London');
INSERT INTO core.users (id, tenant_id, email, full_name, status) VALUES
    ('00000000-0000-7000-8000-0000000000af', '00000000-0000-7000-8000-00000000000a', 'owner@t002-alpha.test', 'Owner A', 'active'),
    ('00000000-0000-7000-8000-0000000000bf', '00000000-0000-7000-8000-00000000000b', 'owner@t002-beta.test',  'Owner B', 'active'),
    ('00000000-0000-7000-8000-0000000000be', '00000000-0000-7000-8000-00000000000b', 'mgr@t002-beta.test',    'Manager B', 'active'),
    ('00000000-0000-7000-8000-0000000000bd', '00000000-0000-7000-8000-00000000000b', 'desk@t002-beta.test',   'Desk B', 'active');
INSERT INTO core.user_roles (tenant_id, user_id, role_code) VALUES
    ('00000000-0000-7000-8000-00000000000a', '00000000-0000-7000-8000-0000000000af', 'owner'),
    ('00000000-0000-7000-8000-00000000000b', '00000000-0000-7000-8000-0000000000bf', 'owner'),
    ('00000000-0000-7000-8000-00000000000b', '00000000-0000-7000-8000-0000000000be', 'branch_manager'),
    ('00000000-0000-7000-8000-00000000000b', '00000000-0000-7000-8000-0000000000bd', 'receptionist');
INSERT INTO core.user_branches (tenant_id, user_id, branch_id) VALUES
    ('00000000-0000-7000-8000-00000000000b', '00000000-0000-7000-8000-0000000000be', '00000000-0000-7000-8000-0000000000b1');

-- ---- Layer 3a: composite keys. Even the owner cannot link A's user to B's branch.
DO $$ BEGIN
    INSERT INTO core.user_branches VALUES ('00000000-0000-7000-8000-00000000000a', '00000000-0000-7000-8000-0000000000af', '00000000-0000-7000-8000-0000000000b1');
    RAISE EXCEPTION 'FAIL: a row links two tenants';
EXCEPTION WHEN foreign_key_violation THEN NULL;
END $$;

-- ---- Layer 3b: RLS alone, as the function owner with no function in between.
SET LOCAL ROLE rivecore_exec;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM core.branches) OR EXISTS (SELECT 1 FROM core.tenants) THEN
        RAISE EXCEPTION 'FAIL: rows visible without a tenant context (must fail closed)';
    END IF;
    PERFORM set_config('app.tenant_id', '00000000-0000-7000-8000-00000000000a', true);
    IF (SELECT count(*) FROM core.branches) <> 1 OR (SELECT count(*) FROM core.tenants) <> 1 OR (SELECT count(*) FROM core.users) <> 1 THEN
        RAISE EXCEPTION 'FAIL: RLS shows other tenants';
    END IF;
    UPDATE core.branches SET name = 'Hacked' WHERE id = '00000000-0000-7000-8000-0000000000b1';
    IF FOUND THEN RAISE EXCEPTION 'FAIL: RLS allowed a cross-tenant update'; END IF;
    BEGIN
        INSERT INTO core.branches (tenant_id, name, timezone) VALUES ('00000000-0000-7000-8000-00000000000b', 'Planted', 'UTC');
        RAISE EXCEPTION 'FAIL: RLS allowed a cross-tenant insert';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    PERFORM set_config('app.tenant_id', '', true);
END $$;
RESET ROLE;

-- ---- Layer 2 and the API's own view, as the API role.
SET LOCAL ROLE rivecore_app;
DO $$
DECLARE
    a uuid := '00000000-0000-7000-8000-00000000000a'; a_owner uuid := '00000000-0000-7000-8000-0000000000af'; a1 uuid := '00000000-0000-7000-8000-0000000000a1';
    b uuid := '00000000-0000-7000-8000-00000000000b'; b_owner uuid := '00000000-0000-7000-8000-0000000000bf';
    b_mgr uuid := '00000000-0000-7000-8000-0000000000be'; b_desk uuid := '00000000-0000-7000-8000-0000000000bd';
    b1 uuid := '00000000-0000-7000-8000-0000000000b1'; b2 uuid := '00000000-0000-7000-8000-0000000000b2';
    ok jsonb := '{"name":"Renamed","timezone":"UTC"}'; r jsonb; h text;
BEGIN
    BEGIN PERFORM 1 FROM core.branches; RAISE EXCEPTION 'FAIL: the API role can read a table';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM core.has_permission('branch.all'); RAISE EXCEPTION 'FAIL: the API role can call a helper';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;

    -- No context: every function refuses.
    BEGIN PERFORM app.tenant_get(); RAISE EXCEPTION 'FAIL: tenant_get without context';
    EXCEPTION WHEN SQLSTATE 'RC401' THEN NULL; END;
    BEGIN PERFORM app.branch_list(); RAISE EXCEPTION 'FAIL: branch_list without context';
    EXCEPTION WHEN SQLSTATE 'RC401' THEN NULL; END;
    BEGIN PERFORM app.branch_save(NULL, NULL, ok); RAISE EXCEPTION 'FAIL: branch_save without context';
    EXCEPTION WHEN SQLSTATE 'RC401' THEN NULL; END;

    -- Clinic A's owner sees clinic A only.
    PERFORM set_config('app.tenant_id', a::text, true), set_config('app.user_id', a_owner::text, true);
    r := app.tenant_get();
    IF r ->> 'name' <> 'Alpha Dental' OR r -> 'features' ? 'pharmacy' OR NOT r -> 'user' -> 'permissions' ? 'settings.manage' THEN
        RAISE EXCEPTION 'FAIL: tenant_get returned %', r; END IF;
    r := app.branch_list();
    IF jsonb_array_length(r) <> 1 OR r -> 0 ->> 'id' <> a1::text THEN RAISE EXCEPTION 'FAIL: branch_list returned %', r; END IF;
    BEGIN PERFORM app.branch_save(b1, 1, ok); RAISE EXCEPTION 'FAIL: A changed B''s branch';
    EXCEPTION WHEN SQLSTATE 'RC404' THEN NULL; END;

    -- A's user with B's tenant (a forged mix) is nobody.
    PERFORM set_config('app.tenant_id', b::text, true);
    BEGIN PERFORM app.tenant_get(); RAISE EXCEPTION 'FAIL: mixed context read';
    EXCEPTION WHEN SQLSTATE 'RC401' THEN NULL; END;
    BEGIN PERFORM app.branch_list(); RAISE EXCEPTION 'FAIL: mixed context list';
    EXCEPTION WHEN SQLSTATE 'RC401' THEN NULL; END;
    BEGIN PERFORM app.branch_save(b1, 1, ok); RAISE EXCEPTION 'FAIL: mixed context write';
    EXCEPTION WHEN SQLSTATE 'RC403' THEN NULL; END;
    PERFORM set_config('app.tenant_id', a::text, true);

    -- Version check, then the plan limit (Starter: one branch).
    r := app.branch_save(a1, 1, ok);
    IF (r ->> 'version')::int <> 2 THEN RAISE EXCEPTION 'FAIL: version is %', r; END IF;
    BEGIN PERFORM app.branch_save(a1, 1, ok); RAISE EXCEPTION 'FAIL: stale version accepted';
    EXCEPTION WHEN SQLSTATE 'RC409' THEN NULL; END;
    BEGIN PERFORM app.branch_save(NULL, NULL, '{"name":"Second","timezone":"UTC"}'); RAISE EXCEPTION 'FAIL: plan limit ignored';
    EXCEPTION WHEN SQLSTATE 'RC403' THEN GET STACKED DIAGNOSTICS h = PG_EXCEPTION_HINT;
        IF h <> 'plan_limit' THEN RAISE EXCEPTION 'FAIL: expected plan_limit, got %', h; END IF; END;
    BEGIN PERFORM app.branch_save(a1, 2, '{"name":"Main","timezone":"Mars/Base"}'); RAISE EXCEPTION 'FAIL: bad time zone accepted';
    EXCEPTION WHEN SQLSTATE 'RC400' THEN NULL; END;

    -- Branch scope inside clinic B: the manager has B1 only and cannot add branches; the desk has neither.
    PERFORM set_config('app.tenant_id', b::text, true), set_config('app.user_id', b_mgr::text, true);
    IF jsonb_array_length(app.branch_list()) <> 1 THEN RAISE EXCEPTION 'FAIL: manager sees other branches'; END IF;
    PERFORM app.branch_save(b1, 1, ok);
    BEGIN PERFORM app.branch_save(b2, 1, ok); RAISE EXCEPTION 'FAIL: manager changed another branch';
    EXCEPTION WHEN SQLSTATE 'RC404' THEN NULL; END;
    BEGIN PERFORM app.branch_save(NULL, NULL, '{"name":"Third","timezone":"UTC"}'); RAISE EXCEPTION 'FAIL: manager added a branch';
    EXCEPTION WHEN SQLSTATE 'RC403' THEN NULL; END;
    PERFORM set_config('app.user_id', b_desk::text, true);
    BEGIN PERFORM app.branch_save(b1, 2, ok); RAISE EXCEPTION 'FAIL: receptionist changed settings';
    EXCEPTION WHEN SQLSTATE 'RC403' THEN NULL; END;

    -- The owner can add one; duplicate names are refused.
    PERFORM set_config('app.user_id', b_owner::text, true);
    PERFORM app.branch_save(NULL, NULL, '{"name":"Third","timezone":"UTC"}');
    BEGIN PERFORM app.branch_save(NULL, NULL, '{"name":"third","timezone":"UTC"}'); RAISE EXCEPTION 'FAIL: duplicate name accepted';
    EXCEPTION WHEN SQLSTATE 'RC409' THEN NULL; END;
END $$;
RESET ROLE;

-- ---- Every write left an audit row and an event; the audit log cannot be changed.
DO $$ BEGIN
    IF (SELECT count(*) FROM core.audit_log WHERE tenant_id IN ('00000000-0000-7000-8000-00000000000a', '00000000-0000-7000-8000-00000000000b')) <> 3
       OR (SELECT count(*) FROM core.outbox WHERE tenant_id IN ('00000000-0000-7000-8000-00000000000a', '00000000-0000-7000-8000-00000000000b')) <> 3 THEN
        RAISE EXCEPTION 'FAIL: expected 3 audit rows and 3 events';
    END IF;
    BEGIN DELETE FROM core.audit_log; RAISE EXCEPTION 'FAIL: audit rows deleted';
    EXCEPTION WHEN SQLSTATE 'RC403' THEN NULL; END;
END $$;

-- ---- Read-only clinics can read but not write; suspended clinics can do neither (10.3).
UPDATE core.tenants SET status = 'read_only' WHERE id = '00000000-0000-7000-8000-00000000000a';
UPDATE core.tenants SET status = 'suspended' WHERE id = '00000000-0000-7000-8000-00000000000b';
SET LOCAL ROLE rivecore_app;
DO $$ BEGIN
    PERFORM set_config('app.tenant_id', '00000000-0000-7000-8000-00000000000a', true), set_config('app.user_id', '00000000-0000-7000-8000-0000000000af', true);
    PERFORM app.branch_list();
    BEGIN PERFORM app.branch_save('00000000-0000-7000-8000-0000000000a1', 2, '{"name":"X1","timezone":"UTC"}'); RAISE EXCEPTION 'FAIL: read-only clinic wrote';
    EXCEPTION WHEN SQLSTATE 'RC403' THEN NULL; END;
    PERFORM set_config('app.tenant_id', '00000000-0000-7000-8000-00000000000b', true), set_config('app.user_id', '00000000-0000-7000-8000-0000000000bf', true);
    BEGIN PERFORM app.branch_list(); RAISE EXCEPTION 'FAIL: suspended clinic read';
    EXCEPTION WHEN SQLSTATE 'RC403' THEN NULL; END;
    RAISE NOTICE 'ALL CHECKS PASSED';
END $$;
ROLLBACK;
