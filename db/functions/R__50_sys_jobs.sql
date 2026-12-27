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

-- ---- Email about appointments ------------------------------------------------------------------

-- Reminders that are due, and each practitioner's morning message. Safe to run at any time.
CREATE OR REPLACE FUNCTION sys.notifications_plan() RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE n int; m int;
BEGIN
    WITH open AS (SELECT t.id, core.tenant_settings(t.id) -> 'booking' AS b FROM core.tenants t WHERE t.status NOT IN ('suspended', 'closed') AND core.tenant_has_feature(t.id, 'appointments'))
    INSERT INTO core.notifications (tenant_id, branch_id, kind, appointment_id, starts_at, hours_before)
    SELECT a.tenant_id, a.branch_id, 'reminder', a.id, a.starts_at, h.hours
      FROM open JOIN sched.appointments a ON a.tenant_id = open.id AND a.status IN ('booked', 'confirmed') AND a.starts_at > now() AND a.starts_at < now() + interval '8 days'
      JOIN patient.patients p ON p.tenant_id = a.tenant_id AND p.id = a.patient_id AND p.email IS NOT NULL AND p.status <> 'deceased'
      -- After a pause only the latest one, not all that were missed.
      CROSS JOIN LATERAL (SELECT min(x::int) AS hours FROM jsonb_array_elements_text(open.b -> 'reminderHours') x WHERE a.starts_at - make_interval(hours => x::int) <= now()) h
     WHERE (open.b ->> 'emails')::boolean AND h.hours IS NOT NULL AND a.created_at < a.starts_at - make_interval(hours => h.hours)
       -- Whoever was told this time a moment ago needs no reminder.
       AND NOT EXISTS (SELECT 1 FROM core.notifications x WHERE x.tenant_id = a.tenant_id AND x.appointment_id = a.id AND x.kind IN ('booked', 'moved') AND x.starts_at = a.starts_at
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
    RETURN n + m;
END $$;

-- The next email to write, with what is true now; NULL when there is none. What is no longer true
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
        SELECT jsonb_build_object('id', n.id, 'kind', n.kind, 'clinic', t.name, 'branch', b.name, 'phone', coalesce(b.phone, core.tenant_settings(t.id) #>> '{profile,phone}'), 'confirm', false),
               b.timezone, t.status NOT IN ('suspended', 'closed')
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
        ELSE
            SELECT * INTO a FROM sched.appointments WHERE tenant_id = n.tenant_id AND id = n.appointment_id;
            SELECT p.email INTO v_to FROM patient.patients p WHERE p.tenant_id = n.tenant_id AND p.id = a.patient_id AND p.status <> 'deceased';
            v_ok := v_ok AND a.starts_at = n.starts_at AND a.starts_at > now() AND (core.tenant_settings(n.tenant_id) #>> '{booking,emails}')::boolean
                AND CASE WHEN n.kind = 'cancelled' THEN a.status = 'cancelled' ELSE a.status IN ('booked', 'confirmed') END;
            -- A series is one email with all its times.
            v := v || jsonb_build_object('confirm', n.kind = 'reminder' AND a.status = 'booked', 'times',
                (SELECT jsonb_agg(core.local_time(x.starts_at, v_tz) ORDER BY x.starts_at) FROM sched.appointments x
                  WHERE x.tenant_id = a.tenant_id AND (x.id = a.id OR (x.series_id = a.series_id AND x.starts_at > a.starts_at
                    AND CASE n.kind WHEN 'booked' THEN x.status IN ('booked', 'confirmed') WHEN 'cancelled' THEN x.status = 'cancelled' AND x.updated_at = a.updated_at ELSE false END))));
        END IF;
        IF v_ok AND v_to IS NOT NULL THEN
            UPDATE core.notifications SET attempts = attempts + 1, next_try_at = now() + interval '5 minutes', link_hash = CASE WHEN (v ->> 'confirm')::boolean THEN p_link END WHERE id = n.id;
            RETURN v || jsonb_build_object('to', v_to);
        END IF;
        UPDATE core.notifications SET status = 'skipped', finished_at = now() WHERE id = n.id;
    END LOOP;
END $$;

-- Tried again after 1, 4, 9 and 16 minutes. Then reception calls (AP-8).
CREATE OR REPLACE FUNCTION sys.notification_done(p_id uuid, p_sent boolean) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    UPDATE core.notifications SET status = CASE WHEN p_sent THEN 'sent' WHEN attempts >= 5 THEN 'failed' ELSE 'queued' END,
           finished_at = CASE WHEN p_sent OR attempts >= 5 THEN now() END, next_try_at = now() + make_interval(mins => attempts * attempts)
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
    DELETE FROM core.outbox WHERE published_at < now() - interval '7 days';
    UPDATE core.mail_retries SET sealed = NULL WHERE sealed IS NOT NULL AND expires_at <= now(); -- given up
    DELETE FROM core.mail_retries WHERE sealed IS NULL AND created_at < now() - interval '30 days';
END $$;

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

COMMIT;
