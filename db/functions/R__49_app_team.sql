-- =============================================================================
-- Attendance and leave (docs 1.7: AT-1 to AT-10, LV-1 to LV-8). A person sees and does their own; "attendance.manage"
-- sees the people of the branches and corrects them. What a day was is worked out here, once, for the calendar,
-- the team and the salaries (core.team_days).
-- Owned by rivecore_exec, so bound by RLS. Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

CREATE OR REPLACE FUNCTION core.attendance_setting(p_key text) RETURNS text
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT core.tenant_settings(core.current_tenant()) -> 'attendance' ->> p_key $$;

CREATE OR REPLACE FUNCTION core.assert_team(p_write boolean, p_branch uuid DEFAULT NULL, p_permission text DEFAULT 'attendance.manage') RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_write THEN PERFORM core.assert_tenant_writable(); ELSE PERFORM core.assert_tenant_readable(); END IF;
    PERFORM core.assert_feature(CASE p_permission WHEN 'payroll.manage' THEN 'payroll' ELSE 'attendance' END);
    PERFORM core.assert_permission(p_permission);
    IF p_branch IS NOT NULL THEN PERFORM core.assert_branch(p_branch); END IF;
END $$;

-- Somebody of my branches. Nobody corrects or approves their own, except an owner.
CREATE OR REPLACE FUNCTION core.team_person(p_user uuid, p_change boolean) RETURNS hr.people
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p hr.people%ROWTYPE;
BEGIN
    SELECT * INTO p FROM hr.people WHERE tenant_id = core.current_tenant() AND user_id = p_user AND branch_id = ANY (core.my_branch_ids());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'person'); END IF;
    IF p_change AND p_user = core.current_user_id() AND NOT core.is_owner() THEN
        RAISE EXCEPTION 'Ask somebody else to do this: it is about yourself' USING ERRCODE = 'RC403', HINT = 'own_record';
    END IF;
    RETURN p;
END $$;

-- Me, if I take part.
CREATE OR REPLACE FUNCTION core.team_me(p_write boolean) RETURNS hr.people
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p hr.people%ROWTYPE;
BEGIN
    IF p_write THEN PERFORM core.assert_tenant_writable(); ELSE PERFORM core.assert_tenant_readable(); END IF;
    PERFORM core.assert_staff();
    PERFORM core.assert_feature('attendance');
    SELECT * INTO p FROM hr.people WHERE tenant_id = core.current_tenant() AND user_id = core.current_user_id() AND attendance;
    IF NOT FOUND THEN RAISE EXCEPTION 'Attendance is not switched on for you' USING ERRCODE = 'RC403', HINT = 'attendance_off'; END IF;
    RETURN p;
END $$;

-- A month whose salaries are approved does not change any more.
CREATE OR REPLACE FUNCTION core.assert_pay_open(p_branch uuid, p_from date, p_to date) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM hr.pay_runs WHERE tenant_id = core.current_tenant() AND branch_id = p_branch AND reopened_at IS NULL AND month BETWEEN date_trunc('month', p_from::timestamp)::date AND p_to) THEN
        RAISE EXCEPTION 'The salaries of this month are approved. Reopen the month first.' USING ERRCODE = 'RC422', HINT = 'month_closed';
    END IF;
END $$;

-- What each day was for these people: worked, leave, off, holiday or absent, as parts of a day.
DROP FUNCTION IF EXISTS core.team_days(uuid[], date, date);
CREATE OR REPLACE FUNCTION core.team_days(p_people uuid[], p_from date, p_to date)
RETURNS TABLE (user_id uuid, day date, status text, holiday text, leave_name text, leave_half boolean, first_in timestamptz, last_out timestamptz, minutes int, is_open boolean, missed boolean, late int, overtime int,
               due numeric, worked numeric, leave_paid numeric, leave_unpaid numeric, absent numeric, pending numeric, extra numeric, rejected text)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    WITH s AS (SELECT core.tenant_settings(core.current_tenant()) -> 'attendance' AS s),
    p AS (SELECT x.tenant_id, x.user_id, x.branch_id, x.started_on, x.ended_on, b.timezone AS tz, (now() AT TIME ZONE b.timezone)::date AS today, coalesce(x.work_from, (s ->> 'from')::time) AS work_from,
                 coalesce(x.weekly_off, ARRAY(SELECT o::smallint FROM jsonb_array_elements_text(s -> 'weeklyOff') o)) AS off, (s ->> 'halfBelow')::numeric * 60 AS half_below, (s ->> 'overtimeAfter')::numeric * 60 AS full_minutes, (s ->> 'lateMinutes')::int AS grace
            FROM s, hr.people x JOIN core.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id WHERE x.tenant_id = core.current_tenant() AND x.user_id = ANY (p_people)),
    w AS (SELECT h.user_id, h.day, min(h.in_at) AS first_in, max(h.out_at) AS last_out, bool_or(h.missed_out) AS missed, bool_or(h.out_at IS NULL AND NOT h.missed_out) AS is_open,
                 (sum(extract(epoch FROM CASE WHEN h.missed_out THEN interval '0' ELSE coalesce(h.out_at, least(now(), h.in_at + interval '16 hours')) - h.in_at END)) / 60)::int AS minutes
            FROM hr.shifts h WHERE h.tenant_id = core.current_tenant() AND h.user_id = ANY (p_people) AND h.day BETWEEN p_from AND p_to AND h.cancelled_at IS NULL GROUP BY 1, 2),
    d AS (SELECT p.*, g::date AS day, w.first_in, w.last_out, coalesce(w.minutes, 0) AS minutes, coalesce(w.is_open, false) AS is_open, coalesce(w.missed, false) AS missed, j.reason AS rejected, l.name AS leave_name, l.paid, coalesce(l.half_day, false) AS half, o.name AS holiday,
                 g::date >= p.started_on AND (p.ended_on IS NULL OR g::date <= p.ended_on) AS employed, extract(isodow FROM g)::smallint = ANY (p.off) AS is_off,
                 CASE WHEN w.first_in IS NULL OR j.reason IS NOT NULL THEN 0 WHEN w.missed OR w.is_open OR w.minutes >= p.half_below THEN 1 ELSE 0.5 END AS was_here,
                 CASE WHEN l.name IS NULL THEN 0 WHEN l.half_day THEN 0.5 ELSE 1 END AS away
            FROM p CROSS JOIN generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g
            LEFT JOIN w ON w.user_id = p.user_id AND w.day = g::date
            LEFT JOIN hr.rejected_days j ON j.tenant_id = p.tenant_id AND j.user_id = p.user_id AND j.day = g::date
            LEFT JOIN core.branch_holidays o ON o.tenant_id = p.tenant_id AND o.branch_id = p.branch_id AND o.day = g::date
            LEFT JOIN LATERAL (SELECT t.name, t.paid, v.half_day FROM hr.leaves v JOIN hr.leave_types t ON t.tenant_id = v.tenant_id AND t.id = v.type_id
                                WHERE v.tenant_id = p.tenant_id AND v.user_id = p.user_id AND v.status = 'approved' AND g::date BETWEEN v.first_day AND v.last_day LIMIT 1) l ON true),
    u AS (SELECT d.*, d.employed AND NOT d.is_off AND d.holiday IS NULL AS workday FROM d),
    f AS (SELECT u.*, CASE WHEN workday THEN 1 ELSE 0 END AS due_, CASE WHEN workday THEN least(was_here, 1 - away) ELSE 0 END AS worked_, CASE WHEN workday THEN away ELSE 0 END AS away_ FROM u)
    SELECT f.user_id, f.day,
           CASE WHEN rejected IS NOT NULL THEN 'rejected' WHEN NOT employed THEN CASE WHEN was_here > 0 THEN 'extra' ELSE 'none' END
                WHEN NOT workday THEN CASE WHEN was_here > 0 THEN 'extra' WHEN holiday IS NOT NULL THEN 'holiday' ELSE 'off' END
                WHEN away = 1 THEN 'leave' WHEN worked_ + away_ = 1 THEN 'present' WHEN worked_ > 0 THEN 'half'
                WHEN f.day > today THEN 'upcoming' WHEN f.day = today THEN 'waiting' WHEN away_ > 0 THEN 'half' ELSE 'absent' END,
           holiday, CASE WHEN workday THEN leave_name END, half, first_in, last_out, CASE WHEN rejected IS NULL THEN minutes ELSE 0 END, is_open, missed AND rejected IS NULL,
           CASE WHEN rejected IS NULL AND workday AND away = 0 AND first_in IS NOT NULL AND (first_in AT TIME ZONE tz)::time > work_from AND extract(epoch FROM (first_in AT TIME ZONE tz)::time - work_from) / 60 > grace
                THEN (extract(epoch FROM (first_in AT TIME ZONE tz)::time - work_from) / 60)::int ELSE 0 END,
           CASE WHEN rejected IS NULL AND workday THEN greatest(minutes - full_minutes, 0)::int ELSE 0 END,
           due_, worked_, CASE WHEN paid THEN away_ ELSE 0 END, CASE WHEN NOT paid THEN away_ ELSE 0 END,
           CASE WHEN f.day < today OR rejected IS NOT NULL THEN due_ - worked_ - away_ ELSE 0 END, CASE WHEN f.day >= today AND rejected IS NULL THEN due_ - worked_ - away_ ELSE 0 END, CASE WHEN NOT workday THEN was_here ELSE 0 END, rejected
      FROM f
$$;

-- For the calendar and the table of a month.
CREATE OR REPLACE FUNCTION core.team_month(p_user uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    WITH z AS (SELECT core.branch_tz(branch_id) AS tz FROM hr.people WHERE tenant_id = core.current_tenant() AND user_id = p_user), d AS MATERIALIZED (SELECT * FROM core.team_days(ARRAY[p_user], p_from, p_to))
    SELECT jsonb_build_object(
        'days', (SELECT coalesce(jsonb_agg(jsonb_build_object('day', day, 'status', status, 'holiday', holiday, 'leave', leave_name, 'halfLeave', leave_half AND leave_name IS NOT NULL, 'in', to_char(first_in AT TIME ZONE z.tz, 'HH24:MI'), 'out', to_char(last_out AT TIME ZONE z.tz, 'HH24:MI'),
                              'minutes', minutes, 'open', is_open, 'missed', missed, 'late', late, 'rejected', rejected) ORDER BY day), '[]') FROM d, z),
        'totals', (SELECT jsonb_build_object('due', coalesce(sum(due), 0), 'worked', coalesce(sum(worked), 0), 'leavePaid', coalesce(sum(leave_paid), 0), 'leaveUnpaid', coalesce(sum(leave_unpaid), 0), 'absent', coalesce(sum(absent), 0), 'extra', coalesce(sum(extra), 0),
                          'late', count(*) FILTER (WHERE late > 0), 'missed', count(*) FILTER (WHERE missed), 'minutes', coalesce(sum(minutes), 0), 'overtime', coalesce(sum(overtime), 0)) FROM d))
$$;

-- Working days between two days, without days off and holidays.
CREATE OR REPLACE FUNCTION core.leave_days(p_user uuid, p_first date, p_last date, p_half boolean) RETURNS numeric
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT coalesce(sum(due), 0) * CASE WHEN p_half THEN 0.5 ELSE 1 END FROM core.team_days(ARRAY[p_user], p_first, p_last) $$;

CREATE OR REPLACE FUNCTION core.leave_balances(p_user uuid, p_year int) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('typeId', t.id, 'name', t.name, 'paid', t.paid, 'allowed', coalesce(a.days, t.days_per_year), 'own', a.days IS NOT NULL, 'used', x.used, 'asked', x.asked,
                                                 'left', coalesce(a.days, t.days_per_year) - x.used - x.asked) ORDER BY NOT t.paid, lower(t.name)), '[]')
      FROM hr.leave_types t LEFT JOIN hr.leave_allowances a ON a.tenant_id = t.tenant_id AND a.user_id = p_user AND a.type_id = t.id AND a.year = p_year
      CROSS JOIN LATERAL (SELECT coalesce(sum(core.leave_days(p_user, l.first_day, l.last_day, l.half_day)) FILTER (WHERE l.status = 'approved'), 0) AS used, coalesce(sum(core.leave_days(p_user, l.first_day, l.last_day, l.half_day)) FILTER (WHERE l.status = 'asked'), 0) AS asked
                            FROM hr.leaves l WHERE l.tenant_id = t.tenant_id AND l.user_id = p_user AND l.type_id = t.id AND l.status IN ('approved', 'asked') AND extract(year FROM l.first_day) = p_year) x
     WHERE t.tenant_id = core.current_tenant() AND (t.archived_at IS NULL OR x.used > 0)
$$;

CREATE OR REPLACE FUNCTION core.leave_line(l hr.leaves) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', l.id, 'userId', l.user_id, 'name', u.full_name, 'typeId', l.type_id, 'type', t.name, 'paid', t.paid, 'firstDay', l.first_day, 'lastDay', l.last_day, 'halfDay', l.half_day, 'days', core.leave_days(l.user_id, l.first_day, l.last_day, l.half_day),
        'note', l.note, 'status', l.status, 'answer', l.answer, 'by', (SELECT full_name FROM core.users WHERE tenant_id = l.tenant_id AND id = l.decided_by), 'version', l.version)
      FROM hr.leave_types t, core.users u WHERE t.tenant_id = l.tenant_id AND t.id = l.type_id AND u.tenant_id = l.tenant_id AND u.id = l.user_id
$$;

CREATE OR REPLACE FUNCTION core.leave_check(p hr.people, p_data jsonb) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_first date := (p_data ->> 'firstDay')::date; v_last date := (p_data ->> 'lastDay')::date; v_half boolean := coalesce((p_data ->> 'halfDay')::boolean, false); v_days numeric; b jsonb;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM hr.leave_types WHERE tenant_id = p.tenant_id AND id = (p_data ->> 'typeId')::uuid AND archived_at IS NULL) THEN PERFORM core.raise_stale(false, 'kind of leave'); END IF;
    IF extract(year FROM v_first) <> extract(year FROM v_last) THEN RAISE EXCEPTION 'Enter one request for each year' USING ERRCODE = 'RC422', HINT = 'two_years'; END IF;
    IF EXISTS (SELECT 1 FROM hr.leaves WHERE tenant_id = p.tenant_id AND user_id = p.user_id AND status IN ('asked', 'approved') AND first_day <= v_last AND last_day >= v_first) THEN
        RAISE EXCEPTION 'There is leave on some of these days already' USING ERRCODE = 'RC409', HINT = 'overlap';
    END IF;
    v_days := core.leave_days(p.user_id, v_first, v_last, v_half);
    IF v_days = 0 THEN RAISE EXCEPTION 'There is no working day between these days' USING ERRCODE = 'RC422', HINT = 'no_working_day'; END IF;
    SELECT x INTO b FROM jsonb_array_elements(core.leave_balances(p.user_id, extract(year FROM v_first)::int)) x WHERE x ->> 'typeId' = p_data ->> 'typeId';
    IF (b ->> 'left')::numeric < v_days THEN RAISE EXCEPTION 'That is % days, but only % are left', v_days, greatest((b ->> 'left')::numeric, 0) USING ERRCODE = 'RC422', HINT = 'not_enough_days'; END IF;
    PERFORM core.assert_pay_open(p.branch_id, v_first, v_last);
END $$;

-- A practitioner who is away cannot be booked. Half a day stays bookable: the desk arranges it.
CREATE OR REPLACE FUNCTION core.leave_block(l hr.leaves) RETURNS uuid
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_prac uuid; v_id uuid;
BEGIN
    SELECT id INTO v_prac FROM clinic.practitioners WHERE tenant_id = l.tenant_id AND user_id = l.user_id AND archived_at IS NULL;
    IF v_prac IS NULL OR l.half_day THEN RETURN NULL; END IF;
    INSERT INTO clinic.schedule_exceptions (tenant_id, practitioner_id, kind, first_day, last_day, created_by) VALUES (l.tenant_id, v_prac, 'leave', l.first_day, l.last_day, core.current_user_id()) RETURNING id INTO v_id;
    PERFORM core.emit('schedule.changed', jsonb_build_object('practitionerId', v_prac), NULL);
    RETURN v_id;
END $$;

-- Metres between two places on the earth.
CREATE OR REPLACE FUNCTION core.metres(a_lat numeric, a_lng numeric, b_lat numeric, b_lng numeric) RETURNS int
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT (12742000 * asin(least(1, sqrt(sin(radians((b_lat - a_lat)::float8) / 2) ^ 2 + cos(radians(a_lat::float8)) * cos(radians(b_lat::float8)) * sin(radians((b_lng - a_lng)::float8) / 2) ^ 2))))::int $$;

CREATE OR REPLACE FUNCTION core.shift_line(h hr.shifts) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', h.id, 'day', h.day, 'branch', b.name, 'branchId', h.branch_id, 'missed', h.missed_out, 'version', h.version, 'tracesGone', h.traces_gone, 'changedBy', (SELECT full_name FROM core.users WHERE tenant_id = h.tenant_id AND id = h.changed_by), 'changeNote', h.change_note,
        'in', jsonb_build_object('at', core.local_time(h.in_at, b.timezone), 'photo', h.in_photo IS NOT NULL, 'lat', h.in_lat, 'lng', h.in_lng, 'accuracy', h.in_accuracy, 'metres', h.in_away_m, 'away', coalesce(h.in_away_m > p.radius_m, false), 'note', h.in_note),
        'out', CASE WHEN h.out_at IS NOT NULL THEN jsonb_build_object('at', core.local_time(h.out_at, b.timezone), 'photo', h.out_photo IS NOT NULL, 'lat', h.out_lat, 'lng', h.out_lng, 'accuracy', h.out_accuracy, 'metres', h.out_away_m, 'away', coalesce(h.out_away_m > p.radius_m, false), 'note', h.out_note) END)
      FROM core.branches b LEFT JOIN hr.places p ON p.tenant_id = b.tenant_id AND p.branch_id = b.id WHERE b.tenant_id = h.tenant_id AND b.id = h.branch_id
$$;

-- For the button and the question after signing in.
CREATE OR REPLACE FUNCTION core.attendance_now(p hr.people) RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE h hr.shifts%ROWTYPE; t record; v_today date := core.branch_today(p.branch_id); v_may text;
BEGIN
    SELECT * INTO h FROM hr.shifts WHERE tenant_id = p.tenant_id AND user_id = p.user_id AND out_at IS NULL AND NOT missed_out AND cancelled_at IS NULL AND in_at > now() - interval '16 hours';
    SELECT * INTO t FROM core.team_days(ARRAY[p.user_id], v_today, v_today);
    v_may := CASE WHEN h.id IS NOT NULL THEN 'out' WHEN t.first_in IS NULL OR p.again THEN 'in' END;
    RETURN jsonb_build_object('on', true, 'may', v_may, 'since', CASE WHEN h.id IS NOT NULL THEN core.local_time(h.in_at, core.branch_tz(h.branch_id)) END, 'minutes', coalesce(t.minutes, 0),
        'ask', v_may = 'in' AND t.first_in IS NULL AND t.status = 'waiting' AND core.attendance_setting('ask')::boolean, 'agreed', p.agreed_at IS NOT NULL,
        'selfie', core.attendance_setting('selfie')::boolean, 'location', core.attendance_setting('location')::boolean, 'keepDays', core.attendance_setting('keepDays')::int, 'branchId', coalesce(h.branch_id, p.branch_id));
END $$;

SET LOCAL ROLE rivecore_exec;

-- ---- My own ----------------------------------------------------------------------------------------------------------

-- Never refuses: whoever does not take part gets "on": false.
CREATE OR REPLACE FUNCTION app.attendance_now_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p hr.people%ROWTYPE;
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_staff();
    SELECT * INTO p FROM hr.people WHERE tenant_id = core.current_tenant() AND user_id = core.current_user_id() AND attendance;
    IF NOT FOUND OR NOT core.has_feature('attendance') THEN RETURN jsonb_build_object('on', false); END IF;
    RETURN core.attendance_now(p);
END $$;

-- p_way: in, out. Without a picture or a place where the clinic asks for them, a word why. That never stops anybody from working.
CREATE OR REPLACE FUNCTION app.attendance_check(p_way text, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p hr.people%ROWTYPE; h hr.shifts%ROWTYPE; v_branch uuid; v_day date; v_file uuid := (p_data ->> 'fileId')::uuid; v_note text := nullif(btrim(p_data ->> 'note'), '');
        v_lat numeric(8,5) := (p_data ->> 'lat')::numeric; v_lng numeric(8,5) := (p_data ->> 'lng')::numeric; v_acc int := least((p_data ->> 'accuracy')::numeric, 100000)::int; v_away int;
BEGIN
    p := core.team_me(true);
    PERFORM 1 FROM hr.people WHERE tenant_id = p.tenant_id AND user_id = p.user_id FOR UPDATE; -- two taps, one check-in
    SELECT * INTO h FROM hr.shifts WHERE tenant_id = p.tenant_id AND user_id = p.user_id AND out_at IS NULL AND NOT missed_out AND cancelled_at IS NULL;
    IF h.in_at <= now() - interval '16 hours' THEN -- forgotten yesterday
        UPDATE hr.shifts SET missed_out = true WHERE tenant_id = p.tenant_id AND id = h.id;
        h := NULL;
    END IF;
    IF (p_way = 'in') = (h.id IS NOT NULL) THEN
        RAISE EXCEPTION '%', CASE p_way WHEN 'in' THEN 'You are checked in already' ELSE 'You are not checked in' END USING ERRCODE = 'RC409', HINT = 'status_changed';
    END IF;
    IF v_note IS NULL AND ((v_file IS NULL AND core.attendance_setting('selfie')::boolean) OR (v_lat IS NULL AND core.attendance_setting('location')::boolean)) THEN
        RAISE EXCEPTION 'Write why there is no picture or place' USING ERRCODE = 'RC422', HINT = 'reason_needed';
    END IF;
    IF (v_file IS NOT NULL OR v_lat IS NOT NULL) AND p.agreed_at IS NULL THEN
        IF NOT coalesce((p_data ->> 'agreed')::boolean, false) THEN RAISE EXCEPTION 'Read first what is stored' USING ERRCODE = 'RC422', HINT = 'not_agreed'; END IF;
        UPDATE hr.people SET agreed_at = now() WHERE tenant_id = p.tenant_id AND user_id = p.user_id;
    END IF;
    IF v_file IS NOT NULL THEN PERFORM core.file_use(v_file, 'selfie'); END IF;
    v_branch := CASE p_way WHEN 'in' THEN coalesce((p_data ->> 'branchId')::uuid, p.branch_id) ELSE h.branch_id END;
    IF p_way = 'in' AND v_branch <> p.branch_id THEN PERFORM core.assert_branch(v_branch); END IF;
    SELECT greatest(core.metres(v_lat, v_lng, x.lat, x.lng) - least(coalesce(v_acc, 0), 500), 0) INTO v_away FROM hr.places x WHERE x.tenant_id = p.tenant_id AND x.branch_id = v_branch AND v_lat IS NOT NULL;
    v_day := core.branch_today(v_branch);
    IF p_way = 'in' THEN
        IF NOT p.again AND EXISTS (SELECT 1 FROM hr.shifts WHERE tenant_id = p.tenant_id AND user_id = p.user_id AND day = v_day AND cancelled_at IS NULL) THEN
            RAISE EXCEPTION 'You checked out for today already. A manager can correct it.' USING ERRCODE = 'RC422', HINT = 'once_a_day';
        END IF;
        INSERT INTO hr.shifts (tenant_id, user_id, branch_id, day, in_at, in_lat, in_lng, in_accuracy, in_away_m, in_photo, in_note) VALUES (p.tenant_id, p.user_id, v_branch, v_day, now(), v_lat, v_lng, v_acc, v_away, v_file, v_note) RETURNING * INTO h;
    ELSE
        UPDATE hr.shifts SET out_at = greatest(now(), in_at + interval '1 second'), out_lat = v_lat, out_lng = v_lng, out_accuracy = v_acc, out_away_m = v_away, out_photo = v_file, out_note = v_note WHERE tenant_id = p.tenant_id AND id = h.id;
    END IF;
    PERFORM core.audit(CASE p_way WHEN 'in' THEN 'attendance.in' ELSE 'attendance.out' END, 'shift', h.id, jsonb_build_object('photo', v_file IS NOT NULL, 'place', v_lat IS NOT NULL), v_branch);
    PERFORM core.emit('attendance.changed', '{}', p.branch_id);
    p.agreed_at := coalesce(p.agreed_at, now());
    RETURN core.attendance_now(p);
END $$;

-- A month of mine, my leave and the holidays of the year.
CREATE OR REPLACE FUNCTION app.my_attendance_get(p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p hr.people%ROWTYPE; v_from date := date_trunc('month', p_month::timestamp)::date; v_year int := extract(year FROM p_month);
BEGIN
    p := core.team_me(false);
    RETURN core.team_month(p.user_id, v_from, (v_from + interval '1 month')::date - 1) || jsonb_build_object('now', core.attendance_now(p), 'today', core.branch_today(p.branch_id), 'year', v_year, 'balances', core.leave_balances(p.user_id, v_year),
        'shifts', (SELECT coalesce(jsonb_agg(core.shift_line(h) ORDER BY h.in_at DESC), '[]') FROM hr.shifts h WHERE h.tenant_id = p.tenant_id AND h.user_id = p.user_id AND h.cancelled_at IS NULL AND h.day >= v_from AND h.day < v_from + interval '1 month'),
        'leaves', (SELECT coalesce(jsonb_agg(core.leave_line(l) ORDER BY l.first_day DESC, l.id DESC), '[]') FROM hr.leaves l WHERE l.tenant_id = p.tenant_id AND l.user_id = p.user_id AND extract(year FROM l.first_day) = v_year),
        'holidays', (SELECT coalesce(jsonb_agg(jsonb_build_object('day', o.day, 'name', o.name) ORDER BY o.day), '[]') FROM core.branch_holidays o WHERE o.tenant_id = p.tenant_id AND o.branch_id = p.branch_id AND extract(year FROM o.day) = v_year),
        'work', jsonb_build_object('from', to_char(coalesce(p.work_from, core.attendance_setting('from')::time), 'HH24:MI'), 'to', to_char(coalesce(p.work_to, core.attendance_setting('to')::time), 'HH24:MI'),
                                   'off', coalesce(to_jsonb(p.weekly_off), core.attendance_setting('weeklyOff')::jsonb)));
END $$;

CREATE OR REPLACE FUNCTION app.leave_ask(p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p hr.people%ROWTYPE; v_id uuid;
BEGIN
    p := core.team_me(true);
    PERFORM 1 FROM hr.people WHERE tenant_id = p.tenant_id AND user_id = p.user_id FOR UPDATE; -- one request at a time
    IF (p_data ->> 'firstDay')::date < core.branch_today(p.branch_id) - 31 THEN RAISE EXCEPTION 'That is more than a month ago. Ask your manager to enter it.' USING ERRCODE = 'RC422', HINT = 'too_old'; END IF;
    PERFORM core.leave_check(p, p_data);
    INSERT INTO hr.leaves (tenant_id, user_id, type_id, first_day, last_day, half_day, note, created_by)
    VALUES (p.tenant_id, p.user_id, (p_data ->> 'typeId')::uuid, (p_data ->> 'firstDay')::date, (p_data ->> 'lastDay')::date, coalesce((p_data ->> 'halfDay')::boolean, false), nullif(btrim(p_data ->> 'note'), ''), p.user_id) RETURNING id INTO v_id;
    PERFORM core.audit('leave.asked', 'leave', v_id, p_data - 'note', p.branch_id);
    PERFORM core.emit('attendance.changed', '{}', p.branch_id);
    RETURN v_id;
END $$;

-- While nobody has answered, or before it starts.
CREATE OR REPLACE FUNCTION app.leave_withdraw(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p hr.people%ROWTYPE; l hr.leaves%ROWTYPE;
BEGIN
    p := core.team_me(true);
    SELECT * INTO l FROM hr.leaves WHERE tenant_id = p.tenant_id AND id = p_id AND user_id = p.user_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'request'); END IF;
    IF NOT (l.status = 'asked' OR (l.status = 'approved' AND l.first_day > core.branch_today(p.branch_id))) THEN
        RAISE EXCEPTION 'This leave has started or was answered. Ask your manager.' USING ERRCODE = 'RC422', HINT = 'status_changed';
    END IF;
    IF l.status = 'approved' THEN PERFORM core.assert_pay_open(p.branch_id, l.first_day, l.last_day); END IF;
    UPDATE clinic.schedule_exceptions SET cancelled_at = now() WHERE tenant_id = p.tenant_id AND id = l.exception_id AND cancelled_at IS NULL;
    UPDATE hr.leaves SET status = 'cancelled' WHERE tenant_id = p.tenant_id AND id = p_id;
    PERFORM core.audit('leave.withdrawn', 'leave', p_id, '{}', p.branch_id);
    PERFORM core.emit('attendance.changed', '{}', p.branch_id);
END $$;

-- p_way: in, out. The person's own picture, or one of somebody I manage.
CREATE OR REPLACE FUNCTION app.attendance_photo_get(p_shift uuid, p_way text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE h hr.shifts%ROWTYPE;
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_staff();
    PERFORM core.assert_feature('attendance');
    SELECT * INTO h FROM hr.shifts WHERE tenant_id = core.current_tenant() AND id = p_shift;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'picture'); END IF;
    IF h.user_id <> core.current_user_id() THEN PERFORM core.assert_team(false), core.team_person(h.user_id, false); END IF;
    RETURN (SELECT jsonb_build_object('id', m.id, 'mime', m.mime) FROM core.media_files m WHERE m.tenant_id = h.tenant_id AND m.id = CASE p_way WHEN 'out' THEN h.out_photo ELSE h.in_photo END);
END $$;

-- ---- The team ----------------------------------------------------------------------------------------------------------

-- Who is here on one day, with pictures and places.
CREATE OR REPLACE FUNCTION app.attendance_day_get(p_branch uuid, p_day date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_tz text; v_people uuid[];
BEGIN
    PERFORM core.assert_team(false, p_branch);
    v_tz := core.branch_tz(p_branch);
    v_people := ARRAY(SELECT x.user_id FROM hr.people x JOIN core.users u ON u.tenant_id = v_t AND u.id = x.user_id AND u.status <> 'disabled' AND u.archived_at IS NULL WHERE x.tenant_id = v_t AND x.branch_id = p_branch AND x.attendance AND x.started_on <= p_day AND (x.ended_on IS NULL OR x.ended_on >= p_day));
    RETURN jsonb_build_object('today', core.branch_today(p_branch), 'asked', (SELECT count(*) FROM hr.leaves l JOIN hr.people x ON x.tenant_id = v_t AND x.user_id = l.user_id AND x.branch_id = p_branch WHERE l.tenant_id = v_t AND l.status = 'asked'),
        'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.full_name, 'status', d.status, 'leave', d.leave_name, 'holiday', d.holiday, 'in', to_char(d.first_in AT TIME ZONE v_tz, 'HH24:MI'), 'out', to_char(d.last_out AT TIME ZONE v_tz, 'HH24:MI'), 'minutes', d.minutes, 'open', d.is_open, 'missed', d.missed, 'late', d.late, 'rejected', d.rejected,
                              'shifts', (SELECT coalesce(jsonb_agg(core.shift_line(h) ORDER BY h.in_at), '[]') FROM hr.shifts h WHERE h.tenant_id = v_t AND h.user_id = u.id AND h.day = p_day AND h.cancelled_at IS NULL)) ORDER BY lower(u.full_name)), '[]')
                     FROM core.team_days(v_people, p_day, p_day) d JOIN core.users u ON u.tenant_id = v_t AND u.id = d.user_id));
END $$;

CREATE OR REPLACE FUNCTION app.attendance_month_get(p_branch uuid, p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_from date := date_trunc('month', p_month::timestamp)::date; v_to date;
BEGIN
    PERFORM core.assert_team(false, p_branch);
    v_to := (v_from + interval '1 month')::date - 1;
    RETURN jsonb_build_object('today', core.branch_today(p_branch), 'closed', EXISTS (SELECT 1 FROM hr.pay_runs WHERE tenant_id = v_t AND branch_id = p_branch AND month = v_from AND reopened_at IS NULL),
        'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.full_name) || core.team_month(u.id, v_from, v_to) ORDER BY lower(u.full_name)), '[]')
                     FROM hr.people x JOIN core.users u ON u.tenant_id = v_t AND u.id = x.user_id AND u.archived_at IS NULL WHERE x.tenant_id = v_t AND x.branch_id = p_branch AND x.attendance AND x.started_on <= v_to AND (x.ended_on IS NULL OR x.ended_on >= v_from)));
END $$;

-- Any days up to a year, for the reports: the sums of each person, and the days of one of them. Days to come do not count yet.
CREATE OR REPLACE FUNCTION app.report_attendance(p_branch uuid, p_from date, p_to date, p_person uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_b uuid[]; v_tz text;
BEGIN
    PERFORM core.assert_team(false, p_branch);
    IF (p_from <= p_to AND p_to - p_from <= 366) IS NOT TRUE THEN RAISE EXCEPTION 'Choose at most one year' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
    v_b := core.report_branches(p_branch);
    IF p_person IS NOT NULL THEN v_tz := core.branch_tz((core.team_person(p_person, false)).branch_id); END IF;
    RETURN (
        WITH p AS MATERIALIZED (SELECT x.user_id, x.branch_id, u.full_name, b.name AS branch, core.branch_today(x.branch_id) AS today
                                  FROM hr.people x JOIN core.users u ON u.tenant_id = v_t AND u.id = x.user_id AND u.archived_at IS NULL JOIN core.branches b ON b.tenant_id = v_t AND b.id = x.branch_id
                                 WHERE x.tenant_id = v_t AND x.branch_id = ANY (v_b) AND x.attendance AND x.started_on <= p_to AND (x.ended_on IS NULL OR x.ended_on >= p_from)),
        d AS MATERIALIZED (SELECT t.*, p.full_name, p.branch FROM core.team_days(ARRAY(SELECT user_id FROM p), p_from, p_to) t JOIN p USING (user_id) WHERE t.day <= p.today)
        SELECT jsonb_build_object(
            'rows', (SELECT coalesce(jsonb_agg(s.line ORDER BY lower(s.full_name), s.user_id), '[]') FROM (
                        SELECT p.user_id, p.full_name, jsonb_build_object('id', p.user_id, 'name', p.full_name, 'branch', p.branch, 'due', coalesce(sum(d.due), 0), 'worked', coalesce(sum(d.worked), 0), 'leavePaid', coalesce(sum(d.leave_paid), 0),
                               'leaveUnpaid', coalesce(sum(d.leave_unpaid), 0), 'absent', coalesce(sum(d.absent), 0), 'extra', coalesce(sum(d.extra), 0), 'late', count(*) FILTER (WHERE d.late > 0), 'missed', count(*) FILTER (WHERE d.missed),
                               'minutes', coalesce(sum(d.minutes), 0), 'overtime', coalesce(sum(d.overtime), 0)) AS line
                          FROM p LEFT JOIN d USING (user_id) GROUP BY p.user_id, p.full_name, p.branch) s),
            'days', CASE WHEN p_person IS NOT NULL THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'status', d.status, 'holiday', d.holiday, 'leave', d.leave_name, 'halfLeave', d.leave_half AND d.leave_name IS NOT NULL,
                               'in', to_char(d.first_in AT TIME ZONE v_tz, 'HH24:MI'), 'out', to_char(d.last_out AT TIME ZONE v_tz, 'HH24:MI'), 'minutes', d.minutes, 'open', d.is_open, 'missed', d.missed, 'late', d.late, 'rejected', d.rejected) ORDER BY d.day), '[]')
                          FROM d WHERE d.user_id = p_person AND d.status <> 'none') END));
END $$;

-- One person's month with every check-in, for the corrections.
CREATE OR REPLACE FUNCTION app.attendance_person_get(p_user uuid, p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p hr.people%ROWTYPE; v_from date := date_trunc('month', p_month::timestamp)::date;
BEGIN
    PERFORM core.assert_team(false);
    p := core.team_person(p_user, false);
    RETURN core.team_month(p_user, v_from, (v_from + interval '1 month')::date - 1) || jsonb_build_object('id', p_user, 'name', (SELECT full_name FROM core.users WHERE tenant_id = p.tenant_id AND id = p_user), 'branchId', p.branch_id, 'today', core.branch_today(p.branch_id),
        'balances', core.leave_balances(p_user, extract(year FROM p_month)::int), 'shifts', (SELECT coalesce(jsonb_agg(core.shift_line(h) ORDER BY h.in_at DESC), '[]') FROM hr.shifts h WHERE h.tenant_id = p.tenant_id AND h.user_id = p_user AND h.cancelled_at IS NULL AND h.day >= v_from AND h.day < v_from + interval '1 month'));
END $$;

-- p_id NULL: a forgotten check-in. p_data: userId, day, in, out (local times; an earlier "out" is on the next day), reason.
CREATE OR REPLACE FUNCTION app.shift_save(p_id uuid, p_version int, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p hr.people%ROWTYPE; h hr.shifts%ROWTYPE; v_day date := (p_data ->> 'day')::date; v_tz text; v_in timestamptz; v_out timestamptz; v_id uuid := p_id;
BEGIN
    PERFORM core.assert_team(true);
    IF p_id IS NOT NULL THEN
        SELECT * INTO h FROM hr.shifts WHERE tenant_id = core.current_tenant() AND id = p_id AND cancelled_at IS NULL FOR UPDATE;
        IF NOT FOUND THEN PERFORM core.raise_stale(false, 'entry'); END IF;
        IF h.version <> p_version THEN PERFORM core.raise_stale(true, 'entry'); END IF;
        v_day := h.day;
    END IF;
    p := core.team_person(coalesce(h.user_id, (p_data ->> 'userId')::uuid), true);
    PERFORM 1 FROM hr.people WHERE tenant_id = p.tenant_id AND user_id = p.user_id FOR UPDATE;
    PERFORM core.assert_pay_open(p.branch_id, v_day, v_day);
    v_tz := core.branch_tz(coalesce(h.branch_id, p.branch_id));
    -- Seconds that nobody changed stay.
    v_in := CASE WHEN h.id IS NOT NULL AND to_char(h.in_at AT TIME ZONE v_tz, 'HH24:MI') = p_data ->> 'in' THEN h.in_at ELSE (v_day + (p_data ->> 'in')::time) AT TIME ZONE v_tz END;
    v_out := (v_day + (p_data ->> 'out')::time + CASE WHEN (p_data ->> 'out')::time <= (p_data ->> 'in')::time THEN interval '1 day' ELSE interval '0' END) AT TIME ZONE v_tz;
    IF v_in > now() OR v_out > now() + interval '1 minute' THEN RAISE EXCEPTION 'The time is in the future' USING ERRCODE = 'RC422', HINT = 'day_in_future'; END IF;
    IF EXISTS (SELECT 1 FROM hr.shifts x WHERE x.tenant_id = p.tenant_id AND x.user_id = p.user_id AND x.id IS DISTINCT FROM p_id AND x.cancelled_at IS NULL AND x.in_at < v_out AND coalesce(x.out_at, CASE WHEN x.missed_out THEN x.in_at + interval '1 minute' ELSE now() END) > v_in) THEN
        RAISE EXCEPTION 'Another entry covers some of this time' USING ERRCODE = 'RC409', HINT = 'overlap';
    END IF;
    IF p_id IS NULL THEN
        INSERT INTO hr.shifts (tenant_id, user_id, branch_id, day, in_at, out_at, changed_by, change_note) VALUES (p.tenant_id, p.user_id, p.branch_id, v_day, v_in, v_out, core.current_user_id(), btrim(p_data ->> 'reason')) RETURNING id INTO v_id;
    ELSE
        UPDATE hr.shifts SET in_at = v_in, out_at = v_out, missed_out = false, changed_by = core.current_user_id(), change_note = btrim(p_data ->> 'reason') WHERE tenant_id = p.tenant_id AND id = p_id;
    END IF;
    PERFORM core.audit('attendance.corrected', 'shift', v_id, jsonb_build_object('person', p.user_id, 'day', v_day, 'from', jsonb_build_object('in', h.in_at, 'out', h.out_at), 'to', jsonb_build_object('in', v_in, 'out', v_out), 'reason', p_data ->> 'reason'), p.branch_id);
    PERFORM core.emit('attendance.changed', '{}', p.branch_id);
    RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION app.shift_cancel(p_id uuid, p_version int, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p hr.people%ROWTYPE; h hr.shifts%ROWTYPE;
BEGIN
    PERFORM core.assert_team(true);
    SELECT * INTO h FROM hr.shifts WHERE tenant_id = core.current_tenant() AND id = p_id AND cancelled_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'entry'); END IF;
    p := core.team_person(h.user_id, true);
    IF h.version <> p_version THEN PERFORM core.raise_stale(true, 'entry'); END IF;
    PERFORM core.assert_pay_open(p.branch_id, h.day, h.day);
    UPDATE hr.shifts SET cancelled_at = now(), changed_by = core.current_user_id(), change_note = btrim(p_reason) WHERE tenant_id = h.tenant_id AND id = p_id;
    PERFORM core.audit('attendance.removed', 'shift', p_id, jsonb_build_object('person', h.user_id, 'day', h.day, 'in', h.in_at, 'out', h.out_at, 'reason', p_reason), p.branch_id);
    PERFORM core.emit('attendance.changed', '{}', p.branch_id);
END $$;

-- A day that does not count (AT-12): the times, pictures and places stay as they are. p_reason NULL: it counts again.
CREATE OR REPLACE FUNCTION app.attendance_day_reject(p_user uuid, p_day date, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p hr.people%ROWTYPE;
BEGIN
    PERFORM core.assert_team(true);
    p := core.team_person(p_user, true);
    PERFORM 1 FROM hr.people WHERE tenant_id = p.tenant_id AND user_id = p_user FOR UPDATE;
    PERFORM core.assert_pay_open(p.branch_id, p_day, p_day);
    IF p_reason IS NULL THEN
        DELETE FROM hr.rejected_days WHERE tenant_id = p.tenant_id AND user_id = p_user AND day = p_day;
        IF NOT FOUND THEN PERFORM core.raise_stale(false, 'day'); END IF;
    ELSE
        IF NOT EXISTS (SELECT 1 FROM hr.shifts WHERE tenant_id = p.tenant_id AND user_id = p_user AND day = p_day AND cancelled_at IS NULL) THEN PERFORM core.raise_stale(false, 'check-in'); END IF;
        INSERT INTO hr.rejected_days (tenant_id, user_id, day, reason, rejected_by) VALUES (p.tenant_id, p_user, p_day, btrim(p_reason), core.current_user_id())
        ON CONFLICT (tenant_id, user_id, day) DO UPDATE SET reason = EXCLUDED.reason, rejected_by = EXCLUDED.rejected_by, created_at = now();
    END IF;
    PERFORM core.audit(CASE WHEN p_reason IS NULL THEN 'attendance.accepted' ELSE 'attendance.rejected' END, 'person', p_user, jsonb_strip_nulls(jsonb_build_object('day', p_day, 'reason', btrim(p_reason))), p.branch_id);
    PERFORM core.emit('attendance.changed', '{}', p.branch_id);
END $$;

-- Everybody I manage, with how they work; those without "work" do not take part yet.
CREATE OR REPLACE FUNCTION app.team_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_team(false);
    RETURN jsonb_build_object(
        'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.full_name, 'status', u.status, 'branchIds', (SELECT coalesce(jsonb_agg(b.branch_id), '[]') FROM core.user_branches b WHERE b.tenant_id = v_t AND b.user_id = u.id),
                              'work', CASE WHEN x.user_id IS NOT NULL THEN jsonb_build_object('attendance', x.attendance, 'again', x.again, 'branchId', x.branch_id, 'startedOn', x.started_on, 'endedOn', x.ended_on, 'weeklyOff', to_jsonb(x.weekly_off), 'from', to_char(x.work_from, 'HH24:MI'), 'to', to_char(x.work_to, 'HH24:MI'), 'version', x.version) END) ORDER BY u.status = 'disabled', lower(u.full_name)), '[]')
                     FROM core.users u LEFT JOIN hr.people x ON x.tenant_id = v_t AND x.user_id = u.id WHERE u.tenant_id = v_t AND core.can_manage_user(u.id) AND (u.status <> 'disabled' OR x.user_id IS NOT NULL)),
        'types', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'paid', paid, 'daysPerYear', days_per_year, 'version', version) ORDER BY NOT paid, lower(name)), '[]') FROM hr.leave_types WHERE tenant_id = v_t AND archived_at IS NULL),
        'places', (SELECT coalesce(jsonb_agg(jsonb_build_object('branchId', b.id, 'branch', b.name, 'lat', p.lat, 'lng', p.lng, 'radius', p.radius_m) ORDER BY lower(b.name)), '[]') FROM core.branches b LEFT JOIN hr.places p ON p.tenant_id = v_t AND p.branch_id = b.id WHERE b.tenant_id = v_t AND b.archived_at IS NULL AND b.id = ANY (core.my_branch_ids())),
        'settings', core.tenant_settings(v_t) -> 'attendance');
END $$;

-- p_version NULL: this person starts to take part.
CREATE OR REPLACE FUNCTION app.team_person_save(p_user uuid, p_version int, p_data jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_branch uuid := (p_data ->> 'branchId')::uuid; v_off smallint[] := CASE WHEN jsonb_typeof(p_data -> 'weeklyOff') = 'array' THEN ARRAY(SELECT x::smallint FROM jsonb_array_elements_text(p_data -> 'weeklyOff') x) END; o hr.people%ROWTYPE;
BEGIN
    PERFORM core.assert_team(true, v_branch);
    IF NOT core.can_manage_user(p_user) THEN PERFORM core.raise_stale(false, 'person'); END IF;
    SELECT * INTO o FROM hr.people WHERE tenant_id = v_t AND user_id = p_user FOR UPDATE;
    IF FOUND THEN
        -- Their days off and their place decide about months that are closed.
        IF (o.branch_id, o.started_on, o.weekly_off) IS DISTINCT FROM (v_branch, (p_data ->> 'startedOn')::date, v_off) AND p_user = core.current_user_id() AND NOT core.is_owner() THEN PERFORM core.team_person(p_user, true); END IF;
        UPDATE hr.people SET attendance = (p_data ->> 'attendance')::boolean, again = (p_data ->> 'again')::boolean, branch_id = v_branch, started_on = (p_data ->> 'startedOn')::date, ended_on = (p_data ->> 'endedOn')::date, weekly_off = v_off, work_from = (p_data ->> 'from')::time, work_to = (p_data ->> 'to')::time
         WHERE tenant_id = v_t AND user_id = p_user AND version = p_version;
        IF NOT FOUND THEN PERFORM core.raise_stale(true, 'person'); END IF;
    ELSE
        INSERT INTO hr.people (tenant_id, user_id, attendance, again, branch_id, started_on, ended_on, weekly_off, work_from, work_to)
        VALUES (v_t, p_user, (p_data ->> 'attendance')::boolean, (p_data ->> 'again')::boolean, v_branch, (p_data ->> 'startedOn')::date, (p_data ->> 'endedOn')::date, v_off, (p_data ->> 'from')::time, (p_data ->> 'to')::time);
    END IF;
    PERFORM core.audit('attendance.person_saved', 'user', p_user, p_data, v_branch);
    PERFORM core.emit('attendance.changed', '{}', v_branch);
END $$;

-- p_data NULL: the place is not known any more.
CREATE OR REPLACE FUNCTION app.team_place_set(p_branch uuid, p_data jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_team(true, p_branch);
    DELETE FROM hr.places WHERE tenant_id = core.current_tenant() AND branch_id = p_branch;
    IF p_data IS NOT NULL THEN
        INSERT INTO hr.places (tenant_id, branch_id, lat, lng, radius_m) VALUES (core.current_tenant(), p_branch, (p_data ->> 'lat')::numeric, (p_data ->> 'lng')::numeric, (p_data ->> 'radius')::int);
    END IF;
    PERFORM core.audit('attendance.place_set', 'branch', p_branch, coalesce(p_data, '{}'), p_branch);
END $$;

-- ---- Holidays: the days a branch is closed, also for booking ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.holiday_list(p_year int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_team(false);
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('day', day, 'name', name, 'branchIds', ids) ORDER BY day, name), '[]')
              FROM (SELECT day, name, jsonb_agg(branch_id) AS ids FROM core.branch_holidays WHERE tenant_id = core.current_tenant() AND branch_id = ANY (core.my_branch_ids()) AND extract(year FROM day) = p_year GROUP BY 1, 2) x);
END $$;

-- The branches of mine that are closed on this day, all of them. None: an ordinary day again.
CREATE OR REPLACE FUNCTION app.holiday_set(p_day date, p_name text, p_branches uuid[]) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_b uuid; v_mine uuid[];
BEGIN
    PERFORM core.assert_team(true);
    v_mine := core.my_branch_ids();
    IF NOT p_branches <@ v_mine THEN PERFORM core.raise_stale(false, 'branch'); END IF;
    FOR v_b IN SELECT b.id FROM core.branches b WHERE b.tenant_id = v_t AND b.id = ANY (v_mine) AND b.archived_at IS NULL
                  AND (b.id = ANY (p_branches)) IS DISTINCT FROM EXISTS (SELECT 1 FROM core.branch_holidays h WHERE h.tenant_id = v_t AND h.branch_id = b.id AND h.day = p_day) LOOP
        PERFORM core.assert_pay_open(v_b, p_day, p_day);
    END LOOP;
    DELETE FROM core.branch_holidays WHERE tenant_id = v_t AND branch_id = ANY (v_mine) AND day = p_day;
    INSERT INTO core.branch_holidays (tenant_id, branch_id, day, name) SELECT v_t, b, p_day, btrim(p_name) FROM unnest(p_branches) b;
    UPDATE core.branches SET updated_by = core.current_user_id() WHERE tenant_id = v_t AND id = ANY (v_mine); -- whoever has the opening hours open now sees that they changed
    PERFORM core.audit('branch.holiday_set', 'tenant', v_t, jsonb_build_object('day', p_day, 'name', p_name, 'branches', to_jsonb(p_branches)));
    PERFORM core.emit('schedule.changed', '{}', NULL);
END $$;

-- ---- Leave ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.leave_list(p_branch uuid, p_year int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_team(false, p_branch);
    RETURN jsonb_build_object('today', core.branch_today(p_branch),
        -- With what is booked on these days, so that it can be moved.
        'asked', (SELECT coalesce(jsonb_agg(core.leave_line(l) || jsonb_build_object('left', (SELECT x -> 'left' FROM jsonb_array_elements(core.leave_balances(l.user_id, extract(year FROM l.first_day)::int)) x WHERE x ->> 'typeId' = l.type_id::text),
                            'alsoAway', (SELECT coalesce(jsonb_agg(DISTINCT u.full_name), '[]') FROM hr.leaves o JOIN hr.people q ON q.tenant_id = v_t AND q.user_id = o.user_id AND q.branch_id = p_branch JOIN core.users u ON u.tenant_id = v_t AND u.id = o.user_id
                                          WHERE o.tenant_id = v_t AND o.user_id <> l.user_id AND o.status = 'approved' AND o.first_day <= l.last_day AND o.last_day >= l.first_day),
                            'appointments', (SELECT count(*) FROM sched.appointments a JOIN clinic.practitioners c ON c.tenant_id = v_t AND c.id = a.practitioner_id AND c.user_id = l.user_id
                                              WHERE a.tenant_id = v_t AND a.status IN ('booked', 'confirmed') AND a.starts_at >= l.first_day::timestamp AT TIME ZONE core.branch_tz(p_branch) AND a.starts_at < (l.last_day + 1)::timestamp AT TIME ZONE core.branch_tz(p_branch))) ORDER BY l.first_day, l.id), '[]')
                    FROM hr.leaves l JOIN hr.people p ON p.tenant_id = v_t AND p.user_id = l.user_id AND p.branch_id = p_branch WHERE l.tenant_id = v_t AND l.status = 'asked'),
        'leaves', (SELECT coalesce(jsonb_agg(core.leave_line(l) ORDER BY l.first_day DESC, l.id DESC), '[]') FROM hr.leaves l JOIN hr.people p ON p.tenant_id = v_t AND p.user_id = l.user_id AND p.branch_id = p_branch WHERE l.tenant_id = v_t AND l.status <> 'asked' AND extract(year FROM l.first_day) = p_year),
        'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.full_name, 'balances', core.leave_balances(u.id, p_year)) ORDER BY lower(u.full_name)), '[]') FROM hr.people p JOIN core.users u ON u.tenant_id = v_t AND u.id = p.user_id AND u.status <> 'disabled' AND u.archived_at IS NULL WHERE p.tenant_id = v_t AND p.branch_id = p_branch AND p.attendance));
END $$;

-- Written down by a manager: approved at once.
CREATE OR REPLACE FUNCTION app.leave_add(p_user uuid, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p hr.people%ROWTYPE; l hr.leaves%ROWTYPE;
BEGIN
    PERFORM core.assert_team(true);
    p := core.team_person(p_user, true);
    PERFORM 1 FROM hr.people WHERE tenant_id = p.tenant_id AND user_id = p_user FOR UPDATE;
    PERFORM core.leave_check(p, p_data);
    INSERT INTO hr.leaves (tenant_id, user_id, type_id, first_day, last_day, half_day, note, status, decided_by, decided_at, created_by)
    VALUES (p.tenant_id, p_user, (p_data ->> 'typeId')::uuid, (p_data ->> 'firstDay')::date, (p_data ->> 'lastDay')::date, coalesce((p_data ->> 'halfDay')::boolean, false), nullif(btrim(p_data ->> 'note'), ''), 'approved', core.current_user_id(), now(), core.current_user_id()) RETURNING * INTO l;
    UPDATE hr.leaves SET exception_id = core.leave_block(l) WHERE tenant_id = p.tenant_id AND id = l.id;
    PERFORM core.audit('leave.added', 'leave', l.id, (p_data - 'note') || jsonb_build_object('person', p_user), p.branch_id);
    PERFORM core.emit('attendance.changed', '{}', p.branch_id);
    RETURN l.id;
END $$;

-- p_answer: approve, refuse (what was asked), cancel (what was approved).
CREATE OR REPLACE FUNCTION app.leave_decide(p_id uuid, p_version int, p_answer text, p_note text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p hr.people%ROWTYPE; l hr.leaves%ROWTYPE; v_new text := CASE p_answer WHEN 'approve' THEN 'approved' WHEN 'refuse' THEN 'refused' ELSE 'cancelled' END;
BEGIN
    PERFORM core.assert_team(true);
    SELECT * INTO l FROM hr.leaves WHERE tenant_id = core.current_tenant() AND id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'request'); END IF;
    p := core.team_person(l.user_id, true);
    IF l.version <> p_version OR l.status <> (CASE p_answer WHEN 'cancel' THEN 'approved' ELSE 'asked' END) THEN PERFORM core.raise_stale(true, 'request'); END IF;
    IF p_answer <> 'refuse' THEN PERFORM core.assert_pay_open(p.branch_id, l.first_day, l.last_day); END IF;
    UPDATE clinic.schedule_exceptions SET cancelled_at = now() WHERE tenant_id = p.tenant_id AND id = l.exception_id AND cancelled_at IS NULL;
    UPDATE hr.leaves SET status = v_new, decided_by = core.current_user_id(), decided_at = now(), answer = nullif(btrim(p_note), ''), exception_id = CASE p_answer WHEN 'approve' THEN core.leave_block(l) END WHERE tenant_id = p.tenant_id AND id = p_id;
    PERFORM core.audit('leave.' || v_new, 'leave', p_id, jsonb_build_object('person', l.user_id, 'firstDay', l.first_day, 'lastDay', l.last_day), p.branch_id);
    PERFORM core.emit('attendance.changed', '{}', p.branch_id);
    IF p_answer = 'cancel' AND l.exception_id IS NOT NULL THEN PERFORM core.emit('schedule.changed', '{}', NULL); END IF;
END $$;

-- p_id NULL: a new kind. For the whole clinic.
CREATE OR REPLACE FUNCTION app.leave_type_save(p_id uuid, p_version int, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_id uuid := p_id; v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_team(true);
    PERFORM core.assert_permission('branch.all');
    IF p_id IS NULL THEN
        INSERT INTO hr.leave_types (tenant_id, name, paid, days_per_year) VALUES (v_t, btrim(p_data ->> 'name'), (p_data ->> 'paid')::boolean, (p_data ->> 'daysPerYear')::numeric) RETURNING id INTO v_id;
    ELSE
        IF EXISTS (SELECT 1 FROM hr.leave_types t WHERE t.tenant_id = v_t AND t.id = p_id AND t.paid <> (p_data ->> 'paid')::boolean AND EXISTS (SELECT 1 FROM hr.leaves l WHERE l.tenant_id = v_t AND l.type_id = t.id AND l.status = 'approved')) THEN
            RAISE EXCEPTION 'This kind has been used. Make a new one instead of changing whether it is paid.' USING ERRCODE = 'RC422', HINT = 'in_use';
        END IF;
        UPDATE hr.leave_types SET name = btrim(p_data ->> 'name'), paid = (p_data ->> 'paid')::boolean, days_per_year = (p_data ->> 'daysPerYear')::numeric, archived_at = CASE WHEN (p_data ->> 'archived')::boolean THEN now() END WHERE tenant_id = v_t AND id = p_id AND version = p_version AND archived_at IS NULL;
        IF NOT FOUND THEN PERFORM core.raise_stale(EXISTS (SELECT 1 FROM hr.leave_types WHERE tenant_id = v_t AND id = p_id), 'kind of leave'); END IF;
    END IF;
    PERFORM core.audit('leave.type_saved', 'leave_type', v_id, p_data);
    RETURN v_id;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'A kind of leave with this name already exists' USING ERRCODE = 'RC409', HINT = 'duplicate';
END $$;

-- p_days NULL: as everybody.
CREATE OR REPLACE FUNCTION app.leave_allowance_set(p_user uuid, p_type uuid, p_year int, p_days numeric) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p hr.people%ROWTYPE;
BEGIN
    PERFORM core.assert_team(true);
    p := core.team_person(p_user, true);
    IF NOT EXISTS (SELECT 1 FROM hr.leave_types WHERE tenant_id = p.tenant_id AND id = p_type) THEN PERFORM core.raise_stale(false, 'kind of leave'); END IF;
    DELETE FROM hr.leave_allowances WHERE tenant_id = p.tenant_id AND user_id = p_user AND type_id = p_type AND year = p_year;
    IF p_days IS NOT NULL THEN INSERT INTO hr.leave_allowances (tenant_id, user_id, type_id, year, days) VALUES (p.tenant_id, p_user, p_type, p_year, p_days); END IF;
    PERFORM core.audit('leave.allowance_set', 'user', p_user, jsonb_build_object('type', p_type, 'year', p_year, 'days', p_days), p.branch_id);
END $$;
RESET ROLE;

-- ---- The worker: forgotten check-outs, and pictures and places whose time is over (the unused files go in the same night) --------
CREATE OR REPLACE FUNCTION sys.attendance_tidy() RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE n int;
BEGIN
    UPDATE hr.shifts SET missed_out = true WHERE id IN (SELECT id FROM hr.shifts WHERE out_at IS NULL AND NOT missed_out AND cancelled_at IS NULL AND in_at <= now() - interval '16 hours' LIMIT 500 FOR UPDATE SKIP LOCKED);
    WITH days AS (SELECT id AS tenant_id, (core.tenant_settings(id) #>> '{attendance,keepDays}')::int AS keep FROM core.tenants WHERE id IN (SELECT DISTINCT tenant_id FROM hr.people)),
    old AS (SELECT h.id, h.tenant_id, h.in_photo, h.out_photo FROM hr.shifts h JOIN days d ON d.tenant_id = h.tenant_id WHERE NOT h.traces_gone AND h.in_at < now() - make_interval(days => d.keep) LIMIT 500 FOR UPDATE OF h SKIP LOCKED),
    files AS (UPDATE core.media_files m SET used_as = NULL FROM old WHERE m.tenant_id = old.tenant_id AND m.id IN (old.in_photo, old.out_photo)),
    gone AS (UPDATE hr.shifts h SET in_photo = NULL, out_photo = NULL, in_lat = NULL, in_lng = NULL, in_accuracy = NULL, out_lat = NULL, out_lng = NULL, out_accuracy = NULL, traces_gone = true FROM old WHERE h.id = old.id RETURNING h.id)
    SELECT count(*) INTO n FROM gone;
    RETURN n;
END $$;
COMMIT;
