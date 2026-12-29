-- =============================================================================
-- Super Admin console, second part: payments, usage, support access, announcements, the
-- catalogue, operations, and deleting a clinic (docs 1.7: SA-3, SA-5, SA-7 to SA-12, SA-15).
-- Usage is counts only; no function here reads patient data (T-9).
-- Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

-- ---- Subscription payments (SA-5) ----------------------------------------------------------------------

CREATE OR REPLACE FUNCTION plat.payment_list(p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin('billing');
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'amount', p.amount::text, 'currency', p.currency, 'paidOn', p.paid_on, 'paidUntil', p.paid_until, 'reference', p.reference,
                                                         'admin', a.full_name, 'createdAt', p.created_at) ORDER BY p.created_at DESC), '[]')
              FROM core.subscription_payments p LEFT JOIN core.platform_admins a ON a.id = p.admin_id WHERE p.tenant_id = p_tenant);
END $$;

-- Records it once for each key, moves the paid period, and lifts what the calendar (not a person) had limited.
CREATE OR REPLACE FUNCTION plat.payment_record(p_key uuid, p_tenant uuid, p_data jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_admin uuid := auth.require_admin('billing'); t core.tenants%ROWTYPE; v_until date := (p_data ->> 'paidUntil')::date;
BEGIN
    SELECT * INTO t FROM core.tenants WHERE id = p_tenant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Clinic not found' USING ERRCODE = 'RC404', HINT = 'not_found'; END IF;
    IF EXISTS (SELECT 1 FROM core.subscription_payments WHERE id = p_key AND tenant_id = p_tenant) THEN RETURN; END IF;
    IF t.status = 'closed' OR t.is_demo THEN RAISE EXCEPTION 'This clinic has no subscription' USING ERRCODE = 'RC422', HINT = 'no_subscription'; END IF;
    INSERT INTO core.subscription_payments (id, tenant_id, amount, currency, paid_on, paid_until, reference, admin_id)
    VALUES (p_key, p_tenant, (p_data ->> 'amount')::numeric, p_data ->> 'currency', (p_data ->> 'paidOn')::date, v_until, nullif(btrim(p_data ->> 'reference'), ''), v_admin);
    UPDATE core.tenants SET paid_until = v_until WHERE id = p_tenant;
    PERFORM auth.platform_log('clinic.payment_recorded', 'tenant', p_tenant, p_data, p_tenant);
    IF v_until >= (now() AT TIME ZONE 'UTC')::date AND (t.status = 'past_due' OR (t.status IN ('read_only', 'suspended') AND NOT t.status_by_hand)) THEN
        PERFORM auth.set_status(p_tenant, 'active', 'Payment received', false);
    END IF;
END $$;

-- ---- Usage (SA-8) -------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION auth.usage_of(p_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object(
        'branches', (SELECT count(*) FROM core.branches b WHERE b.tenant_id = p_tenant AND b.archived_at IS NULL), 'maxBranches', l.max_branches,
        'staff', (SELECT count(*) FROM core.users u WHERE u.tenant_id = p_tenant AND u.archived_at IS NULL AND u.status <> 'disabled' AND u.support_until IS NULL), 'maxStaff', l.max_staff,
        'storageMb', (SELECT ceil(coalesce(sum(f.size_bytes), 0) / 1048576.0)::int FROM core.media_files f WHERE f.tenant_id = p_tenant), 'maxStorageMb', l.max_storage_mb,
        'patients', (SELECT count(*) FROM patient.patients p WHERE p.tenant_id = p_tenant AND p.merged_into IS NULL),
        'appointments', (SELECT count(*) FROM sched.appointments a WHERE a.tenant_id = p_tenant AND a.starts_at BETWEEN now() - interval '30 days' AND now() AND a.status NOT IN ('held', 'expired', 'cancelled')),
        'emails', (SELECT count(*) FROM core.notifications n WHERE n.tenant_id = p_tenant AND n.channel = 'email' AND n.status = 'sent' AND n.created_at > now() - interval '30 days'),
        'lastUsedAt', (SELECT max(a.last_sign_in_at) FROM auth.accounts a JOIN core.users u ON u.id = a.user_id WHERE u.tenant_id = p_tenant AND u.support_until IS NULL))
      FROM core.tenant_limits(p_tenant) l
$$;

CREATE OR REPLACE FUNCTION plat.usage_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin();
    RETURN (SELECT coalesce(jsonb_agg(auth.usage_of(t.id) || jsonb_build_object('id', t.id, 'name', t.name, 'status', t.status, 'plan', p.name) ORDER BY lower(t.name)), '[]')
              FROM core.tenants t JOIN core.subscription_plans p ON p.code = t.plan_code WHERE NOT t.is_demo AND t.status <> 'closed');
END $$;

-- ---- Support access (SA-9, docs 6.6) ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION plat.support_list(p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_me uuid := auth.require_admin();
BEGIN
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'clinicId', x.tenant_id, 'clinic', x.clinic, 'admin', x.admin_name, 'mine', x.admin_id = v_me, 'reason', x.reason, 'scope', x.scope, 'minutes', x.minutes,
                'status', x.state, 'expiresAt', x.expires_at, 'createdAt', x.created_at, 'byColleague', x.by_colleague) ORDER BY x.id DESC), '[]')
              FROM (SELECT g.*, t.name AS clinic, CASE WHEN g.status IN ('asked', 'given') AND g.expires_at <= now() THEN 'ended' ELSE g.status END AS state,
                           core.tenant_settings(t.id) #>> '{security,supportBy}' = 'platform' AS by_colleague
                      FROM core.support_grants g JOIN core.tenants t ON t.id = g.tenant_id WHERE p_tenant IS NULL OR g.tenant_id = p_tenant ORDER BY g.id DESC LIMIT 50) x);
END $$;

CREATE OR REPLACE FUNCTION plat.support_ask(p_tenant uuid, p_reason text, p_scope text, p_minutes int) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_admin uuid := auth.require_admin('support'); v uuid; v_name text;
BEGIN
    PERFORM 1 FROM core.tenants WHERE id = p_tenant AND status <> 'closed';
    IF NOT FOUND THEN RAISE EXCEPTION 'Clinic not found' USING ERRCODE = 'RC404', HINT = 'not_found'; END IF;
    PERFORM auth.support_close(id) FROM core.support_grants WHERE tenant_id = p_tenant AND admin_id = v_admin AND status IN ('asked', 'given') AND expires_at <= now();
    SELECT full_name INTO v_name FROM core.platform_admins WHERE id = v_admin;
    INSERT INTO core.support_grants (tenant_id, admin_id, admin_name, reason, scope, minutes, expires_at) VALUES (p_tenant, v_admin, v_name, btrim(p_reason), p_scope, p_minutes, now() + interval '24 hours') RETURNING id INTO v;
    PERFORM auth.platform_log('support.asked', 'support_grant', v, jsonb_build_object('grant', v, 'admin', v_name, 'reason', btrim(p_reason), 'scope', p_scope, 'minutes', p_minutes), p_tenant);
    IF core.tenant_settings(p_tenant) #>> '{security,supportBy}' <> 'platform' THEN
        PERFORM auth.tell_owners(p_tenant, 'support_request', v::text, jsonb_build_object('admin', v_name, 'reason', btrim(p_reason), 'scope', p_scope, 'minutes', p_minutes));
    END IF;
    RETURN v;
EXCEPTION
    WHEN unique_violation THEN RAISE EXCEPTION 'You already asked for access to this clinic, or have it' USING ERRCODE = 'RC409', HINT = 'duplicate';
    WHEN check_violation THEN RAISE EXCEPTION 'Say in a sentence what you need to look at' USING ERRCODE = 'RC400', HINT = 'invalid_input';
END $$;

-- Where the clinic chose that a second person of the platform team decides instead of the owner.
CREATE OR REPLACE FUNCTION plat.support_answer(p_id uuid, p_give boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_admin uuid := auth.require_admin('support'); g core.support_grants%ROWTYPE;
BEGIN
    SELECT * INTO g FROM core.support_grants WHERE id = p_id AND status = 'asked' AND expires_at > now() FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'This request is already answered or over' USING ERRCODE = 'RC409', HINT = 'status_changed'; END IF;
    IF g.admin_id = v_admin THEN RAISE EXCEPTION 'Ask a colleague: nobody approves their own request' USING ERRCODE = 'RC422', HINT = 'own_access'; END IF;
    IF core.tenant_settings(g.tenant_id) #>> '{security,supportBy}' <> 'platform' THEN RAISE EXCEPTION 'The owner of this clinic decides about support access' USING ERRCODE = 'RC403', HINT = 'owner_decides'; END IF;
    IF p_give THEN PERFORM auth.support_admit(g.id); END IF;
    UPDATE core.support_grants SET answered_by_admin = v_admin, answered_at = now(), status = CASE WHEN p_give THEN status ELSE 'refused' END WHERE id = g.id;
    PERFORM auth.platform_log(CASE WHEN p_give THEN 'support.given' ELSE 'support.refused' END, 'support_grant', g.id, jsonb_build_object('grant', g.id, 'admin', g.admin_name, 'scope', g.scope, 'minutes', g.minutes, 'reason', g.reason), g.tenant_id);
END $$;

-- A code for one minute that opens the clinic in the staff app. Every opening is in the clinic's log.
CREATE OR REPLACE FUNCTION plat.support_open(p_id uuid, p_code bytea) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_admin uuid := auth.require_admin('support'); g core.support_grants%ROWTYPE; v_account uuid;
BEGIN
    SELECT * INTO g FROM core.support_grants WHERE id = p_id AND admin_id = v_admin AND status = 'given' AND expires_at > now();
    IF NOT FOUND THEN RAISE EXCEPTION 'This access is over. Ask again.' USING ERRCODE = 'RC409', HINT = 'status_changed'; END IF;
    SELECT id INTO STRICT v_account FROM auth.accounts WHERE user_id = g.user_id;
    PERFORM auth.issue_token(v_account, 'support', p_code, interval '1 minute');
    PERFORM auth.platform_log('support.opened', 'support_grant', g.id, jsonb_build_object('grant', g.id, 'admin', g.admin_name, 'scope', g.scope), g.tenant_id);
END $$;

CREATE OR REPLACE FUNCTION plat.support_end(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_admin uuid := auth.require_admin('support'); g core.support_grants%ROWTYPE;
BEGIN
    SELECT * INTO g FROM core.support_grants WHERE id = p_id AND admin_id = v_admin AND status IN ('asked', 'given') FOR UPDATE;
    IF NOT FOUND THEN RETURN; END IF;
    PERFORM auth.support_close(g.id);
    PERFORM auth.platform_log('support.ended', 'support_grant', g.id, jsonb_build_object('grant', g.id, 'admin', g.admin_name), g.tenant_id);
END $$;

-- ---- Announcements (SA-10) ------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION plat.announcement_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin();
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'body', body, 'important', important, 'ownersOnly', owners_only, 'startsAt', starts_at, 'endsAt', ends_at, 'version', version) ORDER BY ends_at DESC), '[]')
              FROM (SELECT * FROM core.announcements ORDER BY ends_at DESC LIMIT 100) x);
END $$;

-- To take one back, let it end now.
CREATE OR REPLACE FUNCTION plat.announcement_save(p_id uuid, p_version int, p_data jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v uuid := p_id;
BEGIN
    PERFORM auth.require_admin('support');
    IF p_id IS NULL THEN
        INSERT INTO core.announcements (title, body, important, owners_only, starts_at, ends_at)
        VALUES (btrim(p_data ->> 'title'), btrim(p_data ->> 'body'), (p_data ->> 'important')::boolean, (p_data ->> 'ownersOnly')::boolean, (p_data ->> 'startsAt')::timestamptz, (p_data ->> 'endsAt')::timestamptz) RETURNING id INTO v;
    ELSE
        UPDATE core.announcements SET title = btrim(p_data ->> 'title'), body = btrim(p_data ->> 'body'), important = (p_data ->> 'important')::boolean, owners_only = (p_data ->> 'ownersOnly')::boolean,
               starts_at = (p_data ->> 'startsAt')::timestamptz, ends_at = (p_data ->> 'endsAt')::timestamptz WHERE id = p_id AND version = p_version;
        IF NOT FOUND THEN PERFORM auth.conflict('announcement'); END IF;
    END IF;
    PERFORM auth.platform_log('announcement.saved', 'announcement', v, p_data);
EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION 'The end must be after the start' USING ERRCODE = 'RC400', HINT = 'invalid_input';
END $$;

-- ---- Catalogue (SA-7) ---------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION plat.category_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin();
    RETURN (SELECT jsonb_agg(jsonb_build_object('code', c.code, 'name', c.name, 'feature', c.feature_code, 'position', c.position, 'isActive', c.is_active, 'version', c.version,
                'clinics', (SELECT count(*) FROM core.tenant_categories t WHERE t.category_code = c.code),
                'services', (SELECT coalesce(jsonb_agg(jsonb_build_object('group', s.group_name, 'name', s.name, 'durationMin', s.duration_min) ORDER BY s.position), '[]') FROM clinic.pack_services s WHERE s.category_code = c.code),
                'templates', (SELECT coalesce(jsonb_agg(t.name ORDER BY t.position), '[]') FROM clinic.pack_templates t WHERE t.category_code = c.code)) ORDER BY c.position)
              FROM core.clinic_categories c);
END $$;

-- The kind of clinic and the services it starts with. Clinics keep their own copy; they are offered what is new.
CREATE OR REPLACE FUNCTION plat.category_save(p_code text, p_version int, p_data jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin('super_admin');
    IF p_version IS NULL THEN
        INSERT INTO core.clinic_categories (code, name, feature_code, position, is_active, edited_at)
        VALUES (p_code, btrim(p_data ->> 'name'), p_data ->> 'feature', (p_data ->> 'position')::int, (p_data ->> 'isActive')::boolean, now());
    ELSE
        UPDATE core.clinic_categories SET name = btrim(p_data ->> 'name'), feature_code = p_data ->> 'feature', position = (p_data ->> 'position')::int, is_active = (p_data ->> 'isActive')::boolean, edited_at = now()
         WHERE code = p_code AND version = p_version;
        IF NOT FOUND THEN PERFORM auth.conflict('kind of clinic'); END IF;
    END IF;
    DELETE FROM clinic.pack_services s WHERE s.category_code = p_code AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_data -> 'services') x WHERE x ->> 'name' = s.name);
    INSERT INTO clinic.pack_services (category_code, position, group_name, name, duration_min)
    SELECT p_code, x.n, x.s ->> 'group', x.s ->> 'name', (x.s ->> 'durationMin')::int FROM jsonb_array_elements(p_data -> 'services') WITH ORDINALITY x (s, n)
    ON CONFLICT (category_code, name) DO UPDATE SET position = EXCLUDED.position, group_name = EXCLUDED.group_name, duration_min = EXCLUDED.duration_min;
    PERFORM auth.platform_log('category.saved', 'category', NULL, jsonb_build_object('code', p_code, 'name', p_data ->> 'name', 'services', jsonb_array_length(p_data -> 'services')));
EXCEPTION
    WHEN unique_violation THEN RAISE EXCEPTION 'A kind of clinic with this code already exists' USING ERRCODE = 'RC409', HINT = 'duplicate';
    WHEN cardinality_violation THEN RAISE EXCEPTION 'A service is in the list twice' USING ERRCODE = 'RC400', HINT = 'invalid_input';
END $$;

CREATE OR REPLACE FUNCTION plat.medicine_list(p_query text, p_cursor text, p_limit int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v jsonb; v_words text[] := string_to_array(lower(btrim(coalesce(p_query, ''))), ' ');
BEGIN
    PERFORM auth.require_admin();
    SELECT coalesce(jsonb_agg(x.item ORDER BY x.code), '[]') INTO v FROM (
        SELECT m.code, jsonb_build_object('code', m.code, 'genericName', m.generic_name, 'strength', m.strength, 'form', m.form, 'allergyGroups', m.allergy_groups, 'prescriptionOnly', m.prescription_only,
                                          'isActive', m.is_active, 'version', m.version, 'edited', m.edited_at IS NOT NULL) AS item
          FROM inv.medicines m WHERE (SELECT bool_and(strpos(lower(concat_ws(' ', m.generic_name, m.strength, m.form)), w) > 0) FROM unnest(v_words) w) IS NOT FALSE AND (p_cursor IS NULL OR m.code > p_cursor)
         ORDER BY m.code LIMIT p_limit + 1) x;
    RETURN jsonb_build_object('items', CASE WHEN jsonb_array_length(v) > p_limit THEN v - p_limit ELSE v END, 'nextCursor', CASE WHEN jsonb_array_length(v) > p_limit THEN v -> (p_limit - 1) -> 'code' END,
                              'groups', (SELECT jsonb_agg(code ORDER BY code) FROM inv.allergy_groups));
END $$;

-- The allergy check of every clinic uses this list. What clinics already use is never taken away, only no longer offered.
CREATE OR REPLACE FUNCTION plat.medicine_save(p_code text, p_version int, p_data jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_groups text[] := ARRAY(SELECT jsonb_array_elements_text(p_data -> 'allergyGroups'));
BEGIN
    PERFORM auth.require_admin('super_admin');
    IF (SELECT count(*) FROM inv.allergy_groups WHERE code = ANY (v_groups)) <> cardinality(v_groups) THEN RAISE EXCEPTION 'Choose allergy groups from the list' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
    IF p_version IS NULL THEN
        INSERT INTO inv.medicines (code, generic_name, strength, form, allergy_groups, prescription_only, is_active, edited_at)
        VALUES (p_code, btrim(p_data ->> 'genericName'), nullif(btrim(p_data ->> 'strength'), ''), btrim(p_data ->> 'form'), v_groups, (p_data ->> 'prescriptionOnly')::boolean, (p_data ->> 'isActive')::boolean, now());
    ELSE
        UPDATE inv.medicines SET generic_name = btrim(p_data ->> 'genericName'), strength = nullif(btrim(p_data ->> 'strength'), ''), form = btrim(p_data ->> 'form'), allergy_groups = v_groups,
               prescription_only = (p_data ->> 'prescriptionOnly')::boolean, is_active = (p_data ->> 'isActive')::boolean, edited_at = now() WHERE code = p_code AND version = p_version;
        IF NOT FOUND THEN PERFORM auth.conflict('medicine'); END IF;
    END IF;
    PERFORM auth.platform_log('medicine.saved', 'medicine', NULL, p_data || jsonb_build_object('code', p_code));
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'This medicine is already in the list' USING ERRCODE = 'RC409', HINT = 'duplicate';
END $$;

-- ---- Operations (SA-12) ---------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION plat.operations_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin();
    RETURN jsonb_build_object(
        'migrations', (SELECT jsonb_agg(jsonb_build_object('version', version, 'name', name, 'appliedAt', applied_at) ORDER BY version DESC) FROM meta.schema_migrations),
        'lastRun', (SELECT jsonb_build_object('at', started_at, 'files', cardinality(applied), 'failed', failed_file IS NOT NULL) FROM meta.migration_runs ORDER BY id DESC LIMIT 1),
        'jobs', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', name, 'okAt', ok_at, 'failedAt', failed_at, 'error', error_code, 'failures', failures) ORDER BY failures = 0, name), '[]') FROM core.job_runs),
        'waiting', jsonb_build_object(
            'events', (SELECT count(*) FROM core.outbox WHERE published_at IS NULL AND created_at < now() - interval '1 minute'),
            'emails', (SELECT count(*) FROM core.notifications WHERE status = 'queued' AND next_try_at < now() - interval '5 minutes') + (SELECT count(*) FROM core.owner_mails WHERE status = 'queued' AND next_try_at < now() - interval '5 minutes'),
            'failedEmails', (SELECT count(*) FROM core.notifications WHERE status = 'failed' AND created_at > now() - interval '7 days') + (SELECT count(*) FROM core.owner_mails WHERE status = 'failed' AND created_at > now() - interval '7 days'),
            'retries', (SELECT count(*) FROM core.mail_retries WHERE sealed IS NOT NULL),
            'copies', (SELECT count(*) FROM core.exports WHERE status IN ('queued', 'working'))),
        'storage', jsonb_build_object(
            'database', pg_database_size(current_database()),
            'files', (SELECT coalesce(sum(size_bytes), 0) FROM core.media_files), 'fileCount', (SELECT count(*) FROM core.media_files),
            'unused', (SELECT coalesce(sum(size_bytes), 0) FROM core.media_files WHERE used_as IS NULL),
            'copies', (SELECT coalesce(sum(size_bytes), 0) FROM core.exports WHERE status = 'ready')),
        'deletions', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.clinic_id, 'name', d.name, 'slug', d.slug, 'demo', d.was_demo, 'reason', d.reason, 'admin', a.full_name, 'deletedAt', d.deleted_at, 'backup', d.files = 'backup') ORDER BY d.deleted_at DESC), '[]')
                        FROM (SELECT * FROM core.clinic_deletions ORDER BY deleted_at DESC LIMIT 50) d LEFT JOIN core.platform_admins a ON a.id = d.admin_id));
END $$;

-- ---- Deleting a clinic (SA-3): close it, wait, back it up, prove the backup, delete --------------------------------------------------

CREATE OR REPLACE FUNCTION auth.assert_deletable(p_tenant uuid) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE t core.tenants%ROWTYPE;
BEGIN
    PERFORM auth.require_admin('super_admin');
    SELECT * INTO t FROM core.tenants WHERE id = p_tenant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Clinic not found' USING ERRCODE = 'RC404', HINT = 'not_found'; END IF;
    IF t.status <> 'closed' THEN RAISE EXCEPTION 'Close the clinic first' USING ERRCODE = 'RC422', HINT = 'not_closed'; END IF;
    IF t.status_changed_at > now() - interval '30 days' THEN
        RAISE EXCEPTION 'A clinic can be deleted 30 days after it was closed' USING ERRCODE = 'RC422', HINT = 'closed_recently';
    END IF;
END $$;

CREATE OR REPLACE FUNCTION plat.backup_get(p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin('super_admin');
    RETURN (SELECT jsonb_build_object('id', e.id, 'status', CASE WHEN e.status = 'ready' AND e.expires_at <= now() THEN 'gone' ELSE e.status END, 'sizeBytes', e.size_bytes, 'createdAt', e.created_at, 'downloadedAt', e.downloaded_at,
                'rows', (SELECT coalesce(sum(value::bigint), 0) FROM jsonb_each_text(e.rows)))
              FROM core.exports e WHERE e.tenant_id = p_tenant AND e.kind = 'backup' ORDER BY e.id DESC LIMIT 1);
END $$;

CREATE OR REPLACE FUNCTION plat.backup_start(p_tenant uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v uuid;
BEGIN
    PERFORM auth.assert_deletable(p_tenant);
    INSERT INTO core.exports (tenant_id, kind, requested_by_admin) VALUES (p_tenant, 'backup', auth.require_admin()) RETURNING id INTO v;
    PERFORM auth.platform_log('clinic.backup_started', 'tenant', p_tenant, jsonb_build_object('backup', v), p_tenant); -- before the copy is made, so it is in it
    RETURN v;
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'The backup is already being made' USING ERRCODE = 'RC409', HINT = 'already_running';
END $$;

-- From here on only the platform's log is written: the clinic's own would no longer match the backup.
CREATE OR REPLACE FUNCTION auth.platform_note(p_action text, p_tenant uuid, p_changes jsonb) RETURNS void
LANGUAGE sql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
    INSERT INTO core.platform_audit (admin_id, about_tenant, action, entity_type, entity_id, changes, ip, request_id)
    VALUES (nullif(current_setting('app.platform_admin_id', true), '')::uuid, p_tenant, p_action, 'tenant', p_tenant, p_changes, core.current_ip(), core.current_request_id())
$$;

CREATE OR REPLACE FUNCTION plat.backup_open(p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e core.exports%ROWTYPE;
BEGIN
    PERFORM auth.require_admin('super_admin');
    UPDATE core.exports SET downloaded_at = now() WHERE id = (SELECT id FROM core.exports WHERE tenant_id = p_tenant AND kind = 'backup' ORDER BY id DESC LIMIT 1) AND status = 'ready' AND expires_at > now() RETURNING * INTO e;
    IF NOT FOUND THEN RAISE EXCEPTION 'There is no backup to download' USING ERRCODE = 'RC404', HINT = 'not_found'; END IF;
    PERFORM auth.platform_note('clinic.backup_downloaded', p_tenant, jsonb_build_object('backup', e.id));
    RETURN jsonb_build_object('id', e.id, 'tenantId', e.tenant_id, 'size', e.size_bytes, 'name', (SELECT t.slug FROM core.tenants t WHERE t.id = p_tenant) || '-backup.zip');
END $$;

-- p_sha256: of the file on the admin's own computer. The API has checked the password again.
CREATE OR REPLACE FUNCTION plat.tenant_delete(p_tenant uuid, p_slug text, p_sha256 bytea, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e core.exports%ROWTYPE;
BEGIN
    PERFORM auth.assert_deletable(p_tenant);
    IF NOT EXISTS (SELECT 1 FROM core.tenants WHERE id = p_tenant AND slug = p_slug) THEN RAISE EXCEPTION 'The name does not match' USING ERRCODE = 'RC422', HINT = 'slug_mismatch'; END IF;
    IF length(btrim(coalesce(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'Give a reason' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
    SELECT * INTO e FROM core.exports WHERE tenant_id = p_tenant AND kind = 'backup' ORDER BY id DESC LIMIT 1;
    IF e.id IS NULL OR e.status <> 'ready' OR e.downloaded_at IS NULL THEN RAISE EXCEPTION 'Make a backup and download it first' USING ERRCODE = 'RC422', HINT = 'backup_missing'; END IF;
    IF e.sha256 IS DISTINCT FROM p_sha256 THEN RAISE EXCEPTION 'This file is not the backup, or it is damaged. Download it again.' USING ERRCODE = 'RC422', HINT = 'backup_mismatch'; END IF;
    IF e.rows IS DISTINCT FROM auth.clinic_rows(p_tenant) THEN RAISE EXCEPTION 'Something changed since the backup. Make a new one.' USING ERRCODE = 'RC422', HINT = 'backup_outdated'; END IF;
    PERFORM auth.platform_note('clinic.deleted', p_tenant, jsonb_build_object('reason', btrim(p_reason), 'slug', p_slug, 'backup', e.id));
    PERFORM auth.delete_clinic(p_tenant, btrim(p_reason), e.id);
END $$;

-- A demo clinic holds invented people only: no backup, no waiting.
CREATE OR REPLACE FUNCTION plat.demo_delete(p_tenant uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin('super_admin');
    PERFORM 1 FROM core.tenants WHERE id = p_tenant AND is_demo FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'This is not a demo clinic' USING ERRCODE = 'RC404', HINT = 'not_found'; END IF;
    PERFORM auth.platform_note('clinic.deleted', p_tenant, jsonb_build_object('reason', 'Demo clinic'));
    PERFORM auth.delete_clinic(p_tenant, 'Demo clinic', NULL);
END $$;

COMMIT;
