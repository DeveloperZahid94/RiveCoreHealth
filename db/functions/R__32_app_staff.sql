-- =============================================================================
-- Staff, practitioners and schedules. A branch manager reaches only people who work solely
-- in the manager's branches, and never someone with clinic-wide access; only an owner makes
-- or changes an owner. Owned by rivecore_exec, so bound by RLS. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
-- Do these roles bring this module?
CREATE OR REPLACE FUNCTION core.roles_open(p_roles text[], p_module text) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT EXISTS (SELECT 1 FROM core.module_permissions x JOIN core.role_permissions rp ON rp.permission_code = x.permission_code
                      WHERE x.module_code = p_module AND x.opens AND rp.role_code = ANY (p_roles)) $$;
-- Whoever works for the whole clinic adds any module; a branch manager only those they have themselves.
CREATE OR REPLACE FUNCTION core.may_add_module(p_module text) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT core.has_permission('staff.manage') AND (core.has_permission('branch.all')
          OR NOT EXISTS (SELECT 1 FROM core.module_permissions x WHERE x.module_code = p_module AND x.given AND NOT core.has_permission(x.permission_code))) $$;
SET LOCAL ROLE rivecore_exec;

-- Roles (and which work in every branch), modules and specialties, for the forms.
CREATE OR REPLACE FUNCTION app.staff_reference_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_staff();
    RETURN jsonb_build_object(
        'roles', (SELECT jsonb_agg(jsonb_build_object('code', r.code, 'name', r.name, 'everyBranch', EXISTS (
                            SELECT 1 FROM core.role_permissions rp WHERE rp.role_code = r.code AND rp.permission_code = 'branch.all'))
                    ORDER BY array_position(ARRAY['owner', 'admin', 'branch_manager', 'doctor', 'nurse', 'receptionist', 'pharmacist', 'inventory_manager', 'cashier', 'accountant'], r.code))
                    FROM core.roles r WHERE r.code !~ '^support'),
        -- What a person can be given or not, which roles bring it, and whether this person may add it.
        'modules', (SELECT jsonb_agg(jsonb_build_object('code', m.code, 'needsPatients', m.needs_patients,
                            'inPlan', m.features = '{}' OR EXISTS (SELECT 1 FROM unnest(m.features) f WHERE core.has_feature(f)),
                            'roles', (SELECT coalesce(jsonb_agg(r.code ORDER BY r.code), '[]') FROM core.roles r WHERE r.code !~ '^support' AND core.roles_open(ARRAY[r.code], m.code)),
                            'mayAdd', core.may_add_module(m.code)) ORDER BY m.position) FROM core.modules m),
        'specialties', (SELECT jsonb_agg(jsonb_build_object('code', s.code, 'name', s.name) ORDER BY s.name) FROM clinic.specialties s),
        -- For who may add people: how many the plan includes.
        'places', CASE WHEN core.has_permission('staff.manage') THEN jsonb_build_object('used', core.staff_count(), 'max', (SELECT max_staff FROM core.tenant_limits(core.current_tenant()))) END);
END $$;

COMMIT;

-- ---- Internal checks, SECURITY INVOKER: still under RLS as the calling function's owner ------
BEGIN;
-- May the current user manage somebody with these roles and branches?
CREATE OR REPLACE FUNCTION core.can_manage(p_roles text[], p_branches uuid[]) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT ('owner' <> ALL (p_roles) OR EXISTS (SELECT 1 FROM core.user_roles WHERE tenant_id = core.current_tenant() AND user_id = core.current_user_id() AND role_code = 'owner'))
       AND (core.has_permission('branch.all')
            OR (NOT EXISTS (SELECT 1 FROM core.role_permissions WHERE role_code = ANY (p_roles) AND permission_code = 'branch.all')
                AND cardinality(p_branches) > 0 AND p_branches <@ core.my_branch_ids()))
$$;
CREATE OR REPLACE FUNCTION core.can_manage_user(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (SELECT 1 FROM core.users WHERE tenant_id = core.current_tenant() AND id = p_user AND archived_at IS NULL AND support_until IS NULL)
       AND core.can_manage(ARRAY(SELECT role_code FROM core.user_roles WHERE tenant_id = core.current_tenant() AND user_id = p_user),
                           ARRAY(SELECT branch_id FROM core.user_branches WHERE tenant_id = core.current_tenant() AND user_id = p_user))
$$;
CREATE OR REPLACE FUNCTION core.assert_manage_user(p_user uuid) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_permission('staff.manage');
    IF NOT core.can_manage_user(p_user) THEN PERFORM core.raise_stale(false, 'person'); END IF;
END $$;

-- Stores how the modules of a person differ from what the roles bring; p_modules NULL: as they were.
CREATE OR REPLACE FUNCTION core.user_modules_set(p_user uuid, p_roles text[], p_modules jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_old text[]; v_new jsonb; v_patients boolean;
BEGIN
    v_old := ARRAY(SELECT module_code FROM core.user_modules WHERE tenant_id = v_t AND user_id = p_user AND allowed);
    IF p_modules IS NULL THEN
        p_modules := (SELECT coalesce(jsonb_agg(jsonb_build_object('code', module_code, 'on', allowed)), '[]') FROM core.user_modules WHERE tenant_id = v_t AND user_id = p_user);
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_modules) x WHERE NOT EXISTS (SELECT 1 FROM core.modules m WHERE m.code = x ->> 'code'))
       OR (SELECT count(*) <> count(DISTINCT x ->> 'code') FROM jsonb_array_elements(p_modules) x) THEN
        RAISE EXCEPTION 'Unknown module' USING ERRCODE = 'RC400', HINT = 'invalid_input';
    END IF;
    -- An owner sees everything the roles bring: nobody can lock an owner out.
    SELECT coalesce(jsonb_agg(x ORDER BY x ->> 'code'), '[]') INTO v_new FROM jsonb_array_elements(p_modules) x
     WHERE 'owner' <> ALL (p_roles) AND (x ->> 'on')::boolean <> core.roles_open(p_roles, x ->> 'code');
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_new) x WHERE (x ->> 'on')::boolean AND x ->> 'code' <> ALL (v_old) AND NOT core.may_add_module(x ->> 'code')) THEN
        RAISE EXCEPTION 'You can only add modules you use yourself' USING ERRCODE = 'RC403', HINT = 'permission_denied';
    END IF;
    -- Visits without patients would lead nowhere. An accountant reads invoices without them: that is what the role brings.
    v_patients := coalesce((SELECT (x ->> 'on')::boolean FROM jsonb_array_elements(v_new) x WHERE x ->> 'code' = 'patients'), core.roles_open(p_roles, 'patients'));
    IF NOT v_patients AND EXISTS (
        SELECT 1 FROM core.modules m LEFT JOIN jsonb_array_elements(v_new) x ON x ->> 'code' = m.code
         WHERE m.needs_patients AND coalesce((x ->> 'on')::boolean, core.roles_open(p_roles, m.code))
           AND ((x ->> 'on')::boolean OR core.roles_open(p_roles, 'patients'))) THEN
        RAISE EXCEPTION 'Appointments, visits, billing and the pharmacy need the module Patients' USING ERRCODE = 'RC422', HINT = 'needs_patients';
    END IF;
    DELETE FROM core.user_modules WHERE tenant_id = v_t AND user_id = p_user;
    INSERT INTO core.user_modules (tenant_id, user_id, module_code, allowed) SELECT v_t, p_user, x ->> 'code', (x ->> 'on')::boolean FROM jsonb_array_elements(v_new) x;
    RETURN v_new;
END $$;

SET LOCAL ROLE rivecore_exec;

CREATE OR REPLACE FUNCTION app.staff_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_permission('staff.manage');
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
                'id', u.id, 'fullName', u.full_name, 'email', u.email, 'status', u.status, 'version', u.version,
                'roles', (SELECT coalesce(jsonb_agg(r.role_code ORDER BY r.role_code), '[]') FROM core.user_roles r WHERE r.tenant_id = u.tenant_id AND r.user_id = u.id),
                'branchIds', (SELECT coalesce(jsonb_agg(b.branch_id), '[]') FROM core.user_branches b WHERE b.tenant_id = u.tenant_id AND b.user_id = u.id),
                'modules', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', m.module_code, 'on', m.allowed) ORDER BY m.module_code), '[]') FROM core.user_modules m WHERE m.tenant_id = u.tenant_id AND m.user_id = u.id),
                'twoStep', coalesce(a.two_step, false), 'lastSignInAt', a.last_sign_in_at, 'temporaryUntil', a.temporary_until,
                'practitioner', (SELECT jsonb_build_object(
                        'id', p.id, 'title', p.title, 'registrationNo', p.registration_no, 'portalVisible', p.portal_visible, 'about', p.about, 'hasPhoto', p.photo_file_id IS NOT NULL, 'active', p.archived_at IS NULL, 'version', p.version,
                        'specialties', (SELECT coalesce(jsonb_agg(x.specialty_code), '[]') FROM clinic.practitioner_specialties x WHERE x.tenant_id = p.tenant_id AND x.practitioner_id = p.id),
                        'services', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.service_id, 'price', x.price::text)), '[]') FROM clinic.practitioner_services x WHERE x.tenant_id = p.tenant_id AND x.practitioner_id = p.id))
                      FROM clinic.practitioners p WHERE p.tenant_id = u.tenant_id AND p.user_id = u.id))
                ORDER BY u.status = 'disabled', lower(u.full_name)), '[]')
            FROM core.users u LEFT JOIN core.account_states() a ON a.user_id = u.id
            WHERE u.tenant_id = core.current_tenant() AND core.can_manage_user(u.id));
END $$;

-- p_id NULL: adds the person and invites them; returns what the email needs. Without p_invitation the
-- API gives a temporary password in the same transaction (app.staff_temporary_password). The address
-- cannot be changed later: it is how the person signs in.
CREATE OR REPLACE FUNCTION app.staff_save(p_id uuid, p_version int, p_data jsonb, p_invitation bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_t uuid := core.current_tenant(); v_id uuid := p_id;
    v_roles text[] := ARRAY(SELECT DISTINCT jsonb_array_elements_text(p_data -> 'roles'));
    v_branches uuid[] := ARRAY(SELECT DISTINCT jsonb_array_elements_text(p_data -> 'branchIds')::uuid);
    v_everywhere boolean; v_modules jsonb;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_permission('staff.manage');
    IF p_id IS NOT NULL THEN PERFORM core.assert_manage_user(p_id); END IF;
    IF cardinality(v_roles) = 0 OR (SELECT count(*) FROM core.roles WHERE code = ANY (v_roles) AND code !~ '^support') <> cardinality(v_roles) THEN
        RAISE EXCEPTION 'Choose at least one role' USING ERRCODE = 'RC400', HINT = 'invalid_input';
    END IF;
    IF (SELECT count(*) FROM core.branches WHERE tenant_id = v_t AND id = ANY (v_branches) AND archived_at IS NULL) <> cardinality(v_branches) THEN
        PERFORM core.raise_stale(false, 'branch');
    END IF;
    v_everywhere := EXISTS (SELECT 1 FROM core.role_permissions WHERE role_code = ANY (v_roles) AND permission_code = 'branch.all');
    IF NOT v_everywhere AND cardinality(v_branches) = 0 THEN
        RAISE EXCEPTION 'Choose at least one branch' USING ERRCODE = 'RC400', HINT = 'branch_required';
    END IF;
    IF NOT core.can_manage(v_roles, v_branches) THEN
        RAISE EXCEPTION 'You cannot give this access' USING ERRCODE = 'RC403', HINT = 'permission_denied';
    END IF;

    IF p_id IS NULL THEN
        PERFORM core.assert_limit('staff');
        INSERT INTO core.users (tenant_id, email, full_name) VALUES (v_t, lower(btrim(p_data ->> 'email')), btrim(p_data ->> 'fullName')) RETURNING id INTO v_id;
    ELSE
        -- Nobody widens their own access. An owner may take on more roles but stays an owner.
        IF p_id = core.current_user_id() AND NOT ('owner' = ANY (v_roles) AND EXISTS (
                SELECT 1 FROM core.user_roles WHERE tenant_id = v_t AND user_id = p_id AND role_code = 'owner')) THEN
            RAISE EXCEPTION 'You cannot change your own access' USING ERRCODE = 'RC403', HINT = 'own_access';
        END IF;
        UPDATE core.users SET full_name = btrim(p_data ->> 'fullName') WHERE tenant_id = v_t AND id = p_id AND version = p_version;
        IF NOT FOUND THEN PERFORM core.raise_stale(true, 'person'); END IF;
        DELETE FROM core.user_roles WHERE tenant_id = v_t AND user_id = p_id AND role_code <> ALL (v_roles);
        DELETE FROM core.user_branches WHERE tenant_id = v_t AND user_id = p_id AND branch_id <> ALL (v_branches);
        IF NOT v_everywhere THEN -- working hours in a branch the person left
            DELETE FROM clinic.schedules s USING clinic.practitioners p
             WHERE p.tenant_id = v_t AND p.user_id = p_id AND s.tenant_id = v_t AND s.practitioner_id = p.id AND s.branch_id <> ALL (v_branches);
        END IF;
    END IF;
    INSERT INTO core.user_roles (tenant_id, user_id, role_code) SELECT v_t, v_id, unnest(v_roles) ON CONFLICT DO NOTHING;
    INSERT INTO core.user_branches (tenant_id, user_id, branch_id) SELECT v_t, v_id, unnest(v_branches) ON CONFLICT DO NOTHING;
    v_modules := core.user_modules_set(v_id, v_roles, p_data -> 'modules');
    PERFORM core.audit(CASE WHEN p_id IS NOT NULL THEN 'staff.updated' WHEN p_invitation IS NULL THEN 'staff.added' ELSE 'staff.invited' END, 'user', v_id, jsonb_build_object('roles', v_roles, 'branches', v_branches, 'modules', v_modules));
    RETURN CASE WHEN p_id IS NULL AND p_invitation IS NOT NULL THEN core.account_invite(v_id, p_invitation) ELSE jsonb_build_object('id', v_id) END;
EXCEPTION WHEN unique_violation THEN
    -- The same answer whether the address is used here or in another clinic.
    RAISE EXCEPTION 'This email address cannot be used. If the person already works here, open them in the list; otherwise use another address.'
        USING ERRCODE = 'RC409', HINT = 'email_taken';
END $$;

CREATE OR REPLACE FUNCTION app.staff_reinvite(p_id uuid, p_invitation bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_manage_user(p_id);
    PERFORM core.audit('staff.invited', 'user', p_id);
    RETURN core.account_invite(p_id, p_invitation);
END $$;

-- Off: signed out at once, open links stop working, the place in the plan is free again.
-- Instead of the invitation, or for somebody who cannot get in. The API makes the password and shows it once.
CREATE OR REPLACE FUNCTION app.staff_temporary_password(p_id uuid, p_password_hash text) RETURNS timestamptz
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_manage_user(p_id);
    IF p_id = core.current_user_id() THEN RAISE EXCEPTION 'You cannot change your own access' USING ERRCODE = 'RC403', HINT = 'own_access'; END IF;
    PERFORM core.audit('staff.temporary_password', 'user', p_id);
    RETURN core.account_temporary_password(p_id, p_password_hash);
END $$;

CREATE OR REPLACE FUNCTION app.staff_enable(p_id uuid, p_version int, p_enabled boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_old text;
BEGIN
    PERFORM core.assert_manage_user(p_id);
    IF p_id = core.current_user_id() THEN RAISE EXCEPTION 'You cannot change your own access' USING ERRCODE = 'RC403', HINT = 'own_access'; END IF;
    SELECT status INTO v_old FROM core.users WHERE id = p_id;
    IF p_enabled = (v_old <> 'disabled') THEN RETURN; END IF;
    IF p_enabled THEN PERFORM core.assert_limit('staff'); END IF;
    UPDATE core.users SET status = CASE WHEN NOT p_enabled THEN 'disabled' WHEN (SELECT joined FROM core.account_states() WHERE user_id = p_id) THEN 'active' ELSE 'invited' END
     WHERE tenant_id = core.current_tenant() AND id = p_id AND version = p_version;
    IF NOT FOUND THEN PERFORM core.raise_stale(true, 'person'); END IF;
    IF NOT p_enabled THEN PERFORM core.account_end_sessions(p_id, 'disabled'); END IF;
    PERFORM core.audit(CASE WHEN p_enabled THEN 'staff.enabled' ELSE 'staff.disabled' END, 'user', p_id);
END $$;

-- Takes somebody off the list for good. Their name stays on everything they wrote, signed or took money for,
-- and the email address can be used again. The last day at work is today, so the last salary is still paid.
CREATE OR REPLACE FUNCTION app.staff_delete(p_id uuid, p_version int) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_manage_user(p_id);
    IF p_id = core.current_user_id() THEN RAISE EXCEPTION 'You cannot change your own access' USING ERRCODE = 'RC403', HINT = 'own_access'; END IF;
    IF EXISTS (SELECT 1 FROM sched.appointments a JOIN clinic.practitioners x ON x.tenant_id = a.tenant_id AND x.id = a.practitioner_id
                WHERE a.tenant_id = v_t AND x.user_id = p_id AND a.starts_at > now() AND a.status IN ('booked', 'confirmed')) THEN
        RAISE EXCEPTION 'This person still has appointments. Move or cancel them first.' USING ERRCODE = 'RC422', HINT = 'has_appointments';
    END IF;
    UPDATE core.users SET status = 'disabled', archived_at = now() WHERE tenant_id = v_t AND id = p_id AND version = p_version;
    IF NOT FOUND THEN PERFORM core.raise_stale(true, 'person'); END IF;
    PERFORM core.account_end_sessions(p_id, 'disabled');
    UPDATE clinic.practitioners SET archived_at = now() WHERE tenant_id = v_t AND user_id = p_id AND archived_at IS NULL;
    IF FOUND THEN PERFORM core.emit('schedule.changed', '{}'); END IF;
    UPDATE hr.people SET ended_on = greatest(core.branch_today(branch_id), started_on)
     WHERE tenant_id = v_t AND user_id = p_id AND (ended_on IS NULL OR ended_on > core.branch_today(branch_id));
    PERFORM core.audit('staff.deleted', 'user', p_id);
END $$;

CREATE OR REPLACE FUNCTION app.staff_two_step_reset(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_manage_user(p_id);
    IF p_id = core.current_user_id() THEN RAISE EXCEPTION 'You cannot change your own access' USING ERRCODE = 'RC403', HINT = 'own_access'; END IF;
    PERFORM core.account_clear_two_step(p_id);
    PERFORM core.audit('staff.two_step_reset', 'user', p_id);
END $$;

-- Makes somebody a person who sees patients, or changes or ends that. Services: NULL when
-- starting means all of them.
CREATE OR REPLACE FUNCTION app.practitioner_save(p_user uuid, p_version int, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE v_t uuid := core.current_tenant(); v_id uuid; v_version int; v_services jsonb := nullif(p_data -> 'services', 'null');
BEGIN
    PERFORM core.assert_manage_user(p_user);
    IF p_version IS NULL THEN
        INSERT INTO clinic.practitioners (tenant_id, user_id, title, registration_no, portal_visible, about)
        VALUES (v_t, p_user, p_data ->> 'title', p_data ->> 'registrationNo', (p_data ->> 'portalVisible')::boolean, nullif(btrim(p_data ->> 'about'), '')) RETURNING id, version INTO v_id, v_version;
    ELSE
        IF NOT (p_data ->> 'active')::boolean AND EXISTS (SELECT 1 FROM sched.appointments a JOIN clinic.practitioners x ON x.tenant_id = a.tenant_id AND x.id = a.practitioner_id
                WHERE a.tenant_id = v_t AND x.user_id = p_user AND a.starts_at > now() AND a.status IN ('booked', 'confirmed')) THEN
            RAISE EXCEPTION 'This person still has appointments. Move or cancel them first.' USING ERRCODE = 'RC422', HINT = 'has_appointments';
        END IF;
        UPDATE clinic.practitioners
           SET title = p_data ->> 'title', registration_no = p_data ->> 'registrationNo', portal_visible = (p_data ->> 'portalVisible')::boolean, about = nullif(btrim(p_data ->> 'about'), ''),
               archived_at = CASE WHEN (p_data ->> 'active')::boolean THEN NULL ELSE coalesce(archived_at, now()) END
         WHERE tenant_id = v_t AND user_id = p_user AND version = p_version RETURNING id, version INTO v_id, v_version;
        IF NOT FOUND THEN PERFORM core.raise_stale(EXISTS (SELECT 1 FROM clinic.practitioners WHERE user_id = p_user), 'profile'); END IF;
    END IF;
    DELETE FROM clinic.practitioner_specialties WHERE tenant_id = v_t AND practitioner_id = v_id;
    INSERT INTO clinic.practitioner_specialties (tenant_id, practitioner_id, specialty_code) SELECT DISTINCT v_t, v_id, jsonb_array_elements_text(p_data -> 'specialties');
    IF v_services IS NOT NULL THEN
        DELETE FROM clinic.practitioner_services WHERE tenant_id = v_t AND practitioner_id = v_id;
        INSERT INTO clinic.practitioner_services (tenant_id, practitioner_id, service_id, price)
        SELECT v_t, v_id, s.id, x.price FROM jsonb_to_recordset(v_services) x (id uuid, price numeric)
        JOIN clinic.services s ON s.tenant_id = v_t AND s.id = x.id AND s.archived_at IS NULL;
    ELSIF p_version IS NULL THEN
        INSERT INTO clinic.practitioner_services (tenant_id, practitioner_id, service_id) SELECT v_t, v_id, id FROM clinic.services WHERE tenant_id = v_t AND archived_at IS NULL;
    END IF;
    PERFORM core.audit('practitioner.saved', 'practitioner', v_id, p_data);
    PERFORM core.emit('schedule.changed', jsonb_build_object('practitionerId', v_id));
    RETURN jsonb_build_object('id', v_id, 'version', v_version);
EXCEPTION
    WHEN unique_violation THEN PERFORM core.raise_stale(true, 'profile'); RETURN NULL;
    WHEN foreign_key_violation THEN RAISE EXCEPTION 'Choose specialties from the list' USING ERRCODE = 'RC400', HINT = 'invalid_input';
END $$;

-- ---- Schedules ------------------------------------------------------------------------------

-- Everyone who sees patients in the current user's branches.
CREATE OR REPLACE FUNCTION app.practitioner_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_mine uuid[];
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_staff();
    v_mine := core.my_branch_ids();
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'userId', x.user_id, 'title', x.title, 'fullName', x.full_name, 'branchIds', x.branches) ORDER BY lower(x.full_name)), '[]')
            FROM (SELECT p.id, p.user_id, p.title, u.full_name, ARRAY(
                        SELECT b.id FROM core.branches b WHERE b.tenant_id = p.tenant_id AND b.archived_at IS NULL AND b.id = ANY (v_mine)
                           AND (EXISTS (SELECT 1 FROM core.user_branches ub WHERE ub.tenant_id = p.tenant_id AND ub.user_id = p.user_id AND ub.branch_id = b.id)
                                OR EXISTS (SELECT 1 FROM core.user_roles ur JOIN core.role_permissions rp ON rp.role_code = ur.role_code AND rp.permission_code = 'branch.all'
                                            WHERE ur.tenant_id = p.tenant_id AND ur.user_id = p.user_id))) AS branches
                  FROM clinic.practitioners p JOIN core.users u ON u.tenant_id = p.tenant_id AND u.id = p.user_id
                  WHERE p.tenant_id = core.current_tenant() AND p.archived_at IS NULL AND u.status <> 'disabled' AND u.archived_at IS NULL) x
            WHERE cardinality(x.branches) > 0);
END $$;

CREATE OR REPLACE FUNCTION app.schedule_get(p_practitioner uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v jsonb; v_mine uuid[];
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_staff();
    v_mine := core.my_branch_ids();
    IF NOT app.practitioner_list() @> jsonb_build_array(jsonb_build_object('id', p_practitioner)) THEN PERFORM core.raise_stale(false, 'practitioner'); END IF;
    SELECT jsonb_build_object('id', p.id, 'version', p.version,
        'week', (SELECT coalesce(jsonb_agg(jsonb_build_object('branchId', s.branch_id, 'weekday', s.weekday, 'from', to_char(s.starts, 'HH24:MI'), 'to', to_char(s.ends, 'HH24:MI'), 'roomId', s.room_id)
                                 ORDER BY s.weekday, s.starts), '[]') FROM clinic.schedules s WHERE s.tenant_id = p.tenant_id AND s.practitioner_id = p.id AND s.branch_id = ANY (v_mine)),
        'exceptions', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'branchId', e.branch_id, 'kind', e.kind, 'firstDay', e.first_day, 'lastDay', e.last_day,
                                 'from', to_char(e.starts, 'HH24:MI'), 'to', to_char(e.ends, 'HH24:MI'), 'note', e.note) ORDER BY e.first_day, e.starts), '[]')
                         FROM clinic.schedule_exceptions e WHERE e.tenant_id = p.tenant_id AND e.practitioner_id = p.id AND e.cancelled_at IS NULL
                          AND e.last_day >= current_date - 1 AND (e.branch_id IS NULL OR e.branch_id = ANY (v_mine))))
      INTO v FROM clinic.practitioners p WHERE p.id = p_practitioner;
    RETURN v;
END $$;

-- Replaces the person's week in ONE branch. Overlaps are checked across all branches.
CREATE OR REPLACE FUNCTION app.schedule_set(p_practitioner uuid, p_version int, p_branch uuid, p_week jsonb) RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_version int; v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_permission('settings.manage');
    PERFORM core.assert_branch(p_branch);
    IF NOT app.practitioner_list() @> jsonb_build_array(jsonb_build_object('id', p_practitioner, 'branchIds', jsonb_build_array(p_branch))) THEN
        PERFORM core.raise_stale(false, 'practitioner');
    END IF;
    -- Also serialises two people editing the same week.
    UPDATE clinic.practitioners SET updated_at = now() WHERE tenant_id = v_t AND id = p_practitioner AND version = p_version RETURNING version INTO v_version;
    IF NOT FOUND THEN PERFORM core.raise_stale(true, 'schedule'); END IF;
    DELETE FROM clinic.schedules WHERE tenant_id = v_t AND practitioner_id = p_practitioner AND branch_id = p_branch;
    INSERT INTO clinic.schedules (tenant_id, practitioner_id, branch_id, weekday, starts, ends, room_id)
    SELECT v_t, p_practitioner, p_branch, w.weekday, w."from", w."to", w."roomId" FROM jsonb_to_recordset(p_week) w (weekday smallint, "from" time, "to" time, "roomId" uuid);
    IF EXISTS (SELECT 1 FROM clinic.schedules a JOIN clinic.schedules b USING (tenant_id, practitioner_id, weekday)
                WHERE a.tenant_id = v_t AND a.practitioner_id = p_practitioner AND a.starts < b.starts AND a.ends > b.starts) THEN
        RAISE EXCEPTION 'Two working times on the same day overlap' USING ERRCODE = 'RC422', HINT = 'overlap';
    END IF;
    PERFORM core.audit('schedule.changed', 'practitioner', p_practitioner, jsonb_build_object('week', p_week), p_branch);
    PERFORM core.emit('schedule.changed', jsonb_build_object('practitionerId', p_practitioner), p_branch);
    RETURN v_version;
EXCEPTION
    WHEN unique_violation THEN RAISE EXCEPTION 'Two working times on the same day overlap' USING ERRCODE = 'RC422', HINT = 'overlap';
    WHEN foreign_key_violation THEN RAISE EXCEPTION 'Room not found' USING ERRCODE = 'RC404', HINT = 'not_found';
END $$;

CREATE OR REPLACE FUNCTION app.schedule_exception_add(p_practitioner uuid, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_id uuid; v_branch uuid := (p_data ->> 'branchId')::uuid;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_permission('settings.manage');
    IF v_branch IS NULL THEN PERFORM core.assert_permission('branch.all'); ELSE PERFORM core.assert_branch(v_branch); END IF;
    IF NOT app.practitioner_list() @> jsonb_build_array(jsonb_build_object('id', p_practitioner) || CASE WHEN v_branch IS NULL THEN '{}' ELSE jsonb_build_object('branchIds', jsonb_build_array(v_branch)) END) THEN
        PERFORM core.raise_stale(false, 'practitioner');
    END IF;
    INSERT INTO clinic.schedule_exceptions (tenant_id, practitioner_id, branch_id, kind, first_day, last_day, starts, ends, note, created_by)
    VALUES (core.current_tenant(), p_practitioner, v_branch, p_data ->> 'kind', (p_data ->> 'firstDay')::date, (p_data ->> 'lastDay')::date,
            (p_data ->> 'from')::time, (p_data ->> 'to')::time, p_data ->> 'note', core.current_user_id()) RETURNING id INTO v_id;
    PERFORM core.audit('schedule.exception_added', 'practitioner', p_practitioner, p_data, v_branch);
    PERFORM core.emit('schedule.changed', jsonb_build_object('practitionerId', p_practitioner), v_branch);
    RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION app.schedule_exception_cancel(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e clinic.schedule_exceptions%ROWTYPE;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_permission('settings.manage');
    SELECT * INTO e FROM clinic.schedule_exceptions WHERE tenant_id = core.current_tenant() AND id = p_id AND cancelled_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'entry'); END IF;
    IF e.branch_id IS NULL THEN PERFORM core.assert_permission('branch.all'); ELSE PERFORM core.assert_branch(e.branch_id); END IF;
    UPDATE clinic.schedule_exceptions SET cancelled_at = now() WHERE id = p_id;
    PERFORM core.audit('schedule.exception_cancelled', 'practitioner', e.practitioner_id, jsonb_build_object('id', p_id), e.branch_id);
    PERFORM core.emit('schedule.changed', jsonb_build_object('practitionerId', e.practitioner_id), e.branch_id);
END $$;

COMMIT;
