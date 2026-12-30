-- =============================================================================
-- Super Admin console (docs 1.7 SA). No function here reads patient data (T-9).
-- Roles: super_admin does everything; billing manages plans and subscriptions;
-- support looks. Helpers live in `auth`, where the API cannot call them.
-- Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

-- The signed-in admin, checked against live data. With roles: one of them is required.
CREATE OR REPLACE FUNCTION auth.require_admin(VARIADIC p_roles text[] DEFAULT '{}') RETURNS uuid
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_id uuid := nullif(current_setting('app.platform_admin_id', true), '')::uuid; v_role text;
BEGIN
    SELECT role INTO v_role FROM core.platform_admins WHERE id = v_id AND status = 'active';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Please sign in' USING ERRCODE = 'RC401', HINT = 'session_ended';
    END IF;
    IF cardinality(p_roles) > 0 AND v_role <> 'super_admin' AND NOT v_role = ANY (p_roles) THEN
        RAISE EXCEPTION 'Your role does not allow this' USING ERRCODE = 'RC403', HINT = 'permission_denied';
    END IF;
    RETURN v_id;
END $$;

-- What the platform does to a clinic is in both logs: the platform's and the clinic's own.
CREATE OR REPLACE FUNCTION auth.platform_log(p_action text, p_entity_type text, p_entity_id uuid, p_changes jsonb DEFAULT '{}', p_tenant uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_admin uuid := nullif(current_setting('app.platform_admin_id', true), '')::uuid;
BEGIN
    INSERT INTO core.platform_audit (admin_id, about_tenant, action, entity_type, entity_id, changes, ip, request_id)
    VALUES (v_admin, p_tenant, p_action, p_entity_type, p_entity_id, p_changes, core.current_ip(), core.current_request_id());
    IF p_tenant IS NOT NULL THEN
        INSERT INTO core.audit_log (tenant_id, actor_type, actor_id, action, entity_type, entity_id, changes, request_id)
        VALUES (p_tenant, 'platform_admin', v_admin, p_action, p_entity_type, p_entity_id, p_changes, core.current_request_id());
    END IF;
END $$;

CREATE OR REPLACE FUNCTION auth.conflict(p_what text) RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION 'Someone else changed this %. Reload to see the latest version.', p_what USING ERRCODE = 'RC409', HINT = 'version_conflict';
END $$;

-- ---- Me, overview, reference data ---------------------------------------------------

CREATE OR REPLACE FUNCTION plat.me_get() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT jsonb_build_object('id', id, 'email', email, 'fullName', full_name, 'role', role) FROM core.platform_admins WHERE id = auth.require_admin() $$;

CREATE OR REPLACE FUNCTION plat.overview_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin();
    RETURN jsonb_build_object(
        'byStatus', (SELECT coalesce(jsonb_object_agg(status, n), '{}') FROM (SELECT status, count(*) n FROM core.tenants WHERE NOT is_demo GROUP BY status) s),
        'demos', (SELECT count(*) FROM core.tenants WHERE is_demo),
        -- What the calendar will do to paying clinics in the next two weeks.
        'nextSteps', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'status', t.status, 'next', n.status, 'at', n.at) ORDER BY n.at), '[]')
                        FROM core.tenants t CROSS JOIN LATERAL core.next_step(t.id) n WHERE t.status <> 'trial' AND n.at < now() + interval '14 days'),
        'failingJobs', (SELECT count(*) FROM core.job_runs WHERE failures > 0),
        'ticketsOpen', (SELECT count(*) FROM core.tickets WHERE status = 'open'),
        'supportWaiting', (SELECT count(*) FROM core.support_grants g WHERE g.status = 'asked' AND g.expires_at > now() AND core.tenant_settings(g.tenant_id) #>> '{security,supportBy}' = 'platform' AND g.admin_id <> auth.require_admin()),
        'trialsEnding', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'trialEndsAt', t.trial_ends_at) ORDER BY t.trial_ends_at), '[]')
                           FROM (SELECT * FROM core.tenants WHERE status = 'trial' AND trial_ends_at < now() + interval '14 days'
                                 ORDER BY trial_ends_at LIMIT 10) t));
END $$;

CREATE OR REPLACE FUNCTION plat.reference_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin();
    RETURN jsonb_build_object(
        'features', (SELECT jsonb_agg(jsonb_build_object('code', code, 'name', name, 'requires', requires) ORDER BY name) FROM core.features),
        'categories', (SELECT jsonb_agg(jsonb_build_object('code', code, 'name', name, 'feature', feature_code) ORDER BY position) FROM core.clinic_categories WHERE is_active));
END $$;

-- ---- Plans ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION plat.plan_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin();
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
                'code', p.code, 'name', p.name, 'maxBranches', p.max_branches, 'maxStaff', p.max_staff, 'maxStorageMb', p.max_storage_mb,
                'isActive', p.is_active, 'version', p.version,
                'features', (SELECT coalesce(jsonb_agg(f.feature_code ORDER BY f.feature_code), '[]') FROM core.plan_features f WHERE f.plan_code = p.code),
                'clinics', (SELECT count(*) FROM core.tenants t WHERE t.plan_code = p.code AND t.status <> 'closed'))
                ORDER BY p.max_staff, p.name), '[]')
            FROM core.subscription_plans p);
END $$;

-- p_version NULL creates the plan. Changes reach its clinics at once.
CREATE OR REPLACE FUNCTION plat.plan_save(p_code text, p_version int, p_data jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_features text[] := ARRAY(SELECT jsonb_array_elements_text(p_data -> 'features')); v_missing text;
BEGIN
    PERFORM auth.require_admin('billing');
    SELECT n.name INTO v_missing FROM core.features f JOIN core.features n ON n.code = f.requires
     WHERE f.code = ANY (v_features) AND NOT f.requires = ANY (v_features) LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'Also include the % module: another one needs it', v_missing USING ERRCODE = 'RC422', HINT = 'feature_required';
    END IF;
    IF p_version IS NULL THEN
        INSERT INTO core.subscription_plans (code, name, max_branches, max_staff, max_storage_mb, is_active)
        VALUES (p_code, btrim(p_data ->> 'name'), (p_data ->> 'maxBranches')::int, (p_data ->> 'maxStaff')::int,
                (p_data ->> 'maxStorageMb')::int, (p_data ->> 'isActive')::boolean);
    ELSE
        UPDATE core.subscription_plans
           SET name = btrim(p_data ->> 'name'), max_branches = (p_data ->> 'maxBranches')::int, max_staff = (p_data ->> 'maxStaff')::int,
               max_storage_mb = (p_data ->> 'maxStorageMb')::int, is_active = (p_data ->> 'isActive')::boolean
         WHERE code = p_code AND version = p_version;
        IF NOT FOUND THEN PERFORM auth.conflict('plan'); END IF;
        DELETE FROM core.plan_features WHERE plan_code = p_code AND NOT feature_code = ANY (v_features);
    END IF;
    INSERT INTO core.plan_features (plan_code, feature_code) SELECT p_code, unnest(v_features) ON CONFLICT DO NOTHING;
    PERFORM auth.platform_log(CASE WHEN p_version IS NULL THEN 'plan.created' ELSE 'plan.updated' END, 'plan', NULL, p_data || jsonb_build_object('code', p_code));
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'A plan with this code already exists' USING ERRCODE = 'RC409', HINT = 'duplicate';
END $$;

-- ---- Clinics -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION plat.tenant_list(p_query text, p_status text, p_cursor uuid, p_limit int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_items jsonb; v_like text := '%' || regexp_replace(lower(btrim(coalesce(p_query, ''))), '([\\%_])', '\\\1', 'g') || '%';
BEGIN
    PERFORM auth.require_admin();
    -- Newest first: ids are in time order.
    SELECT coalesce(jsonb_agg(x.item ORDER BY x.id DESC), '[]') INTO v_items FROM (
        SELECT t.id, jsonb_build_object('id', t.id, 'name', t.name, 'slug', t.slug, 'status', t.status, 'plan', p.name, 'isDemo', t.is_demo,
                 'categories', (SELECT coalesce(jsonb_agg(c.name ORDER BY c.position), '[]') FROM core.tenant_categories tc
                                  JOIN core.clinic_categories c ON c.code = tc.category_code WHERE tc.tenant_id = t.id),
                 'createdAt', t.created_at) AS item
        FROM core.tenants t JOIN core.subscription_plans p ON p.code = t.plan_code
        WHERE (p_status IS NULL OR t.status = p_status) AND (p_cursor IS NULL OR t.id < p_cursor)
          AND (lower(t.name) LIKE v_like OR t.slug LIKE v_like
               OR EXISTS (SELECT 1 FROM core.users u JOIN core.user_roles r ON r.tenant_id = u.tenant_id AND r.user_id = u.id
                           WHERE u.tenant_id = t.id AND r.role_code = 'owner' AND u.email LIKE v_like))
        ORDER BY t.id DESC LIMIT p_limit + 1) x;
    RETURN jsonb_build_object('items', CASE WHEN jsonb_array_length(v_items) > p_limit THEN v_items - p_limit ELSE v_items END,
                              'nextCursor', CASE WHEN jsonb_array_length(v_items) > p_limit THEN v_items -> (p_limit - 1) -> 'id' END);
END $$;

CREATE OR REPLACE FUNCTION plat.tenant_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v jsonb;
BEGIN
    PERFORM auth.require_admin();
    SELECT jsonb_build_object(
        'id', t.id, 'name', t.name, 'slug', t.slug, 'status', t.status, 'statusReason', t.status_reason, 'statusChangedAt', t.status_changed_at,
        'planCode', t.plan_code, 'trialEndsAt', t.trial_ends_at, 'paidUntil', t.paid_until, 'isDemo', t.is_demo, 'demoEndsAt', t.demo_ends_at, 'supportBy', core.tenant_settings(t.id) #>> '{security,supportBy}',
        'nextStep', (SELECT jsonb_build_object('status', n.status, 'at', n.at) FROM core.next_step(t.id) n WHERE n.status IS NOT NULL), 'currency', t.currency, 'theme', t.theme, 'siteTemplate', core.tenant_settings(t.id) #>> '{site,template}',
        'createdAt', t.created_at, 'version', t.version,
        'overrides', jsonb_build_object('maxBranches', t.max_branches, 'maxStaff', t.max_staff, 'maxStorageMb', t.max_storage_mb),
        'categories', (SELECT coalesce(jsonb_agg(category_code), '[]') FROM core.tenant_categories WHERE tenant_id = t.id),
        'featureOverrides', (SELECT coalesce(jsonb_object_agg(feature_code, enabled), '{}') FROM core.tenant_features WHERE tenant_id = t.id),
        'usage', auth.usage_of(t.id),
        'owners', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'fullName', u.full_name, 'email', u.email, 'status', u.status,
                                                                'lastSignInAt', a.last_sign_in_at, 'temporaryUntil', a.password_temporary_until) ORDER BY u.created_at), '[]')
                     FROM core.users u JOIN core.user_roles r ON r.tenant_id = u.tenant_id AND r.user_id = u.id AND r.role_code = 'owner'
                     LEFT JOIN auth.accounts a ON a.user_id = u.id
                    WHERE u.tenant_id = t.id AND u.archived_at IS NULL))
      INTO v FROM core.tenants t WHERE t.id = p_id;
    IF v IS NULL THEN RAISE EXCEPTION 'Clinic not found' USING ERRCODE = 'RC404', HINT = 'not_found'; END IF;
    RETURN v;
END $$;

CREATE OR REPLACE FUNCTION auth.set_categories(p_tenant uuid, p_categories jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_new text;
BEGIN
    DELETE FROM core.tenant_categories WHERE tenant_id = p_tenant AND NOT p_categories ? category_code;
    FOR v_new IN SELECT code FROM core.clinic_categories c WHERE p_categories ? code AND is_active
                    AND NOT EXISTS (SELECT 1 FROM core.tenant_categories x WHERE x.tenant_id = p_tenant AND x.category_code = c.code) ORDER BY position
    LOOP
        PERFORM clinic.apply_pack(p_tenant, v_new); -- a kind of clinic brings its services
    END LOOP;
    INSERT INTO core.tenant_categories (tenant_id, category_code)
    SELECT p_tenant, code FROM core.clinic_categories WHERE p_categories ? code AND is_active ON CONFLICT DO NOTHING;
    IF NOT EXISTS (SELECT 1 FROM core.tenant_categories WHERE tenant_id = p_tenant) THEN
        RAISE EXCEPTION 'Choose at least one kind of clinic' USING ERRCODE = 'RC400', HINT = 'invalid_input';
    END IF;
END $$;

-- Clinic, categories, first branch and the owner's invitation, together (SA-1).
CREATE OR REPLACE FUNCTION plat.tenant_create(p_data jsonb, p_invitation bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_tenant uuid; v_user uuid; v_account uuid; v_email text := lower(btrim(p_data ->> 'ownerEmail')); v_constraint text; v_demo boolean := coalesce((p_data ->> 'demo')::boolean, false);
BEGIN
    PERFORM auth.require_admin('super_admin');
    IF NOT EXISTS (SELECT 1 FROM core.subscription_plans WHERE code = p_data ->> 'planCode' AND is_active) THEN
        RAISE EXCEPTION 'Choose a plan that is on offer' USING ERRCODE = 'RC400', HINT = 'invalid_input';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = p_data ->> 'timezone') THEN
        RAISE EXCEPTION 'Choose a valid time zone' USING ERRCODE = 'RC400', HINT = 'invalid_input';
    END IF;
    INSERT INTO core.tenants (name, slug, plan_code, currency, theme, status, trial_ends_at, is_demo, demo_ends_at)
    VALUES (btrim(p_data ->> 'name'), p_data ->> 'slug', p_data ->> 'planCode', p_data ->> 'currency', p_data ->> 'theme',
            CASE WHEN (p_data ->> 'trialDays')::int > 0 AND NOT v_demo THEN 'trial' ELSE 'active' END,
            CASE WHEN (p_data ->> 'trialDays')::int > 0 AND NOT v_demo THEN now() + make_interval(days => (p_data ->> 'trialDays')::int) END,
            v_demo, CASE WHEN v_demo THEN now() + interval '30 days' END)
    RETURNING id INTO v_tenant;
    PERFORM clinic.prepare_tenant(v_tenant);
    PERFORM auth.set_categories(v_tenant, p_data -> 'categories');
    INSERT INTO core.branches (tenant_id, name, timezone) VALUES (v_tenant, btrim(p_data ->> 'branchName'), p_data ->> 'timezone');
    INSERT INTO core.users (tenant_id, email, full_name) VALUES (v_tenant, v_email, btrim(p_data ->> 'ownerName')) RETURNING id INTO v_user;
    INSERT INTO core.user_roles (tenant_id, user_id, role_code) VALUES (v_tenant, v_user, 'owner');
    INSERT INTO auth.accounts (user_id) VALUES (v_user) RETURNING id INTO v_account;
    IF p_invitation IS NOT NULL THEN PERFORM auth.issue_token(v_account, 'invitation', p_invitation, interval '7 days'); END IF; -- without: a temporary password follows
    IF v_demo THEN PERFORM auth.fill_demo(v_tenant, v_user); END IF; -- invented people and a past to report on (SA-15)
    PERFORM auth.platform_log('clinic.created', 'tenant', v_tenant, p_data - 'ownerName' - 'ownerEmail', v_tenant);
    RETURN jsonb_build_object('id', v_tenant, 'ownerId', v_user, 'email', v_email, 'fullName', btrim(p_data ->> 'ownerName'), 'organisation', btrim(p_data ->> 'name'));
EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint = 'users_email_uq' THEN
        RAISE EXCEPTION 'This email address already belongs to a staff member' USING ERRCODE = 'RC409', HINT = 'email_taken';
    END IF;
    RAISE EXCEPTION 'This web address is already taken' USING ERRCODE = 'RC409', HINT = 'slug_taken';
END $$;

CREATE OR REPLACE FUNCTION plat.tenant_update(p_id uuid, p_version int, p_data jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin('super_admin');
    UPDATE core.tenants SET name = btrim(p_data ->> 'name'), theme = p_data ->> 'theme' WHERE id = p_id AND version = p_version;
    IF NOT FOUND THEN PERFORM auth.conflict('clinic'); END IF;
    PERFORM auth.set_categories(p_id, p_data -> 'categories');
    PERFORM auth.platform_log('clinic.updated', 'tenant', p_id, p_data, p_id);
END $$;

-- Plan, trial end, and this clinic's exceptions to the plan (SA-6). NULL limit = as in the plan;
-- a module not named in "features" = as in the plan. Lowering a limit below what is in use only
-- stops further additions.
CREATE OR REPLACE FUNCTION plat.subscription_set(p_id uuid, p_version int, p_data jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin('billing');
    UPDATE core.tenants
       SET plan_code = p_data ->> 'planCode', trial_ends_at = (p_data ->> 'trialEndsAt')::timestamptz, paid_until = (p_data ->> 'paidUntil')::date,
           max_branches = (p_data ->> 'maxBranches')::int, max_staff = (p_data ->> 'maxStaff')::int, max_storage_mb = (p_data ->> 'maxStorageMb')::int
     WHERE id = p_id AND version = p_version;
    IF NOT FOUND THEN PERFORM auth.conflict('clinic'); END IF;
    DELETE FROM core.tenant_features WHERE tenant_id = p_id AND NOT p_data -> 'features' ? feature_code;
    INSERT INTO core.tenant_features (tenant_id, feature_code, enabled)
    SELECT p_id, key, value::boolean FROM jsonb_each_text(p_data -> 'features')
    ON CONFLICT (tenant_id, feature_code) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now();
    PERFORM auth.platform_log('clinic.subscription_changed', 'tenant', p_id, p_data, p_id);
EXCEPTION WHEN foreign_key_violation THEN
    RAISE EXCEPTION 'Choose a plan that exists' USING ERRCODE = 'RC400', HINT = 'invalid_input';
END $$;

-- The one way a clinic's status changes by hand (T-13). A reason is always given.
CREATE OR REPLACE FUNCTION plat.tenant_status_set(p_id uuid, p_status text, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE t core.tenants%ROWTYPE;
BEGIN
    PERFORM auth.require_admin('super_admin');
    IF length(btrim(coalesce(p_reason, ''))) < 3 THEN
        RAISE EXCEPTION 'Give a reason' USING ERRCODE = 'RC400', HINT = 'invalid_input';
    END IF;
    SELECT * INTO t FROM core.tenants WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Clinic not found' USING ERRCODE = 'RC404', HINT = 'not_found'; END IF;
    IF t.status = p_status THEN
        RAISE EXCEPTION 'The clinic already has this status' USING ERRCODE = 'RC409', HINT = 'status_unchanged';
    END IF;
    -- Otherwise the calendar would undo it within the hour.
    IF (p_status = 'active' AND t.paid_until < (now() AT TIME ZONE 'UTC')::date) OR (p_status = 'trial' AND t.trial_ends_at <= now()) THEN
        RAISE EXCEPTION 'The paid or trial period is over. Record a payment or change the date first.' USING ERRCODE = 'RC422', HINT = 'period_over';
    END IF;
    PERFORM auth.set_status(p_id, p_status, btrim(p_reason), true);
END $$;

-- A fresh link for an owner who has not accepted yet.
CREATE OR REPLACE FUNCTION plat.owner_invite(p_tenant uuid, p_user uuid, p_invitation bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p auth.people%ROWTYPE;
BEGIN
    PERFORM auth.require_admin('super_admin');
    SELECT * INTO p FROM auth.people WHERE realm = 'staff' AND tenant_id = p_tenant AND subject_id = p_user AND status = 'invited'
       AND EXISTS (SELECT 1 FROM core.user_roles r WHERE r.tenant_id = p_tenant AND r.user_id = p_user AND r.role_code = 'owner');
    IF NOT FOUND THEN RAISE EXCEPTION 'There is no open invitation for this person' USING ERRCODE = 'RC404', HINT = 'not_found'; END IF;
    PERFORM auth.issue_token(p.account_id, 'invitation', p_invitation, interval '7 days');
    PERFORM auth.platform_log('clinic.owner_invited', 'user', p_user, '{}', p_tenant);
    RETURN jsonb_build_object('email', p.email, 'fullName', p.full_name, 'organisation', p.organisation);
END $$;

-- A password handed over instead of the email (CS-5). Only while the owner has none of their own: after that it
-- would open a clinic without its consent (SA-9). It ends the open links and works for 7 days.
CREATE OR REPLACE FUNCTION plat.owner_temporary_password(p_tenant uuid, p_user uuid, p_password_hash text) RETURNS timestamptz
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_account uuid; v_until timestamptz := now() + interval '7 days';
BEGIN
    PERFORM auth.require_admin('super_admin');
    SELECT p.account_id INTO v_account FROM auth.people p WHERE p.realm = 'staff' AND p.tenant_id = p_tenant AND p.subject_id = p_user AND p.status = 'invited'
       AND EXISTS (SELECT 1 FROM core.user_roles r WHERE r.tenant_id = p_tenant AND r.user_id = p_user AND r.role_code = 'owner');
    IF NOT FOUND THEN RAISE EXCEPTION 'This owner has their own password already. "Forgot password" on the sign-in page gives them a new one.' USING ERRCODE = 'RC404', HINT = 'not_found'; END IF;
    UPDATE auth.accounts SET password_hash = p_password_hash, password_temporary_until = v_until, password_changed_at = now(), failed_count = 0, locked_until = NULL WHERE id = v_account;
    UPDATE auth.one_time_tokens SET used_at = now() WHERE account_id = v_account AND used_at IS NULL;
    PERFORM auth.platform_log('clinic.owner_password', 'user', p_user, '{}', p_tenant);
    RETURN v_until;
END $$;

-- ---- Platform admins (SA-11) ----------------------------------------------------------------

CREATE OR REPLACE FUNCTION plat.admin_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin('super_admin');
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
                'id', p.id, 'email', p.email, 'fullName', p.full_name, 'role', p.role, 'status', p.status, 'version', p.version,
                'twoStep', a.totp_confirmed_at IS NOT NULL, 'lastSignInAt', a.last_sign_in_at,
                'sessions', (SELECT count(*) FROM auth.sessions s WHERE s.account_id = a.id AND s.ended_at IS NULL AND s.expires_at > now()))
                ORDER BY lower(p.full_name)), '[]')
            FROM core.platform_admins p JOIN auth.accounts a ON a.admin_id = p.id);
END $$;

-- Also used by the command line for the first Super Admin (tools/platform/create-admin.mjs).
CREATE OR REPLACE FUNCTION auth.create_admin(p_email text, p_full_name text, p_role text, p_invitation bytea) RETURNS uuid
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_id uuid; v_account uuid;
BEGIN
    INSERT INTO core.platform_admins (email, full_name, role) VALUES (lower(btrim(p_email)), btrim(p_full_name), p_role) RETURNING id INTO v_id;
    INSERT INTO auth.accounts (admin_id) VALUES (v_id) RETURNING id INTO v_account;
    PERFORM auth.issue_token(v_account, 'invitation', p_invitation, interval '7 days');
    PERFORM auth.platform_log('admin.invited', 'platform_admin', v_id, jsonb_build_object('role', p_role));
    RETURN v_id;
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'This person is already on the platform team' USING ERRCODE = 'RC409', HINT = 'email_taken';
END $$;

CREATE OR REPLACE FUNCTION plat.admin_invite(p_email text, p_full_name text, p_role text, p_invitation bytea) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin('super_admin');
    RETURN auth.create_admin(p_email, p_full_name, p_role, p_invitation);
END $$;

CREATE OR REPLACE FUNCTION auth.other_admin(p_id uuid) RETURNS uuid
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v uuid;
BEGIN
    IF auth.require_admin('super_admin') = p_id THEN
        RAISE EXCEPTION 'Ask another Super Admin to change your own access' USING ERRCODE = 'RC422', HINT = 'own_access';
    END IF;
    SELECT id INTO v FROM auth.accounts WHERE admin_id = p_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Not found' USING ERRCODE = 'RC404', HINT = 'not_found'; END IF;
    RETURN v;
END $$;

CREATE OR REPLACE FUNCTION plat.admin_reinvite(p_id uuid, p_invitation bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_account uuid := auth.other_admin(p_id); v jsonb;
BEGIN
    SELECT jsonb_build_object('email', email, 'fullName', full_name) INTO v FROM core.platform_admins WHERE id = p_id AND status = 'invited';
    IF v IS NULL THEN RAISE EXCEPTION 'There is no open invitation for this person' USING ERRCODE = 'RC404', HINT = 'not_found'; END IF;
    PERFORM auth.issue_token(v_account, 'invitation', p_invitation, interval '7 days');
    PERFORM auth.platform_log('admin.invited', 'platform_admin', p_id);
    RETURN v;
END $$;

-- Nobody changes their own access, so at least one active Super Admin always remains:
-- the lock makes two admins who disable each other take turns.
CREATE OR REPLACE FUNCTION plat.admin_update(p_id uuid, p_version int, p_role text, p_enabled boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_account uuid; v_role text;
BEGIN
    PERFORM 1 FROM core.platform_admins WHERE role = 'super_admin' ORDER BY id FOR UPDATE;
    SELECT role INTO v_role FROM core.platform_admins WHERE id = p_id;
    v_account := auth.other_admin(p_id);
    UPDATE core.platform_admins
       SET role = p_role, status = CASE WHEN NOT p_enabled THEN 'disabled' WHEN status = 'disabled' THEN
                                             (SELECT CASE WHEN password_hash IS NULL THEN 'invited' ELSE 'active' END FROM auth.accounts WHERE id = v_account)
                                        ELSE status END
     WHERE id = p_id AND version = p_version;
    IF NOT FOUND THEN PERFORM auth.conflict('person'); END IF;
    IF NOT p_enabled THEN PERFORM auth.end_sessions(v_account, 'disabled'); END IF;
    IF NOT p_enabled OR v_role <> p_role THEN PERFORM auth.support_close_all(p_id); END IF;
    PERFORM auth.platform_log('admin.updated', 'platform_admin', p_id, jsonb_build_object('role', p_role, 'enabled', p_enabled));
END $$;

-- For a lost phone: signs the person out and has them set up two-step sign-in again.
CREATE OR REPLACE FUNCTION plat.admin_two_step_reset(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_account uuid := auth.other_admin(p_id);
BEGIN
    PERFORM auth.clear_totp(v_account);
    PERFORM auth.end_sessions(v_account, 'two_step_reset');
    PERFORM auth.platform_log('admin.two_step_reset', 'platform_admin', p_id);
END $$;

CREATE OR REPLACE FUNCTION plat.admin_sign_out(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.end_sessions(auth.other_admin(p_id), 'ended_by_admin');
    PERFORM auth.support_close_all(p_id);
    PERFORM auth.platform_log('admin.signed_out', 'platform_admin', p_id);
END $$;

-- ---- Audit -----------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION plat.audit_list(p_tenant uuid, p_cursor uuid, p_limit int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_items jsonb;
BEGIN
    PERFORM auth.require_admin();
    SELECT coalesce(jsonb_agg(x.item ORDER BY x.id DESC), '[]') INTO v_items FROM (
        SELECT a.id, jsonb_build_object('id', a.id, 'at', a.created_at, 'action', a.action, 'admin', p.full_name, 'clinic', t.name,
                                        'reason', a.changes ->> 'reason') AS item
        FROM core.platform_audit a LEFT JOIN core.platform_admins p ON p.id = a.admin_id LEFT JOIN core.tenants t ON t.id = a.about_tenant
        WHERE (p_tenant IS NULL OR a.about_tenant = p_tenant) AND (p_cursor IS NULL OR a.id < p_cursor)
        ORDER BY a.id DESC LIMIT p_limit + 1) x;
    RETURN jsonb_build_object('items', CASE WHEN jsonb_array_length(v_items) > p_limit THEN v_items - p_limit ELSE v_items END,
                              'nextCursor', CASE WHEN jsonb_array_length(v_items) > p_limit THEN v_items -> (p_limit - 1) -> 'id' END);
END $$;

COMMIT;
