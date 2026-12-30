-- =============================================================================
-- What the worker in the API does on its own, for every clinic (docs 2.11): events, email,
-- reminders, housekeeping. Called without any identity, so nothing here takes a clinic from
-- outside. Rows are taken with SKIP LOCKED: two workers never do the same thing twice.
-- And the link in a reminder, which works without signing in.
-- Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

-- ---- Events for the open screens ------------------------------------------------------------

CREATE OR REPLACE FUNCTION sys.outbox_take(p_limit int) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    WITH next AS (SELECT id FROM core.outbox WHERE published_at IS NULL ORDER BY id LIMIT p_limit FOR UPDATE SKIP LOCKED),
    taken AS (UPDATE core.outbox o SET published_at = now() FROM next WHERE o.id = next.id RETURNING o.*)
    SELECT coalesce(jsonb_agg(jsonb_build_object('tenantId', tenant_id, 'branchId', branch_id, 'event', event, 'payload', payload) ORDER BY id), '[]') FROM taken
$$;

-- ---- Email and WhatsApp about appointments ------------------------------------------------------

-- Reminders that are due, and each practitioner's morning message. Safe to run at any time.
CREATE OR REPLACE FUNCTION sys.notifications_plan() RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE n int; m int; k int; c int;
BEGIN
    WITH open AS (SELECT t.id, core.tenant_settings(t.id) -> 'booking' AS b FROM core.tenants t WHERE t.status NOT IN ('suspended', 'closed') AND core.tenant_has_feature(t.id, 'appointments'))
    INSERT INTO core.notifications (tenant_id, branch_id, kind, appointment_id, starts_at, hours_before, channel)
    SELECT a.tenant_id, a.branch_id, 'reminder', a.id, a.starts_at, h.hours, r.channel
      FROM open JOIN sched.appointments a ON a.tenant_id = open.id AND a.status IN ('booked', 'confirmed') AND a.starts_at > now() AND a.starts_at < now() + interval '8 days'
      JOIN patient.patients p ON p.tenant_id = a.tenant_id AND p.id = a.patient_id AND p.status <> 'deceased' AND p.wants_reminders
      -- After a pause only the latest one, not all that were missed.
      CROSS JOIN LATERAL (SELECT min(x::int) AS hours FROM jsonb_array_elements_text(open.b -> 'reminderHours') x WHERE a.starts_at - make_interval(hours => x::int) <= now()) h
      CROSS JOIN LATERAL core.reach(a.tenant_id, 'reminder', p.email, p.wants_whatsapp) AS r (channel)
     WHERE NOT a.needs_approval AND h.hours IS NOT NULL AND a.created_at < a.starts_at - make_interval(hours => h.hours)
       -- Whoever was told this time a moment ago needs no reminder.
       AND NOT EXISTS (SELECT 1 FROM core.notifications x WHERE x.tenant_id = a.tenant_id AND x.appointment_id = a.id AND x.kind IN ('booked', 'confirmed', 'moved') AND x.starts_at = a.starts_at
                          AND x.created_at >= a.starts_at - make_interval(hours => h.hours))
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;

    INSERT INTO core.notifications (tenant_id, branch_id, kind, day, practitioner_id)
    SELECT DISTINCT b.tenant_id, b.id, 'day_sheet', l.now::date, a.practitioner_id
      FROM core.tenants t JOIN core.branches b ON b.tenant_id = t.id AND b.archived_at IS NULL
      CROSS JOIN LATERAL (SELECT now() AT TIME ZONE b.timezone AS now) l
      JOIN sched.appointments a ON a.tenant_id = b.tenant_id AND a.branch_id = b.id AND a.status IN ('booked', 'confirmed')
       AND a.starts_at >= l.now::date::timestamp AT TIME ZONE b.timezone AND a.starts_at < (l.now::date + 1)::timestamp AT TIME ZONE b.timezone
     WHERE t.status NOT IN ('suspended', 'closed') AND core.tenant_has_feature(t.id, 'appointments') AND (core.tenant_settings(t.id) #>> '{booking,daySheet}')::boolean
       AND l.now::time BETWEEN '06:00' AND '12:00'
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS m = ROW_COUNT;

    -- What runs low or out of date, for those who order, where the clinic wants it.
    INSERT INTO core.notifications (tenant_id, branch_id, kind, day, user_id)
    SELECT DISTINCT b.tenant_id, b.id, 'stock', l.now::date, u.id
      FROM core.tenants t JOIN core.branches b ON b.tenant_id = t.id AND b.archived_at IS NULL CROSS JOIN LATERAL (SELECT now() AT TIME ZONE b.timezone AS now) l
      JOIN core.users u ON u.tenant_id = t.id AND u.status = 'active' AND u.archived_at IS NULL
      JOIN core.user_roles ur ON ur.tenant_id = t.id AND ur.user_id = u.id AND ur.role_code IN ('pharmacist', 'inventory_manager')
       AND NOT EXISTS (SELECT 1 FROM core.user_modules um WHERE um.tenant_id = t.id AND um.user_id = u.id AND um.module_code = 'stock' AND NOT um.allowed)
     WHERE t.status NOT IN ('suspended', 'closed') AND (core.tenant_settings(t.id) #>> '{inventory,digest}')::boolean AND core.tenant_has_feature(t.id, 'inventory') AND l.now::time BETWEEN '06:00' AND '12:00'
       AND EXISTS (SELECT 1 FROM core.user_branches x WHERE x.tenant_id = t.id AND x.user_id = u.id AND x.branch_id = b.id)
       AND NOT EXISTS (SELECT 1 FROM core.notifications x WHERE x.tenant_id = t.id AND x.branch_id = b.id AND x.kind = 'stock' AND x.day = l.now::date AND x.user_id = u.id)
       AND EXISTS (SELECT 1 FROM core.branch_stock(t.id, b.id) s WHERE s.low OR s.near > 0 OR s.expired > 0)
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS k = ROW_COUNT;

    -- "Time for your next visit", a week before the day, to who has an address, wants it and has not booked.
    INSERT INTO core.notifications (tenant_id, branch_id, kind, day, recall_id, channel)
    SELECT r.tenant_id, r.branch_id, 'recall', r.due_on, r.id, w.channel
      FROM core.tenants t JOIN core.branches b ON b.tenant_id = t.id AND b.archived_at IS NULL CROSS JOIN LATERAL (SELECT now() AT TIME ZONE b.timezone AS now) l
      JOIN sched.recalls r ON r.tenant_id = b.tenant_id AND r.branch_id = b.id AND r.status = 'due' AND r.due_on BETWEEN l.now::date - 14 AND l.now::date + 7
      JOIN patient.patients p ON p.tenant_id = r.tenant_id AND p.id = r.patient_id AND p.status = 'active' AND p.wants_recalls
      CROSS JOIN LATERAL core.reach(r.tenant_id, 'recall', p.email, p.wants_whatsapp) AS w (channel)
     WHERE t.status NOT IN ('suspended', 'closed') AND core.tenant_has_feature(t.id, 'appointments') AND l.now::time BETWEEN '08:00' AND '18:00'
       AND NOT EXISTS (SELECT 1 FROM sched.appointments a WHERE a.tenant_id = r.tenant_id AND a.patient_id = r.patient_id AND a.starts_at > now() AND a.status IN ('booked', 'confirmed'))
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS c = ROW_COUNT;
    RETURN n + m + k + c;
END $$;

-- The next message to write, with what is true now; NULL when there is none. What is no longer true
-- is not sent. It comes back after five minutes if nobody reports how it went.
CREATE OR REPLACE FUNCTION sys.notification_claim(p_link bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE n core.notifications%ROWTYPE; a sched.appointments%ROWTYPE; v jsonb; v_tz text; v_to text; v_name text; v_count int; v_first timestamptz; v_ok boolean;
BEGIN
    LOOP
        SELECT * INTO n FROM core.notifications WHERE status = 'queued' AND next_try_at <= now() ORDER BY next_try_at, id LIMIT 1 FOR UPDATE SKIP LOCKED;
        IF NOT FOUND THEN RETURN NULL; END IF;
        SELECT jsonb_build_object('id', n.id, 'tenantId', n.tenant_id, 'channel', n.channel, 'kind', n.kind, 'clinic', t.name, 'branch', b.name, 'phone', coalesce(b.phone, core.tenant_settings(t.id) #>> '{profile,phone}'), 'confirm', false,
                                  'portal', CASE WHEN core.portal_is_open(t.id) THEN t.slug END),
               b.timezone, t.status NOT IN ('suspended', 'closed') AND (NOT t.is_demo OR n.kind IN ('day_sheet', 'stock')) -- the patients of a demo clinic are invented
          INTO v, v_tz, v_ok FROM core.tenants t JOIN core.branches b ON b.tenant_id = t.id WHERE t.id = n.tenant_id AND b.id = n.branch_id;
        v_to := NULL;
        IF n.kind = 'day_sheet' THEN
            SELECT count(*), min(x.starts_at) INTO v_count, v_first FROM sched.appointments x
             WHERE x.tenant_id = n.tenant_id AND x.branch_id = n.branch_id AND x.practitioner_id = n.practitioner_id AND x.status IN ('booked', 'confirmed')
               AND x.starts_at >= n.day::timestamp AT TIME ZONE v_tz AND x.starts_at < (n.day + 1)::timestamp AT TIME ZONE v_tz;
            SELECT u.email, u.full_name INTO v_to, v_name FROM clinic.practitioners p JOIN core.users u ON u.tenant_id = p.tenant_id AND u.id = p.user_id
             WHERE p.tenant_id = n.tenant_id AND p.id = n.practitioner_id AND u.status = 'active' AND u.archived_at IS NULL;
            v_ok := v_ok AND v_count > 0 AND n.day = (now() AT TIME ZONE v_tz)::date;
            v := v || jsonb_build_object('name', v_name, 'count', v_count, 'times', jsonb_build_array(core.local_time(v_first, v_tz)));
        ELSIF n.kind = 'stock' THEN
            SELECT u.email, u.full_name INTO v_to, v_name FROM core.users u WHERE u.tenant_id = n.tenant_id AND u.id = n.user_id AND u.status = 'active' AND u.archived_at IS NULL;
            v := v || (SELECT jsonb_build_object('name', v_name, 'low', count(*) FILTER (WHERE s.low), 'expiring', count(*) FILTER (WHERE s.near > 0), 'expired', count(*) FILTER (WHERE s.expired > 0)) FROM core.branch_stock(n.tenant_id, n.branch_id) s);
            v_ok := v_ok AND n.day = (now() AT TIME ZONE v_tz)::date;
        ELSIF n.kind = 'recall' THEN
            SELECT CASE n.channel WHEN 'email' THEN p.email ELSE p.phone END INTO v_to FROM sched.recalls r JOIN patient.patients p ON p.tenant_id = r.tenant_id AND p.id = r.patient_id
             WHERE r.tenant_id = n.tenant_id AND r.id = n.recall_id AND r.status = 'due' AND r.due_on = n.day AND p.status = 'active' AND p.wants_recalls AND n.channel IN (SELECT core.reach(n.tenant_id, n.kind, p.email, p.wants_whatsapp));
        ELSE
            SELECT * INTO a FROM sched.appointments WHERE tenant_id = n.tenant_id AND id = n.appointment_id;
            SELECT CASE n.channel WHEN 'email' THEN p.email ELSE p.phone END INTO v_to FROM patient.patients p
             WHERE p.tenant_id = n.tenant_id AND p.id = a.patient_id AND p.status <> 'deceased' AND n.channel IN (SELECT core.reach(n.tenant_id, n.kind, p.email, p.wants_whatsapp));
            v_ok := v_ok AND a.starts_at = n.starts_at AND a.starts_at > now()
                AND CASE n.kind WHEN 'cancelled' THEN a.status = 'cancelled' WHEN 'requested' THEN a.status = 'booked' AND a.needs_approval ELSE a.status IN ('booked', 'confirmed') AND NOT a.needs_approval END;
            -- A series is one email with all its times.
            v := v || jsonb_build_object('confirm', n.channel = 'email' AND n.kind = 'reminder' AND a.status = 'booked', 'times',
                (SELECT jsonb_agg(core.local_time(x.starts_at, v_tz) ORDER BY x.starts_at) FROM sched.appointments x
                  WHERE x.tenant_id = a.tenant_id AND (x.id = a.id OR (x.series_id = a.series_id AND x.starts_at > a.starts_at
                    AND CASE n.kind WHEN 'booked' THEN x.status IN ('booked', 'confirmed') WHEN 'cancelled' THEN x.status = 'cancelled' AND x.updated_at = a.updated_at ELSE false END))));
        END IF;
        IF v_ok AND v_to IS NOT NULL THEN
            UPDATE core.notifications SET attempts = attempts + 1, next_try_at = now() + interval '5 minutes', link_hash = CASE WHEN (v ->> 'confirm')::boolean OR (n.kind = 'recall' AND n.channel = 'email') THEN p_link END WHERE id = n.id;
            RETURN v || jsonb_build_object('to', v_to);
        END IF;
        UPDATE core.notifications SET status = 'skipped', finished_at = now() WHERE id = n.id;
    END LOOP;
END $$;

-- Tried again after 1, 4, 9 and 16 minutes, unless that is pointless (p_final). Then reception calls (AP-8).
DROP FUNCTION IF EXISTS sys.notification_done(uuid, boolean); -- it had two parameters before
CREATE OR REPLACE FUNCTION sys.notification_done(p_id uuid, p_sent boolean, p_error text DEFAULT NULL, p_final boolean DEFAULT false) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    UPDATE core.notifications SET status = CASE WHEN p_sent THEN 'sent' WHEN p_final OR attempts >= 5 THEN 'failed' ELSE 'queued' END, error = left(p_error, 40),
           finished_at = CASE WHEN p_sent OR p_final OR attempts >= 5 THEN now() END, next_try_at = now() + make_interval(mins => attempts * attempts)
     WHERE id = p_id AND status = 'queued'
$$;

-- ---- Account emails that the mail server did not take ----------------------------------------------

CREATE OR REPLACE FUNCTION sys.mail_retry_add(p_id uuid, p_sealed text, p_minutes int) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$ INSERT INTO core.mail_retries (id, sealed, expires_at) VALUES (p_id, p_sealed, now() + make_interval(mins => p_minutes)) $$;

CREATE OR REPLACE FUNCTION sys.mail_retry_claim() RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    UPDATE core.mail_retries SET attempts = attempts + 1, next_try_at = now() + make_interval(mins => least(attempts * attempts, 60))
     WHERE id = (SELECT id FROM core.mail_retries WHERE sealed IS NOT NULL AND next_try_at <= now() AND expires_at > now() ORDER BY next_try_at LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING jsonb_build_object('id', id, 'sealed', sealed)
$$;

CREATE OR REPLACE FUNCTION sys.mail_retry_sent(p_id uuid) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$ UPDATE core.mail_retries SET sealed = NULL, sent_at = now() WHERE id = p_id $$;

-- ---- Every half minute ------------------------------------------------------------------------------

-- Gives back the times of visitors who did not finish booking within five minutes.
CREATE OR REPLACE FUNCTION sys.holds_release() RETURNS int
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    WITH due AS (SELECT id FROM sched.appointments WHERE status = 'held' AND hold_expires_at <= now() LIMIT 200 FOR UPDATE SKIP LOCKED),
    gone AS (UPDATE sched.appointments a SET status = 'expired' FROM due WHERE a.id = due.id RETURNING a.*),
    told AS (INSERT INTO core.outbox (tenant_id, branch_id, event, payload) SELECT tenant_id, branch_id, 'appointment.changed', jsonb_build_object('id', id, 'status', status) FROM gone)
    SELECT count(*)::int FROM gone
$$;

-- ---- Every hour ------------------------------------------------------------------------------------

-- Appointments of past days that nobody checked in (where the clinic wants that), and old rows.
CREATE OR REPLACE FUNCTION sys.housekeeping() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a sched.appointments%ROWTYPE;
BEGIN
    FOR a IN
        UPDATE sched.appointments x SET status = 'no_show' FROM core.branches b, core.tenants t
         WHERE b.id = x.branch_id AND t.id = x.tenant_id AND x.status IN ('booked', 'confirmed') AND x.starts_at > now() - interval '7 days'
           AND x.starts_at < (now() AT TIME ZONE b.timezone)::date::timestamp AT TIME ZONE b.timezone
           AND t.status NOT IN ('suspended', 'closed', 'read_only') AND (core.tenant_settings(t.id) #>> '{booking,noShow}')::boolean
        RETURNING x.*
    LOOP
        INSERT INTO sched.appointment_events (tenant_id, appointment_id, kind, via) VALUES (a.tenant_id, a.id, 'no_show', 'system');
        UPDATE sched.recalls SET status = 'due', appointment_id = NULL WHERE tenant_id = a.tenant_id AND appointment_id = a.id;
        INSERT INTO core.outbox (tenant_id, branch_id, event, payload) VALUES (a.tenant_id, a.branch_id, 'appointment.changed', jsonb_build_object('id', a.id, 'status', a.status));
    END LOOP;
    -- Times that a visitor looked at and did not take; codes that no longer count for any limit.
    DELETE FROM sched.appointments WHERE status = 'expired' AND patient_id IS NULL AND updated_at < now() - interval '1 day';
    DELETE FROM auth.email_codes WHERE created_at < now() - interval '1 day';
    DELETE FROM auth.sign_in_codes WHERE created_at < now() - interval '1 day';
    DELETE FROM core.outbox WHERE published_at < now() - interval '7 days';
    UPDATE core.mail_retries SET sealed = NULL WHERE sealed IS NOT NULL AND expires_at <= now(); -- given up
    DELETE FROM core.mail_retries WHERE sealed IS NULL AND created_at < now() - interval '30 days';
    DELETE FROM core.owner_mails WHERE finished_at < now() - interval '1 year';
    DELETE FROM core.sql_changes WHERE created_at < now() - interval '90 days';
END $$;

-- Balances that are not the sum of their ledger (I-10). Always none; anything else is a serious fault.
CREATE OR REPLACE FUNCTION sys.stock_check() RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT count(*)::int FROM inv.stock_balances b
      FULL JOIN (SELECT tenant_id, location_id, batch_id, sum(quantity) AS quantity FROM inv.stock_ledger GROUP BY 1, 2, 3) l USING (tenant_id, location_id, batch_id)
     WHERE coalesce(b.quantity, 0) <> coalesce(l.quantity, 0)
$$;

-- Forgets uploads that no record used within a day. The API removes the bytes in the same transaction.
CREATE OR REPLACE FUNCTION sys.unused_files_take(p_limit int) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    WITH old AS (SELECT id FROM core.media_files WHERE used_as IS NULL AND created_at < now() - interval '1 day' ORDER BY id LIMIT p_limit FOR UPDATE SKIP LOCKED),
    gone AS (DELETE FROM core.media_files f USING old WHERE f.id = old.id RETURNING f.tenant_id, f.id)
    SELECT coalesce(jsonb_agg(jsonb_build_object('tenantId', tenant_id, 'id', id)), '[]') FROM gone
$$;

-- ---- "I will come" -----------------------------------------------------------------------------------

-- The link says where and when, never who or what for (P-3).
CREATE OR REPLACE FUNCTION sys.visit_link_get(p_link bytea) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v jsonb;
BEGIN
    SELECT jsonb_build_object('clinic', t.name, 'branch', b.name, 'phone', coalesce(b.phone, core.tenant_settings(t.id) #>> '{profile,phone}'),
               'state', CASE WHEN a.starts_at <> n.starts_at OR a.starts_at <= now() OR a.status NOT IN ('booked', 'confirmed') THEN 'changed' WHEN a.status = 'confirmed' THEN 'confirmed' ELSE 'open' END)
           || core.local_time(n.starts_at, b.timezone) INTO v
      FROM core.notifications n JOIN sched.appointments a ON a.tenant_id = n.tenant_id AND a.id = n.appointment_id JOIN core.tenants t ON t.id = n.tenant_id JOIN core.branches b ON b.id = n.branch_id
     WHERE n.link_hash = p_link AND t.status NOT IN ('suspended', 'closed');
    IF v IS NULL THEN RAISE EXCEPTION 'This link is not valid. Please call the clinic.' USING ERRCODE = 'RC404', HINT = 'link_expired'; END IF;
    RETURN v;
END $$;

CREATE OR REPLACE FUNCTION sys.visit_link_confirm(p_link bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a sched.appointments%ROWTYPE;
BEGIN
    PERFORM sys.visit_link_get(p_link);
    UPDATE sched.appointments x SET status = 'confirmed' FROM core.notifications n
     WHERE n.link_hash = p_link AND x.tenant_id = n.tenant_id AND x.id = n.appointment_id AND x.starts_at = n.starts_at AND x.starts_at > now() AND x.status = 'booked' RETURNING x.* INTO a;
    IF FOUND THEN
        INSERT INTO sched.appointment_events (tenant_id, appointment_id, kind, via) VALUES (a.tenant_id, a.id, 'confirmed', 'link');
        INSERT INTO core.outbox (tenant_id, branch_id, event, payload) VALUES (a.tenant_id, a.branch_id, 'appointment.changed', jsonb_build_object('id', a.id, 'status', a.status));
    END IF;
    RETURN sys.visit_link_get(p_link);
END $$;

-- ---- "No more of these emails" -------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION sys.recall_link_get(p_link bytea) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v jsonb;
BEGIN
    SELECT jsonb_build_object('clinic', t.name, 'stopped', NOT p.wants_recalls) INTO v
      FROM core.notifications n JOIN core.tenants t ON t.id = n.tenant_id JOIN sched.recalls r ON r.tenant_id = n.tenant_id AND r.id = n.recall_id JOIN patient.patients p ON p.tenant_id = r.tenant_id AND p.id = r.patient_id
     WHERE n.link_hash = p_link AND n.kind = 'recall';
    IF v IS NULL THEN RAISE EXCEPTION 'This link is not valid. Please call the clinic.' USING ERRCODE = 'RC404', HINT = 'link_expired'; END IF;
    RETURN v;
END $$;

CREATE OR REPLACE FUNCTION sys.recall_link_stop(p_link bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM sys.recall_link_get(p_link);
    UPDATE patient.patients p SET wants_recalls = false FROM core.notifications n JOIN sched.recalls r ON r.tenant_id = n.tenant_id AND r.id = n.recall_id
     WHERE n.link_hash = p_link AND p.tenant_id = r.tenant_id AND p.id = r.patient_id AND p.wants_recalls;
    RETURN sys.recall_link_get(p_link);
END $$;

COMMIT;
