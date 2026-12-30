-- =============================================================================
-- For the people who run the clinic: activity and access logs (NA-3 to NA-5), support access
-- (docs 6.6), a copy of all data (docs 10.7), news from the platform, new services of the pack.
-- Owned by rivecore_exec, so bound by RLS. Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on

-- ---- Internal ---------------------------------------------------------------------------------------
BEGIN;
-- The guest place of an approved request (as the database owner: it needs an account to sign in with).
CREATE OR REPLACE FUNCTION auth.support_admit(p_grant uuid) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE g core.support_grants%ROWTYPE; v_user uuid; v_until timestamptz;
BEGIN
    SELECT * INTO STRICT g FROM core.support_grants WHERE id = p_grant FOR UPDATE;
    v_until := now() + make_interval(mins => g.minutes);
    INSERT INTO core.users (tenant_id, email, full_name, status, support_admin, support_until)
    VALUES (g.tenant_id, 'guest.' || gen_random_uuid() || '@support.invalid', left(g.admin_name, 100) || ' (RiveCoreHealth)', 'active', g.admin_id, v_until)
    ON CONFLICT (tenant_id, support_admin) WHERE support_admin IS NOT NULL DO UPDATE SET support_until = EXCLUDED.support_until, full_name = EXCLUDED.full_name RETURNING id INTO v_user;
    DELETE FROM core.user_roles WHERE tenant_id = g.tenant_id AND user_id = v_user;
    DELETE FROM core.user_branches WHERE tenant_id = g.tenant_id AND user_id = v_user;
    DELETE FROM core.user_modules WHERE tenant_id = g.tenant_id AND user_id = v_user;
    IF g.view_as IS NULL THEN
        INSERT INTO core.user_roles (tenant_id, user_id, role_code) VALUES (g.tenant_id, v_user, CASE g.scope WHEN 'records' THEN 'support_records' ELSE 'support' END);
    ELSE -- the same roles, branches and modules as that person; a guest still changes nothing
        INSERT INTO core.user_roles (tenant_id, user_id, role_code) SELECT tenant_id, v_user, role_code FROM core.user_roles WHERE tenant_id = g.tenant_id AND user_id = g.view_as;
        INSERT INTO core.user_branches SELECT (jsonb_populate_record(b, jsonb_build_object('user_id', v_user))).* FROM core.user_branches b WHERE b.tenant_id = g.tenant_id AND b.user_id = g.view_as;
        INSERT INTO core.user_modules SELECT (jsonb_populate_record(m, jsonb_build_object('user_id', v_user))).* FROM core.user_modules m WHERE m.tenant_id = g.tenant_id AND m.user_id = g.view_as;
    END IF;
    INSERT INTO auth.accounts (user_id) VALUES (v_user) ON CONFLICT (user_id) DO NOTHING;
    UPDATE core.support_grants SET status = 'given', user_id = v_user, expires_at = v_until, answered_at = now() WHERE id = g.id;
END $$;

-- Over, whoever ended it: the guest is signed out and can do nothing more.
CREATE OR REPLACE FUNCTION auth.support_close(p_grant uuid) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_user uuid;
BEGIN
    UPDATE core.support_grants SET status = 'ended', expires_at = least(expires_at, now()) WHERE id = p_grant AND status IN ('asked', 'given') RETURNING user_id INTO v_user;
    UPDATE core.users SET support_until = least(support_until, now()) WHERE id = v_user;
    PERFORM auth.end_sessions(a.id, 'support_ended') FROM auth.accounts a WHERE a.user_id = v_user;
    UPDATE auth.one_time_tokens t SET used_at = now() FROM auth.accounts a WHERE a.user_id = v_user AND t.account_id = a.id AND t.used_at IS NULL;
END $$;

-- Everything somebody of the platform team has open in clinics, when they lose their access.
CREATE OR REPLACE FUNCTION auth.support_close_all(p_admin uuid) RETURNS void
LANGUAGE sql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT auth.support_close(g.id) FROM core.support_grants g WHERE g.admin_id = p_admin AND g.status IN ('asked', 'given') $$;

-- The door for the clinic's own answer; only for a request to the current clinic.
CREATE OR REPLACE FUNCTION core.support_decide(p_grant uuid, p_give boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM core.support_grants WHERE id = p_grant AND tenant_id = core.current_tenant()) THEN PERFORM core.raise_stale(false, 'request'); END IF;
    IF p_give THEN PERFORM auth.support_admit(p_grant); ELSE PERFORM auth.support_close(p_grant); END IF;
END $$;

CREATE OR REPLACE FUNCTION core.assert_owner() RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_staff();
    IF NOT core.is_owner() THEN RAISE EXCEPTION 'Only an owner of the clinic can do this' USING ERRCODE = 'RC403', HINT = 'permission_denied'; END IF;
END $$;

-- Who did it: a member of staff, a patient, the platform team, or the system.
CREATE OR REPLACE FUNCTION core.actor_name(p_type text, p_id uuid) RETURNS text
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE p_type WHEN 'user' THEN (SELECT full_name FROM core.users WHERE tenant_id = core.current_tenant() AND id = p_id)
                       WHEN 'patient' THEN (SELECT coalesce(full_name, email) FROM patient.portal_accounts WHERE tenant_id = core.current_tenant() AND id = p_id)
                       WHEN 'platform_admin' THEN 'RiveCoreHealth' END
$$;

-- The changes as the log shows them: without the technical ids.
CREATE OR REPLACE FUNCTION core.readable(p_changes jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce(jsonb_object_agg(key, value), '{}') FROM jsonb_each(CASE jsonb_typeof(p_changes) WHEN 'object' THEN p_changes ELSE '{}' END)
     WHERE value <> 'null' AND value #>> '{}' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-' AND key !~ '(Id|Ids)$'
$$;

-- The clinic's days, on the clock of its first branch.
CREATE OR REPLACE FUNCTION core.clinic_day(p_day date) RETURNS timestamptz
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT p_day::timestamp AT TIME ZONE coalesce((SELECT timezone FROM core.branches WHERE tenant_id = core.current_tenant() ORDER BY archived_at IS NOT NULL, id LIMIT 1), 'UTC') $$;

CREATE OR REPLACE FUNCTION core.audit_rows(p_filter jsonb, p_cursor uuid, p_limit int) RETURNS TABLE (id uuid, item jsonb)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT a.id, jsonb_build_object('id', a.id, 'at', a.created_at, 'action', a.action, 'actor', core.actor_name(a.actor_type, a.actor_id), 'actorType', a.actor_type,
                     'branch', (SELECT b.name FROM core.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
                     'subject', CASE a.entity_type WHEN 'patient' THEN (SELECT concat_ws(' ', p.full_name, p.mrn) FROM patient.patients p WHERE p.tenant_id = a.tenant_id AND p.id = a.entity_id)
                                                   WHEN 'user' THEN (SELECT u.full_name FROM core.users u WHERE u.tenant_id = a.tenant_id AND u.id = a.entity_id)
                                                   WHEN 'invoice' THEN (SELECT i.number FROM bill.invoices i WHERE i.tenant_id = a.tenant_id AND i.id = a.entity_id) END,
                     'patientId', CASE a.entity_type WHEN 'patient' THEN a.entity_id END, 'changes', core.readable(a.changes))
      FROM core.audit_log a
     WHERE a.tenant_id = core.current_tenant() AND a.created_at >= core.clinic_day((p_filter ->> 'from')::date) AND a.created_at < core.clinic_day((p_filter ->> 'to')::date + 1)
       AND (p_filter ->> 'userId' IS NULL OR (a.actor_type = 'user' AND a.actor_id = (p_filter ->> 'userId')::uuid))
       AND (p_filter ->> 'group' IS NULL OR split_part(a.action, '.', 1) = ANY (string_to_array(p_filter ->> 'group', ',')))
       AND (p_cursor IS NULL OR a.id < p_cursor)
     ORDER BY a.id DESC LIMIT p_limit
$$;

CREATE OR REPLACE FUNCTION core.access_rows(p_filter jsonb, p_cursor uuid, p_limit int) RETURNS TABLE (id uuid, item jsonb)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT a.id, jsonb_build_object('id', a.id, 'at', a.created_at, 'purpose', a.purpose, 'actor', u.full_name, 'guest', u.support_until IS NOT NULL,
                                    'patient', p.full_name, 'mrn', p.mrn, 'patientId', p.id, 'restricted', a.restricted)
      FROM core.access_log a JOIN patient.patients p ON p.tenant_id = a.tenant_id AND p.id = a.patient_id JOIN core.users u ON u.tenant_id = a.tenant_id AND u.id = a.user_id
     WHERE a.tenant_id = core.current_tenant() AND a.created_at >= core.clinic_day((p_filter ->> 'from')::date) AND a.created_at < core.clinic_day((p_filter ->> 'to')::date + 1)
       AND (p_filter ->> 'userId' IS NULL OR a.user_id = (p_filter ->> 'userId')::uuid) AND (p_filter ->> 'patientId' IS NULL OR a.patient_id = (p_filter ->> 'patientId')::uuid)
       AND (p_cursor IS NULL OR a.id < p_cursor)
     ORDER BY a.id DESC LIMIT p_limit
$$;

SET LOCAL ROLE rivecore_exec;

-- ---- Logs ---------------------------------------------------------------------------------------------

-- p_log: 'changes' or 'records'. Newest first, in pages.
CREATE OR REPLACE FUNCTION app.log_list(p_log text, p_filter jsonb, p_cursor uuid, p_limit int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_items jsonb;
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_permission('audit.view');
    PERFORM core.assert_period((p_filter ->> 'from')::date, (p_filter ->> 'to')::date);
    IF p_log = 'changes' THEN SELECT coalesce(jsonb_agg(item ORDER BY id DESC), '[]') INTO v_items FROM core.audit_rows(p_filter, p_cursor, p_limit + 1);
    ELSE SELECT coalesce(jsonb_agg(item ORDER BY id DESC), '[]') INTO v_items FROM core.access_rows(p_filter, p_cursor, p_limit + 1); END IF;
    RETURN jsonb_build_object('items', CASE WHEN jsonb_array_length(v_items) > p_limit THEN v_items - p_limit ELSE v_items END,
                              'nextCursor', CASE WHEN jsonb_array_length(v_items) > p_limit THEN v_items -> (p_limit - 1) -> 'id' END);
END $$;

-- Who appears in the logs, for the filter: also people who left, and guests.
CREATE OR REPLACE FUNCTION app.log_people() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_permission('audit.view');
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', full_name) ORDER BY lower(full_name)), '[]') FROM core.users WHERE tenant_id = core.current_tenant());
END $$;

-- For a file, at most 10,000 rows; remembered like every export (P-7).
CREATE OR REPLACE FUNCTION app.log_export(p_log text, p_filter jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v jsonb;
BEGIN
    PERFORM core.assert_not_guest();
    v := app.log_list(p_log, p_filter, NULL, 10000);
    PERFORM core.audit('log.exported', 'log', NULL, jsonb_build_object('log', p_log, 'from', p_filter ->> 'from', 'to', p_filter ->> 'to'));
    RETURN v;
END $$;

-- ---- Support access ---------------------------------------------------------------------------------------

-- Requests that wait and what was given in the last year.
CREATE OR REPLACE FUNCTION app.support_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_permission('settings.manage');
    PERFORM core.assert_permission('branch.all');
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'admin', g.admin_name, 'reason', g.reason, 'scope', g.scope, 'viewAs', (SELECT full_name FROM core.users u WHERE u.tenant_id = g.tenant_id AND u.id = g.view_as), 'minutes', g.minutes, 'createdAt', g.created_at, 'expiresAt', g.expires_at,
                'status', CASE WHEN g.status IN ('asked', 'given') AND g.expires_at <= now() THEN 'ended' ELSE g.status END, 'wasGiven', g.user_id IS NOT NULL,
                'answeredBy', CASE WHEN g.answered_by_admin IS NOT NULL THEN 'RiveCoreHealth' ELSE core.actor_name('user', g.answered_by) END) ORDER BY g.id DESC), '[]')
              FROM core.support_grants g WHERE g.tenant_id = core.current_tenant() AND g.created_at > now() - interval '1 year');
END $$;

-- 'give', 'refuse', or 'end' before its time. Owners only; also when the clinic's account is read-only.
CREATE OR REPLACE FUNCTION app.support_answer(p_id uuid, p_answer text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE g core.support_grants%ROWTYPE;
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_owner();
    SELECT * INTO g FROM core.support_grants WHERE tenant_id = core.current_tenant() AND id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'request'); END IF;
    IF g.expires_at <= now() OR g.status IS DISTINCT FROM (CASE p_answer WHEN 'end' THEN 'given' WHEN 'give' THEN 'asked' WHEN 'refuse' THEN 'asked' END) THEN
        RAISE EXCEPTION 'This request is already answered or over' USING ERRCODE = 'RC409', HINT = 'status_changed';
    END IF;
    PERFORM core.support_decide(p_id, p_answer = 'give');
    UPDATE core.support_grants SET answered_by = core.current_user_id(), answered_at = now(), status = CASE p_answer WHEN 'refuse' THEN 'refused' ELSE status END WHERE tenant_id = g.tenant_id AND id = g.id;
    PERFORM core.audit(CASE p_answer WHEN 'give' THEN 'support.given' WHEN 'refuse' THEN 'support.refused' ELSE 'support.ended' END, 'support_grant', g.id,
                       jsonb_build_object('grant', g.id, 'admin', g.admin_name, 'scope', g.scope, 'minutes', g.minutes, 'reason', g.reason));
END $$;

-- ---- A copy of all data (CS-11, P-9): also for a clinic that is suspended ---------------------------------------

-- p_patient: only this patient's record, for a patient who asks for a copy. The API has checked the password.
CREATE OR REPLACE FUNCTION app.export_request(p_patient uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v uuid;
BEGIN
    IF core.tenant_status() = 'closed' THEN PERFORM core.assert_tenant_readable(); END IF;
    PERFORM core.assert_owner();
    IF p_patient IS NOT NULL THEN
        PERFORM core.assert_tenant_readable();
        PERFORM core.assert_patient_open(p_patient);
        PERFORM core.log_access(p_patient, 'record');
    END IF;
    INSERT INTO core.exports (tenant_id, kind, patient_id, requested_by) VALUES (core.current_tenant(), CASE WHEN p_patient IS NULL THEN 'clinic' ELSE 'patient' END, p_patient, core.current_user_id()) RETURNING id INTO v;
    PERFORM core.audit('export.requested', CASE WHEN p_patient IS NULL THEN 'export' ELSE 'patient' END, coalesce(p_patient, v), jsonb_build_object('export', v));
    RETURN v;
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'This copy is already being made' USING ERRCODE = 'RC409', HINT = 'already_running';
END $$;

CREATE OR REPLACE FUNCTION app.export_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF core.tenant_status() = 'closed' THEN PERFORM core.assert_tenant_readable(); END IF;
    PERFORM core.assert_owner();
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'patient', (SELECT p.full_name FROM patient.patients p WHERE p.tenant_id = e.tenant_id AND p.id = e.patient_id),
                'status', CASE WHEN e.status = 'ready' AND e.expires_at <= now() THEN 'gone' ELSE e.status END, 'sizeBytes', e.size_bytes, 'createdAt', e.created_at, 'expiresAt', e.expires_at, 'downloadedAt', e.downloaded_at) ORDER BY e.id DESC), '[]')
              FROM (SELECT * FROM core.exports WHERE tenant_id = core.current_tenant() AND kind <> 'backup' ORDER BY id DESC LIMIT 20) e);
END $$;

-- May this person have the file now? The API has checked the password again.
CREATE OR REPLACE FUNCTION app.export_open(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e core.exports%ROWTYPE;
BEGIN
    IF core.tenant_status() = 'closed' THEN PERFORM core.assert_tenant_readable(); END IF;
    PERFORM core.assert_owner();
    UPDATE core.exports SET downloaded_at = now() WHERE tenant_id = core.current_tenant() AND id = p_id AND kind <> 'backup' AND status = 'ready' AND expires_at > now() RETURNING * INTO e;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'copy'); END IF;
    PERFORM core.audit('export.downloaded', CASE WHEN e.patient_id IS NULL THEN 'export' ELSE 'patient' END, coalesce(e.patient_id, e.id), jsonb_build_object('export', e.id));
    RETURN jsonb_build_object('id', e.id, 'size', e.size_bytes, 'name', (SELECT t.slug FROM core.tenants t WHERE t.id = e.tenant_id) || CASE WHEN e.patient_id IS NULL THEN '' ELSE '-patient' END || to_char(e.ready_at, '-YYYY-MM-DD') || '.zip');
END $$;

-- ---- News from the platform ----------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.announcement_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_staff();
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'body', body, 'important', important, 'version', version) ORDER BY important DESC, starts_at DESC), '[]')
              FROM core.announcements WHERE now() >= starts_at AND now() < ends_at AND (NOT owners_only OR core.has_permission('settings.manage')));
END $$;

-- ---- Services that joined the clinic's pack since it started (docs 10.8) ------------------------------------------------

CREATE OR REPLACE FUNCTION app.pack_news() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_permission('settings.manage');
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('category', s.category_code, 'name', s.name, 'group', s.group_name, 'durationMin', s.duration_min) ORDER BY s.category_code, s.position), '[]')
              FROM core.tenant_categories c JOIN clinic.pack_services s ON s.category_code = c.category_code
             WHERE c.tenant_id = core.current_tenant() AND NOT EXISTS (SELECT 1 FROM clinic.services x WHERE x.tenant_id = c.tenant_id AND lower(x.name) = lower(s.name)));
END $$;

-- Copies the chosen ones. The clinic sets its own prices; nothing it has is changed.
CREATE OR REPLACE FUNCTION app.pack_adopt(p_names text[]) RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); n int;
BEGIN
    PERFORM core.assert_clinic_settings();
    INSERT INTO clinic.service_categories (tenant_id, name)
    SELECT DISTINCT v_t, s.group_name FROM core.tenant_categories c JOIN clinic.pack_services s ON s.category_code = c.category_code WHERE c.tenant_id = v_t AND s.name = ANY (p_names) ON CONFLICT DO NOTHING;
    INSERT INTO clinic.services (tenant_id, category_id, name, duration_min, chart_code)
    SELECT DISTINCT ON (lower(s.name)) v_t, g.id, s.name, s.duration_min, s.chart_code
      FROM core.tenant_categories c JOIN clinic.pack_services s ON s.category_code = c.category_code JOIN clinic.service_categories g ON g.tenant_id = v_t AND lower(g.name) = lower(s.group_name)
     WHERE c.tenant_id = v_t AND s.name = ANY (p_names) AND NOT EXISTS (SELECT 1 FROM clinic.services x WHERE x.tenant_id = v_t AND lower(x.name) = lower(s.name));
    GET DIAGNOSTICS n = ROW_COUNT;
    PERFORM core.audit('service.adopted', 'service', NULL, jsonb_build_object('names', p_names));
    RETURN n;
END $$;

COMMIT;
