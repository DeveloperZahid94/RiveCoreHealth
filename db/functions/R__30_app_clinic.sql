-- =============================================================================
-- Clinic profile and branches. Owned by rivecore_exec, so bound by RLS.
-- Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE rivecore_exec;

-- The signed-in user's clinic, own access and enabled modules. Any active staff member.
CREATE OR REPLACE FUNCTION app.tenant_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_staff();
    RETURN (
        SELECT jsonb_build_object(
            'id', t.id, 'name', t.name, 'slug', t.slug, 'status', t.status,
            'currency', t.currency, 'locale', t.locale, 'theme', t.theme, 'trialEndsAt', t.trial_ends_at, 'isDemo', t.is_demo,
            -- What happens next to the account, for those who can do something about it.
            'nextStep', (SELECT jsonb_build_object('status', n.status, 'at', n.at) FROM core.next_step(t.id) n WHERE n.status IS NOT NULL AND n.at < now() + interval '30 days' AND core.has_permission('settings.manage')),
            -- Has a website that anybody can open.
            'website', core.portal_is_open(t.id),
            'supportUntil', (SELECT u.support_until FROM core.users u WHERE u.id = core.current_user_id()),
            'idleMinutes', core.tenant_settings(t.id) #> '{security,idleMinutes}',
            'setupDone', core.tenant_settings(t.id) #> '{setup,done}',
            'features', (SELECT coalesce(jsonb_agg(f.code ORDER BY f.code), '[]') FROM core.features f WHERE core.has_feature(f.code)),
            'user', (SELECT jsonb_build_object(
                        'id', u.id, 'fullName', u.full_name, 'email', u.email,
                        'roles', (SELECT coalesce(jsonb_agg(ur.role_code ORDER BY ur.role_code), '[]') FROM core.user_roles ur WHERE ur.tenant_id = u.tenant_id AND ur.user_id = u.id AND ur.role_code !~ '^support'),
                        'permissions', (SELECT coalesce(jsonb_agg(DISTINCT rp.permission_code), '[]')
                                          FROM core.user_roles ur JOIN core.role_permissions rp ON rp.role_code = ur.role_code
                                         WHERE ur.tenant_id = u.tenant_id AND ur.user_id = u.id))
                     FROM core.users u WHERE u.id = core.current_user_id()))
        FROM core.tenants t WHERE t.id = core.current_tenant());
END $$;

CREATE OR REPLACE FUNCTION app.branch_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_mine uuid[];
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_staff();
    v_mine := core.my_branch_ids();
    RETURN (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', b.id, 'name', b.name, 'timezone', b.timezone, 'phone', b.phone,
            'email', b.email, 'address', b.address, 'portalOpen', b.portal_open, 'version', b.version) ORDER BY lower(b.name)), '[]')
        FROM core.branches b WHERE b.id = ANY (v_mine) AND b.archived_at IS NULL);
END $$;

-- Creates (p_id NULL; needs branch.all) or updates a branch. Returns { id, version }.
CREATE OR REPLACE FUNCTION app.branch_save(p_id uuid, p_version int, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
    v_id uuid := p_id; v_version int;
    v_name text := btrim(p_data ->> 'name'); v_tz text := p_data ->> 'timezone';
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_permission('settings.manage');
    IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = v_tz) THEN
        RAISE EXCEPTION 'Choose a valid time zone' USING ERRCODE = 'RC400', HINT = 'invalid_input';
    END IF;

    IF p_id IS NULL THEN
        PERFORM core.assert_permission('branch.all');
        PERFORM core.assert_limit('branches');
        INSERT INTO core.branches (tenant_id, name, timezone, phone, email, address, portal_open, created_by, updated_by)
        VALUES (core.current_tenant(), v_name, v_tz, p_data ->> 'phone', p_data ->> 'email', p_data ->> 'address', coalesce((p_data ->> 'portalOpen')::boolean, true),
                core.current_user_id(), core.current_user_id())
        RETURNING id, version INTO v_id, v_version;
        PERFORM core.audit('branch.created', 'branch', v_id, p_data, v_id);
    ELSE
        PERFORM core.assert_branch(p_id);
        UPDATE core.branches
           SET name = v_name, timezone = v_tz, phone = p_data ->> 'phone', email = p_data ->> 'email',
               address = p_data ->> 'address', portal_open = coalesce((p_data ->> 'portalOpen')::boolean, portal_open), updated_by = core.current_user_id()
         WHERE id = p_id AND version = p_version AND archived_at IS NULL
        RETURNING version INTO v_version;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Someone else changed this branch. Reload to see the latest version.'
                USING ERRCODE = 'RC409', HINT = 'version_conflict';
        END IF;
        PERFORM core.audit('branch.updated', 'branch', p_id, p_data, p_id);
    END IF;
    PERFORM core.emit('branch.changed', jsonb_build_object('id', v_id), v_id);
    RETURN jsonb_build_object('id', v_id, 'version', v_version);
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'A branch with this name already exists' USING ERRCODE = 'RC409', HINT = 'duplicate';
END $$;

COMMIT;
