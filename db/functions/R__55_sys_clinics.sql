-- =============================================================================
-- What the worker does for whole clinics: subscriptions by the calendar (docs 10.3), email to
-- owners, copies of all data (docs 10.7), the end of demo clinics, files of deleted clinics,
-- job health. And the deletion itself, which lives in `auth`, where no API role can call it.
-- Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

-- ---- Email to owners --------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION auth.tell_owners(p_tenant uuid, p_kind text, p_about text, p_data jsonb DEFAULT '{}') RETURNS void
LANGUAGE sql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
    INSERT INTO core.owner_mails (tenant_id, user_id, kind, about, data)
    SELECT u.tenant_id, u.id, p_kind, p_about, p_data FROM core.users u JOIN core.user_roles r ON r.tenant_id = u.tenant_id AND r.user_id = u.id AND r.role_code = 'owner'
     WHERE u.tenant_id = p_tenant AND u.status = 'active' AND u.archived_at IS NULL AND u.support_until IS NULL
    ON CONFLICT DO NOTHING
$$;

-- The next one to write. Comes back after five minutes if nobody reports how it went.
CREATE OR REPLACE FUNCTION sys.owner_mail_claim() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE m core.owner_mails%ROWTYPE; v jsonb;
BEGIN
    LOOP
        SELECT * INTO m FROM core.owner_mails WHERE status = 'queued' AND next_try_at <= now() ORDER BY next_try_at, id LIMIT 1 FOR UPDATE SKIP LOCKED;
        IF NOT FOUND THEN RETURN NULL; END IF;
        SELECT m.data || jsonb_build_object('id', m.id, 'kind', m.kind, 'to', u.email, 'name', u.full_name, 'clinic', t.name) INTO v FROM core.users u JOIN core.tenants t ON t.id = u.tenant_id
         WHERE u.tenant_id = m.tenant_id AND u.id = m.user_id AND u.status = 'active' AND u.archived_at IS NULL
           -- Only while it is still true.
           AND CASE m.kind WHEN 'next_step' THEN EXISTS (SELECT 1 FROM core.next_step(t.id) n WHERE n.status = m.data ->> 'status' AND to_jsonb(n.at) = m.data -> 'at' AND n.at > now())
                           WHEN 'status' THEN t.status = m.data ->> 'status'
                           WHEN 'support_request' THEN EXISTS (SELECT 1 FROM core.support_grants g WHERE g.id = m.about::uuid AND g.status = 'asked' AND g.expires_at > now())
                           WHEN 'support_opened' THEN true
                           WHEN 'ticket_reply' THEN true
                           ELSE EXISTS (SELECT 1 FROM core.exports e WHERE e.id = m.about::uuid AND e.status = 'ready' AND e.expires_at > now() AND e.requested_by = u.id) END;
        IF FOUND THEN
            UPDATE core.owner_mails SET attempts = attempts + 1, next_try_at = now() + interval '5 minutes' WHERE id = m.id;
            RETURN v;
        END IF;
        UPDATE core.owner_mails SET status = 'skipped', finished_at = now() WHERE id = m.id;
    END LOOP;
END $$;

CREATE OR REPLACE FUNCTION sys.owner_mail_done(p_id uuid, p_sent boolean) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    UPDATE core.owner_mails SET status = CASE WHEN p_sent THEN 'sent' WHEN attempts >= 8 THEN 'failed' ELSE 'queued' END,
           finished_at = CASE WHEN p_sent OR attempts >= 8 THEN now() END, next_try_at = now() + make_interval(mins => attempts * attempts * 5)
     WHERE id = p_id AND status = 'queued'
$$;

-- ---- Subscriptions by the calendar (docs 10.3) ----------------------------------------------------------

-- The one way a clinic's status changes, by hand or by the calendar. Told to the owners, written in both logs.
CREATE OR REPLACE FUNCTION auth.set_status(p_tenant uuid, p_status text, p_reason text, p_by_hand boolean) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_old text; v_account uuid; v_demo boolean;
BEGIN
    SELECT status, is_demo INTO STRICT v_old, v_demo FROM core.tenants WHERE id = p_tenant FOR UPDATE;
    UPDATE core.tenants SET status = p_status, status_reason = p_reason, status_changed_at = now(), status_by_hand = p_by_hand AND p_status IN ('read_only', 'suspended', 'closed') WHERE id = p_tenant;
    -- auth.people now says who is blocked. Their sessions end; reactivating does not bring them back.
    FOR v_account IN SELECT account_id FROM auth.people WHERE tenant_id = p_tenant AND blocked IS NOT NULL LOOP
        PERFORM auth.end_sessions(v_account, 'clinic_' || p_status);
    END LOOP;
    PERFORM auth.platform_log('clinic.status_changed', 'tenant', p_tenant, jsonb_build_object('from', v_old, 'to', p_status, 'reason', p_reason), p_tenant);
    IF NOT v_demo THEN PERFORM auth.tell_owners(p_tenant, 'status', p_status || ' ' || now(), jsonb_build_object('status', p_status)); END IF;
END $$;

-- Every hour: moves on what is due, and writes a week and a day ahead. Returns how many clinics moved.
CREATE OR REPLACE FUNCTION sys.subscriptions_advance() RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE t record; n int := 0;
BEGIN
    FOR t IN SELECT x.id, s.status FROM core.tenants x CROSS JOIN LATERAL core.next_step(x.id) s WHERE s.at <= now() ORDER BY x.id FOR UPDATE OF x SKIP LOCKED LOOP
        PERFORM auth.set_status(t.id, t.status, CASE t.status WHEN 'active' THEN 'The trial is over and the subscription is paid' WHEN 'past_due' THEN 'The renewal was not paid'
                                                                  WHEN 'suspended' THEN 'Unpaid for too long' ELSE 'The trial or the time to pay is over' END, false);
        n := n + 1;
    END LOOP;
    -- After a pause only the nearest warning, not both.
    PERFORM auth.tell_owners(x.id, 'next_step', s.status || ' ' || s.at || CASE WHEN s.at <= now() + interval '1 day' THEN ' 1' ELSE ' 7' END, jsonb_build_object('status', s.status, 'at', s.at, 'now', x.status))
       FROM core.tenants x CROSS JOIN LATERAL core.next_step(x.id) s WHERE s.status <> 'active' AND s.at > now() AND s.at <= now() + interval '7 days';
    -- Support access that ran out: the list should say so, and the guest's sessions end.
    PERFORM auth.support_close(id) FROM core.support_grants WHERE status IN ('asked', 'given') AND expires_at <= now();
    RETURN n;
END $$;

-- ---- Support access: the console's one-minute code becomes a session in the clinic ----------------------------

CREATE OR REPLACE FUNCTION sys.support_enter(p_code bytea, p_refresh bytea, p_device text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v uuid;
BEGIN
    UPDATE auth.one_time_tokens t SET used_at = now() FROM auth.people p
     WHERE t.token_hash = p_code AND t.kind = 'support' AND t.used_at IS NULL AND t.expires_at > now() AND p.account_id = t.account_id AND p.active AND p.blocked IS DISTINCT FROM 'tenant_closed' RETURNING t.account_id INTO v;
    IF v IS NULL THEN RAISE EXCEPTION 'This link is not valid any more. Open the clinic again from the console.' USING ERRCODE = 'RC404', HINT = 'link_expired'; END IF;
    RETURN auth.open_session(v, p_refresh, p_device);
END $$;

-- ---- Copies of a clinic's data ------------------------------------------------------------------------------------

-- The tables of a clinic. Never credentials or messages on their way.
CREATE OR REPLACE FUNCTION core.clinic_tables(p_kind text) RETURNS TABLE (rel regclass)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT c.oid::regclass FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
     WHERE c.relkind = 'r' AND s.nspname IN ('core', 'clinic', 'patient', 'sched', 'emr', 'inv', 'bill', 'hr')
       AND (c.oid = 'core.tenants'::regclass OR EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped))
       AND c.oid NOT IN ('core.outbox'::regclass, 'core.exports'::regclass, 'core.owner_mails'::regclass, 'core.message_channels'::regclass)
       AND (p_kind = 'backup' OR c.oid NOT IN ('core.notifications'::regclass, 'core.tenant_features'::regclass, 'core.subscription_payments'::regclass, 'core.ticket_notes'::regclass))
     ORDER BY s.nspname, c.relname
$$;

-- Which rows of a table are about one patient ($1 the clinic, $2 the patient): by its patient, or by the record it is a part of. NULL: none.
CREATE OR REPLACE FUNCTION core.patient_rows(p_table regclass, p_depth int DEFAULT 0) RETURNS text
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v text; v_part text; k record;
BEGIN
    IF p_table = 'patient.patients'::regclass THEN RETURN '(id = $2 OR merged_into = $2)'; END IF;
    IF p_depth > 3 OR split_part(p_table::text, '.', 1) IN ('core', 'clinic') OR p_table IN ('patient.merges'::regclass, 'patient.restricted_to'::regclass, 'patient.portal_accounts'::regclass) THEN RETURN NULL; END IF;
    IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = p_table AND attname = 'patient_id' AND NOT attisdropped) THEN RETURN 'patient_id = $2'; END IF;
    FOR k IN SELECT confrelid::regclass AS parent, (SELECT attname FROM pg_attribute WHERE attrelid = conrelid AND attnum = conkey[2]) AS col FROM pg_constraint
              WHERE conrelid = p_table AND contype = 'f' AND confrelid <> conrelid AND cardinality(conkey) = 2 LOOP
        v_part := core.patient_rows(k.parent, p_depth + 1);
        IF v_part IS NOT NULL THEN v := concat_ws(' OR ', v, format('%I IN (SELECT id FROM %s WHERE tenant_id = $1 AND %s)', k.col, k.parent, v_part)); END IF;
    END LOOP;
    RETURN '(' || v || ')'; -- NULL without a parent
END $$;

CREATE OR REPLACE FUNCTION core.table_columns(p_table regclass, p_kind text) RETURNS TABLE (name name, type text, target text)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT a.attname, format_type(a.atttypid, a.atttypmod),
           (SELECT k.confrelid::regclass::text FROM pg_constraint k WHERE k.conrelid = p_table AND k.contype = 'f' AND k.conkey[cardinality(k.conkey)] = a.attnum ORDER BY k.oid LIMIT 1)
      FROM pg_attribute a WHERE a.attrelid = p_table AND a.attnum > 0 AND NOT a.attisdropped
       AND (p_kind = 'backup' OR (a.atttypid <> 'bytea'::regtype AND a.attname NOT IN ('idempotency_key', 'phone_digits', 'busy'))) ORDER BY a.attnum
$$;

-- The next copy to make: which tables with which columns, and the files. A worker that stops loses it after an hour.
CREATE OR REPLACE FUNCTION sys.export_claim() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e core.exports%ROWTYPE;
BEGIN
    UPDATE core.exports SET status = 'failed', then_delete = NULL, working_until = NULL WHERE status = 'working' AND working_until <= now() AND attempts >= 3;
    SELECT * INTO e FROM core.exports WHERE status = 'queued' OR (status = 'working' AND working_until <= now()) ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN RETURN NULL; END IF;
    UPDATE core.exports SET status = 'working', attempts = attempts + 1, working_until = now() + interval '1 hour' WHERE id = e.id;
    RETURN jsonb_build_object('id', e.id, 'tenantId', e.tenant_id, 'kind', e.kind, 'clinic', (SELECT name FROM core.tenants WHERE id = e.tenant_id), 'slug', (SELECT slug FROM core.tenants WHERE id = e.tenant_id), 'thenDelete', e.then_delete IS NOT NULL,
        'tables', (SELECT jsonb_agg(jsonb_build_object('name', t.rel::text, 'columns', (SELECT jsonb_agg(jsonb_build_object('name', c.name, 'type', c.type, 'target', c.target)) FROM core.table_columns(t.rel, e.kind) c)) ORDER BY t.rel::text)
                     FROM core.clinic_tables(e.kind) t WHERE e.kind <> 'patient' OR core.patient_rows(t.rel) IS NOT NULL));
END $$;

-- Rows of one table, in pages. Called inside one snapshot, so the pages fit together.
CREATE OR REPLACE FUNCTION sys.export_rows(p_id uuid, p_table text, p_after text, p_limit int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e core.exports%ROWTYPE; v_rel regclass; v_drop text[]; v jsonb;
BEGIN
    SELECT * INTO e FROM core.exports WHERE id = p_id AND status = 'working';
    SELECT t.rel INTO v_rel FROM core.clinic_tables(e.kind) t WHERE t.rel::text = p_table;
    IF v_rel IS NULL THEN RAISE EXCEPTION 'Not a table of this copy' USING ERRCODE = 'RC404', HINT = 'not_found'; END IF;
    v_drop := ARRAY(SELECT attname FROM pg_attribute WHERE attrelid = v_rel AND attnum > 0 AND NOT attisdropped EXCEPT SELECT name FROM core.table_columns(v_rel, e.kind));
    EXECUTE format('SELECT jsonb_build_object(''rows'', coalesce(jsonb_agg(to_jsonb(x.r) - $4 ORDER BY x.at), ''[]''), ''next'', (array_agg(x.at::text ORDER BY x.at DESC))[1])
                      FROM (SELECT r, r.ctid AS at FROM %s r WHERE %I = $1 AND ($3 IS NULL OR r.ctid > $3::tid) AND ($2 IS NULL OR %s) ORDER BY r.ctid LIMIT $5) x',
                   v_rel, CASE WHEN v_rel = 'core.tenants'::regclass THEN 'id' ELSE 'tenant_id' END, CASE WHEN e.kind = 'patient' THEN core.patient_rows(v_rel) ELSE 'true' END)
       INTO v USING e.tenant_id, e.patient_id, p_after, v_drop, p_limit;
    RETURN v;
END $$;

-- The files that go with it, with a readable place for each.
CREATE OR REPLACE FUNCTION sys.export_files(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'mime', f.mime, 'folder', concat_ws(' ', p.mrn, p.full_name), 'title', d.title) ORDER BY f.id), '[]')
      FROM core.exports e JOIN core.media_files f ON f.tenant_id = e.tenant_id AND f.used_as IS NOT NULL
      LEFT JOIN patient.documents d ON d.tenant_id = f.tenant_id AND d.file_id = f.id
      LEFT JOIN patient.patients p ON p.tenant_id = f.tenant_id AND (p.id = d.patient_id OR p.photo_file_id = f.id)
     WHERE e.id = p_id AND e.status = 'working' AND e.kind <> 'excel' AND (e.kind <> 'patient' OR p.id = e.patient_id)
$$;

-- For a patient's own copy: the names behind the ids of people, branches and services in it.
CREATE OR REPLACE FUNCTION sys.export_names(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_agg(jsonb_build_array(x.kind, x.id, x.name) ORDER BY x.kind, x.name) FROM core.exports e CROSS JOIN LATERAL (
        SELECT 'person' AS kind, u.id, u.full_name AS name FROM core.users u WHERE u.tenant_id = e.tenant_id AND u.support_until IS NULL
        UNION ALL SELECT 'practitioner', p.id, concat_ws(' ', p.title, u.full_name) FROM clinic.practitioners p JOIN core.users u ON u.tenant_id = p.tenant_id AND u.id = p.user_id WHERE p.tenant_id = e.tenant_id
        UNION ALL SELECT 'branch', b.id, b.name FROM core.branches b WHERE b.tenant_id = e.tenant_id
        UNION ALL SELECT 'service', s.id, s.name FROM clinic.services s WHERE s.tenant_id = e.tenant_id) x
     WHERE e.id = p_id AND e.status = 'working'
$$;

-- p_sha256 NULL: it did not work; tried three times. A copy waits three days, a backup thirty.
CREATE OR REPLACE FUNCTION sys.export_done(p_id uuid, p_rows jsonb, p_size bigint, p_sha256 bytea) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e core.exports%ROWTYPE;
BEGIN
    IF p_sha256 IS NULL THEN
        UPDATE core.exports SET status = CASE WHEN attempts >= 3 THEN 'failed' ELSE 'queued' END, then_delete = CASE WHEN attempts < 3 THEN then_delete END, working_until = NULL WHERE id = p_id AND status = 'working';
        RETURN;
    END IF;
    UPDATE core.exports SET status = 'ready', working_until = NULL, rows = p_rows, size_bytes = p_size, sha256 = p_sha256, ready_at = now(), expires_at = now() + CASE WHEN kind IN ('backup', 'excel') THEN interval '30 days' ELSE interval '3 days' END
     WHERE id = p_id AND status = 'working' RETURNING * INTO e;
    IF FOUND AND e.requested_by IS NOT NULL THEN
        INSERT INTO core.owner_mails (tenant_id, user_id, kind, about) VALUES (e.tenant_id, e.requested_by, 'export_ready', e.id::text) ON CONFLICT DO NOTHING;
    END IF;
END $$;

-- Copies whose time is over. The API removes the files in the same transaction.
CREATE OR REPLACE FUNCTION sys.exports_expire(p_limit int) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    WITH old AS (SELECT id FROM core.exports WHERE status = 'ready' AND expires_at <= now() ORDER BY id LIMIT p_limit FOR UPDATE SKIP LOCKED),
    gone AS (UPDATE core.exports e SET status = 'gone' FROM old WHERE e.id = old.id RETURNING e.tenant_id, e.id)
    SELECT coalesce(jsonb_agg(jsonb_build_object('tenantId', tenant_id, 'id', id)), '[]') FROM gone
$$;

-- ---- Deleting a clinic (SA-3) ------------------------------------------------------------------------------------------------

-- How many rows of each table, as the backup counts them.
CREATE OR REPLACE FUNCTION auth.clinic_rows(p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE t regclass; n bigint; v jsonb := '{}';
BEGIN
    FOR t IN SELECT rel FROM core.clinic_tables('backup') LOOP
        EXECUTE format('SELECT count(*) FROM %s WHERE %I = $1', t, CASE WHEN t = 'core.tenants'::regclass THEN 'id' ELSE 'tenant_id' END) INTO n USING p_tenant;
        v := v || jsonb_build_object(t::text, n);
    END LOOP;
    RETURN v;
END $$;

-- The one place where a clinic's rows are really deleted. The callers have checked everything.
CREATE OR REPLACE FUNCTION auth.delete_clinic(p_tenant uuid, p_reason text, p_backup uuid) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    INSERT INTO core.clinic_deletions (clinic_id, name, slug, was_demo, reason, admin_id, backup_id, backup_sha256, backup_size, rows)
    SELECT x.id, x.name, x.slug, x.is_demo, p_reason, coalesce(nullif(current_setting('app.platform_admin_id', true), '')::uuid, e.requested_by_admin), p_backup, e.sha256, e.size_bytes, auth.clinic_rows(x.id) FROM core.tenants x LEFT JOIN core.exports e ON e.id = p_backup WHERE x.id = p_tenant;
    PERFORM auth.delete_rows(p_tenant);
END $$;

CREATE OR REPLACE FUNCTION auth.delete_rows(p_tenant uuid) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE t regclass;
BEGIN
    PERFORM set_config('app.moving_clinic', 'on', true);
    SET CONSTRAINTS ALL DEFERRED;
    DELETE FROM auth.accounts a WHERE a.user_id IN (SELECT id FROM core.users WHERE tenant_id = p_tenant) OR a.patient_account_id IN (SELECT id FROM patient.portal_accounts WHERE tenant_id = p_tenant);
    FOR t IN SELECT c.oid::regclass FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped WHERE c.relkind = 'r' AND c.relnamespace <> pg_my_temp_schema() LOOP
        EXECUTE format('DELETE FROM %s WHERE tenant_id = $1', t) USING p_tenant;
    END LOOP;
    DELETE FROM core.sql_changes WHERE about_tenant = p_tenant;
    DELETE FROM core.tenants WHERE id = p_tenant;
    SET CONSTRAINTS ALL IMMEDIATE; -- anything left behind stops it here
    PERFORM set_config('app.moving_clinic', '', true);
END $$;

-- The worker, once the backup is in the backup folder and was read back. Nothing may have changed since.
CREATE OR REPLACE FUNCTION sys.tenant_delete_finish(p_export uuid, p_sha256 bytea) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e core.exports%ROWTYPE; t core.tenants%ROWTYPE;
BEGIN
    SELECT x.* INTO t FROM core.tenants x JOIN core.exports y ON y.tenant_id = x.id WHERE y.id = p_export FOR UPDATE OF x;
    SELECT * INTO e FROM core.exports WHERE id = p_export FOR UPDATE;
    IF e.id IS NULL OR e.then_delete IS NULL THEN RETURN false; END IF; -- called off
    IF e.status <> 'ready' OR t.status <> 'closed' OR e.sha256 IS DISTINCT FROM p_sha256 OR e.rows IS DISTINCT FROM auth.clinic_rows(e.tenant_id) THEN
        UPDATE core.exports SET then_delete = NULL, error = CASE WHEN t.status <> 'closed' THEN 'not_closed' WHEN e.sha256 IS DISTINCT FROM p_sha256 THEN 'backup_damaged' ELSE 'changed_meanwhile' END WHERE id = e.id;
        RETURN false;
    END IF;
    INSERT INTO core.platform_audit (admin_id, about_tenant, action, entity_type, entity_id, changes) VALUES (e.requested_by_admin, e.tenant_id, 'clinic.deleted', 'tenant', e.tenant_id, jsonb_build_object('reason', e.then_delete, 'slug', t.slug, 'backup', e.id));
    PERFORM auth.delete_clinic(e.tenant_id, e.then_delete, e.id);
    RETURN true;
END $$;

-- Backups that are ready but whose clinic is still there: the server stopped in between.
CREATE OR REPLACE FUNCTION sys.tenant_delete_claim() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT jsonb_build_object('id', e.id, 'tenantId', e.tenant_id, 'slug', t.slug) FROM core.exports e JOIN core.tenants t ON t.id = e.tenant_id WHERE e.then_delete IS NOT NULL AND e.status = 'ready' ORDER BY e.id LIMIT 1 $$;

-- Demo clinics whose time is over. Each in its own call, so one that fails does not hold up the others.
CREATE OR REPLACE FUNCTION sys.demo_clinic_expire() RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v uuid;
BEGIN
    SELECT id INTO v FROM core.tenants WHERE is_demo AND demo_ends_at <= now() ORDER BY demo_ends_at LIMIT 1 FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN RETURN false; END IF;
    PERFORM auth.platform_log('clinic.deleted', 'tenant', v, jsonb_build_object('reason', 'Demo clinic, time over'));
    PERFORM auth.delete_clinic(v, 'Demo clinic, time over', NULL);
    RETURN true;
END $$;

-- Files of clinics that are gone: all but the backup at once, the backup after thirty days.
CREATE OR REPLACE FUNCTION sys.deleted_files_take() RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    WITH next AS (SELECT clinic_id, files FROM core.clinic_deletions WHERE files = 'all' OR (files = 'backup' AND deleted_at < now() - interval '30 days') ORDER BY deleted_at LIMIT 1 FOR UPDATE SKIP LOCKED)
    UPDATE core.clinic_deletions d SET files = CASE WHEN next.files = 'all' AND d.backup_id IS NOT NULL THEN 'backup' ELSE 'none' END FROM next WHERE d.clinic_id = next.clinic_id
    RETURNING jsonb_build_object('tenantId', d.clinic_id, 'keep', CASE d.files WHEN 'backup' THEN d.backup_id END)
$$;

-- ---- Bringing a clinic back (tools/platform/restore-clinic.mjs; as the database owner, never from the API) ------------------------

CREATE OR REPLACE FUNCTION auth.restore_rows(p_table text, p_rows jsonb) RETURNS bigint
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_rel regclass; v_cols text; n bigint;
BEGIN
    SELECT t.rel INTO v_rel FROM core.clinic_tables('backup') t WHERE t.rel::text = p_table;
    IF v_rel IS NULL THEN RAISE EXCEPTION 'Unknown table %', p_table; END IF;
    PERFORM set_config('app.moving_clinic', 'on', true);
    SET CONSTRAINTS ALL DEFERRED;
    SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) INTO v_cols FROM pg_attribute WHERE attrelid = v_rel AND attnum > 0 AND NOT attisdropped AND attgenerated = '';
    EXECUTE format('INSERT INTO %s (%s) SELECT %2$s FROM jsonb_populate_recordset(NULL::%1$s, $1)', v_rel, v_cols) USING p_rows;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END $$;

-- Passwords were not in the backup: everyone chooses a new one with "Forgot password".
CREATE OR REPLACE FUNCTION auth.restore_finish(p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    INSERT INTO auth.accounts (user_id) SELECT id FROM core.users WHERE tenant_id = p_tenant ON CONFLICT DO NOTHING;
    INSERT INTO auth.accounts (patient_account_id) SELECT id FROM patient.portal_accounts WHERE tenant_id = p_tenant ON CONFLICT DO NOTHING;
    SET CONSTRAINTS ALL IMMEDIATE;
    PERFORM set_config('app.moving_clinic', '', true);
    DELETE FROM core.clinic_deletions WHERE clinic_id = p_tenant;
    PERFORM auth.platform_log('clinic.restored', 'tenant', p_tenant);
    RETURN auth.clinic_rows(p_tenant);
END $$;

-- ---- Job health ----------------------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION sys.job_ran(p_name text, p_error text) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    INSERT INTO core.job_runs (name, ok_at, failed_at, error_code, failures) VALUES (p_name, CASE WHEN p_error IS NULL THEN now() END, CASE WHEN p_error IS NOT NULL THEN now() END, p_error, (p_error IS NOT NULL)::int)
    ON CONFLICT (name) DO UPDATE SET ok_at = coalesce(EXCLUDED.ok_at, job_runs.ok_at), failed_at = coalesce(EXCLUDED.failed_at, job_runs.failed_at),
        error_code = coalesce(EXCLUDED.error_code, job_runs.error_code), failures = CASE WHEN p_error IS NULL THEN 0 ELSE job_runs.failures + 1 END
$$;

COMMIT;
