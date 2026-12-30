-- =============================================================================
-- Appointments, queue, recalls. Everything here needs the module `appointments`, the
-- permission appointment.manage and access to the branch. Days and times go in and out in the
-- branch's local time (U-12). A restricted patient is a name and a number (C-11).
-- Owned by rivecore_exec, so bound by RLS. Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on

-- ---- Internal, SECURITY INVOKER: under RLS as the calling function's owner -----------------------
BEGIN;
CREATE OR REPLACE FUNCTION core.assert_scheduling(p_branch uuid, p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_write THEN PERFORM core.assert_tenant_writable(); ELSE PERFORM core.assert_tenant_readable(); END IF;
    PERFORM core.assert_feature('appointments');
    PERFORM core.assert_permission('appointment.manage');
    PERFORM core.assert_branch(p_branch);
END $$;

CREATE OR REPLACE FUNCTION core.branch_tz(p_branch uuid) RETURNS text
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT timezone FROM core.branches WHERE id = p_branch $$;
CREATE OR REPLACE FUNCTION core.branch_today(p_branch uuid) RETURNS date
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT (now() AT TIME ZONE timezone)::date FROM core.branches WHERE id = p_branch $$;

CREATE OR REPLACE FUNCTION core.practitioner_name(p_id uuid) RETURNS text
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT concat_ws(' ', p.title, u.full_name) FROM clinic.practitioners p JOIN core.users u ON u.tenant_id = p.tenant_id AND u.id = p.user_id WHERE p.id = p_id $$;

-- The signed-in person as someone who sees patients, if they do.
CREATE OR REPLACE FUNCTION core.my_practitioner() RETURNS uuid
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT id FROM clinic.practitioners WHERE tenant_id = core.current_tenant() AND user_id = core.current_user_id() AND archived_at IS NULL $$;

-- A time that nobody else may have.
CREATE OR REPLACE FUNCTION core.appointment_holds_time(p_status text) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT p_status IN ('held', 'booked', 'confirmed', 'checked_in', 'in_consultation') $$;

-- When people work in a branch: the normal week within the opening hours, without holidays and
-- leave, plus extra sessions. An extra session was planned on purpose, so it stands on its own.
CREATE OR REPLACE FUNCTION core.working_hours(p_branch uuid, p_from date, p_to date)
RETURNS TABLE (practitioner_id uuid, room_id uuid, during tstzrange)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    WITH d AS (SELECT p_from + n AS day FROM generate_series(0, p_to - p_from) n),
    planned AS (
        SELECT s.practitioner_id, s.room_id, d.day, tsrange(d.day + greatest(s.starts, h.opens), d.day + least(s.ends, h.closes)) AS during
          FROM d
          JOIN clinic.schedules s ON s.tenant_id = core.current_tenant() AND s.branch_id = p_branch AND s.weekday = extract(isodow FROM d.day)
          JOIN clinic.practitioners p ON p.tenant_id = s.tenant_id AND p.id = s.practitioner_id AND p.archived_at IS NULL
          -- A branch without opening hours has not said when it is closed.
          JOIN LATERAL (SELECT b.opens, b.closes FROM core.branch_hours b WHERE b.tenant_id = s.tenant_id AND b.branch_id = p_branch AND b.weekday = s.weekday
                        UNION ALL SELECT time '00:00', time '24:00' WHERE NOT EXISTS (SELECT 1 FROM core.branch_hours b WHERE b.tenant_id = s.tenant_id AND b.branch_id = p_branch)) h
            ON h.opens < s.ends AND h.closes > s.starts
         WHERE NOT EXISTS (SELECT 1 FROM core.branch_holidays o WHERE o.tenant_id = s.tenant_id AND o.branch_id = p_branch AND o.day = d.day)),
    local AS (
        SELECT q.practitioner_id, q.room_id, unnest(tsmultirange(q.during) - coalesce((
                    SELECT range_agg(tsrange(q.day + coalesce(e.starts, time '00:00'), q.day + coalesce(e.ends, time '24:00')))
                      FROM clinic.schedule_exceptions e
                     WHERE e.tenant_id = core.current_tenant() AND e.practitioner_id = q.practitioner_id AND e.kind = 'leave' AND e.cancelled_at IS NULL
                       AND (e.branch_id IS NULL OR e.branch_id = p_branch) AND q.day BETWEEN e.first_day AND e.last_day), '{}'::tsmultirange)) AS during
          FROM planned q
        UNION ALL
        SELECT e.practitioner_id, NULL, tsrange(e.first_day + e.starts, e.first_day + e.ends)
          FROM clinic.schedule_exceptions e JOIN clinic.practitioners p ON p.tenant_id = e.tenant_id AND p.id = e.practitioner_id AND p.archived_at IS NULL
         WHERE e.tenant_id = core.current_tenant() AND e.kind = 'extra' AND e.cancelled_at IS NULL AND e.branch_id = p_branch AND e.first_day BETWEEN p_from AND p_to)
    SELECT l.practitioner_id, l.room_id, tstzrange(lower(l.during) AT TIME ZONE b.timezone, upper(l.during) AT TIME ZONE b.timezone)
      FROM local l CROSS JOIN core.branches b WHERE b.id = p_branch
$$;

-- Free times for one service, every p_step minutes from the start of each working period. The one
-- calculation behind the staff calendar and the patient portal (docs 5.4). Advice only: the
-- exclusion constraints decide.
CREATE OR REPLACE FUNCTION core.free_slots(p_branch uuid, p_service uuid, p_practitioner uuid, p_from date, p_to date, p_step int, p_except uuid)
RETURNS TABLE (practitioner_id uuid, room_id uuid, starts_at timestamptz)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    WITH s AS (SELECT duration_min, buffer_min FROM clinic.services WHERE tenant_id = core.current_tenant() AND id = p_service AND archived_at IS NULL),
    w AS (SELECT h.* FROM core.working_hours(p_branch, p_from, p_to) h
           WHERE (p_practitioner IS NULL OR h.practitioner_id = p_practitioner)
             AND EXISTS (SELECT 1 FROM clinic.practitioner_services x WHERE x.tenant_id = core.current_tenant() AND x.practitioner_id = h.practitioner_id AND x.service_id = p_service)),
    -- By start time, which the index can use; nothing lasts longer than ten hours.
    taken AS MATERIALIZED (SELECT a.practitioner_id, a.room_id, a.busy FROM sched.appointments a
               WHERE a.tenant_id = core.current_tenant() AND a.starts_at >= p_from - interval '2 days' AND a.starts_at < p_to + interval '3 days'
                 AND core.appointment_holds_time(a.status) AND (a.status <> 'held' OR a.hold_expires_at > now()) AND a.id IS DISTINCT FROM p_except
                 AND (a.practitioner_id IN (SELECT w.practitioner_id FROM w) OR a.room_id IN (SELECT w.room_id FROM w)))
    SELECT w.practitioner_id, w.room_id, t.at
      FROM w CROSS JOIN s
      CROSS JOIN LATERAL (SELECT coalesce(range_agg(k.busy), '{}'::tstzmultirange) AS busy FROM taken k WHERE (k.practitioner_id = w.practitioner_id OR k.room_id = w.room_id) AND k.busy && range_merge(w.during, tstzrange(upper(w.during), upper(w.during) + interval '1 day'))) b
      CROSS JOIN LATERAL generate_series(lower(w.during), upper(w.during) - make_interval(mins => s.duration_min), make_interval(mins => p_step)) AS t (at)
     WHERE t.at > now() AND NOT b.busy && tstzrange(t.at, t.at + make_interval(mins => s.duration_min + s.buffer_min))
$$;

-- May this be booked? Fills in the room of the working period when none was chosen. Two bookings
-- for the same person or room wait for each other here, so the second one gets a clear answer.
CREATE OR REPLACE FUNCTION core.place_appointment(p_branch uuid, p_practitioner uuid, p_room uuid, p_start timestamptz, p_minutes int, p_buffer int, p_overbook boolean, p_except uuid,
                                                  OUT room_id uuid, OUT overbooked boolean)
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_t uuid := core.current_tenant(); v_tz text := core.branch_tz(p_branch); v_day date := (p_start AT TIME ZONE v_tz)::date;
    v_visit tstzrange := tstzrange(p_start, p_start + make_interval(mins => p_minutes)); v_busy tstzrange := tstzrange(p_start, p_start + make_interval(mins => p_minutes + p_buffer));
    v_inside boolean;
BEGIN
    IF v_day < core.branch_today(p_branch) THEN RAISE EXCEPTION 'This day is in the past' USING ERRCODE = 'RC422', HINT = 'in_past'; END IF;
    PERFORM 1 FROM clinic.practitioners WHERE tenant_id = v_t AND id = p_practitioner FOR NO KEY UPDATE;
    SELECT true, h.room_id INTO v_inside, room_id FROM core.working_hours(p_branch, v_day, v_day) h WHERE h.practitioner_id = p_practitioner AND h.during @> v_visit LIMIT 1;
    room_id := coalesce(p_room, room_id);
    IF room_id IS NOT NULL THEN
        PERFORM 1 FROM clinic.rooms r WHERE r.tenant_id = v_t AND r.branch_id = p_branch AND r.id = place_appointment.room_id AND r.archived_at IS NULL FOR NO KEY UPDATE;
        IF NOT FOUND THEN PERFORM core.raise_stale(false, 'room'); END IF;
    END IF;
    -- A visitor of the portal who did not finish in time no longer stands in the way.
    UPDATE sched.appointments a SET status = 'expired' WHERE a.tenant_id = v_t AND a.status = 'held' AND a.hold_expires_at <= now() AND a.busy && v_busy AND (a.practitioner_id = p_practitioner OR a.room_id = place_appointment.room_id);
    overbooked := EXISTS (SELECT 1 FROM sched.appointments a
                           WHERE a.tenant_id = v_t AND a.starts_at >= p_start - interval '12 hours' AND a.starts_at < upper(v_busy) AND a.busy && v_busy
                             AND (a.practitioner_id = p_practitioner OR a.room_id = place_appointment.room_id)
                             AND core.appointment_holds_time(a.status) AND a.id IS DISTINCT FROM p_except);
    IF overbooked OR v_inside IS NOT TRUE THEN
        IF NOT p_overbook THEN
            IF overbooked THEN RAISE EXCEPTION '% is already taken. Choose another time.', to_char(p_start AT TIME ZONE v_tz, 'FMDD Mon YYYY, HH24:MI') USING ERRCODE = 'RC409', HINT = 'slot_taken'; END IF;
            RAISE EXCEPTION '% is outside the working hours. Choose another time.', to_char(p_start AT TIME ZONE v_tz, 'FMDD Mon YYYY, HH24:MI') USING ERRCODE = 'RC422', HINT = 'outside_hours';
        END IF;
        PERFORM core.assert_permission('appointment.overbook');
    END IF;
END $$;

-- The person works here and offers the service.
CREATE OR REPLACE FUNCTION core.assert_offers(p_branch uuid, p_practitioner uuid, p_service uuid) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NOT app.practitioner_list() @> jsonb_build_array(jsonb_build_object('id', p_practitioner, 'branchIds', jsonb_build_array(p_branch))) THEN
        PERFORM core.raise_stale(false, 'practitioner');
    END IF;
    IF p_service IS NOT NULL AND NOT EXISTS (SELECT 1 FROM clinic.services s JOIN clinic.practitioner_services x ON x.tenant_id = s.tenant_id AND x.service_id = s.id AND x.practitioner_id = p_practitioner
                                              WHERE s.tenant_id = core.current_tenant() AND s.id = p_service AND s.archived_at IS NULL) THEN
        RAISE EXCEPTION 'This person does not offer this service' USING ERRCODE = 'RC422', HINT = 'not_offered';
    END IF;
END $$;

-- Locked, so that the patient is not merged away meanwhile. Reception may book for a restricted patient.
CREATE OR REPLACE FUNCTION core.assert_patient_bookable(p_patient uuid) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v patient.patients%ROWTYPE;
BEGIN
    SELECT * INTO v FROM patient.patients WHERE tenant_id = core.current_tenant() AND id = p_patient FOR SHARE;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'patient'); END IF;
    IF v.merged_into IS NOT NULL THEN RAISE EXCEPTION 'This record was merged into another one. Work in that record.' USING ERRCODE = 'RC422', HINT = 'patient_merged'; END IF;
    IF v.status = 'deceased' THEN RAISE EXCEPTION 'This patient is recorded as deceased' USING ERRCODE = 'RC422', HINT = 'patient_deceased'; END IF;
END $$;

CREATE OR REPLACE FUNCTION core.appointment_line(a sched.appointments) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object(
        'id', a.id, 'version', a.version, 'branchId', a.branch_id, 'patient', core.patient_line(p), 'practitionerId', a.practitioner_id, 'practitioner', core.practitioner_name(a.practitioner_id),
        'roomId', a.room_id, 'room', (SELECT r.name FROM clinic.rooms r WHERE r.tenant_id = a.tenant_id AND r.id = a.room_id),
        'serviceId', a.service_id, 'service', (SELECT s.name FROM clinic.services s WHERE s.tenant_id = a.tenant_id AND s.id = a.service_id),
        'day', (a.starts_at AT TIME ZONE b.timezone)::date, 'from', to_char(a.starts_at AT TIME ZONE b.timezone, 'HH24:MI'), 'to', to_char(a.ends_at AT TIME ZONE b.timezone, 'HH24:MI'),
        'durationMin', (extract(epoch FROM a.ends_at - a.starts_at) / 60)::int, 'status', a.status, 'needsApproval', a.needs_approval AND a.status = 'booked', 'overbooked', a.overbooked, 'source', a.source, 'seriesId', a.series_id,
        'note', CASE WHEN NOT p.restricted THEN a.note END,
        'token', (SELECT q.number FROM sched.queue_tickets q WHERE q.tenant_id = a.tenant_id AND q.appointment_id = a.id AND q.status <> 'undone'))
    FROM patient.patients p, core.branches b WHERE p.tenant_id = a.tenant_id AND p.id = a.patient_id AND b.id = a.branch_id
$$;

CREATE OR REPLACE FUNCTION core.ticket_line(q sched.queue_tickets) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object(
        'id', q.id, 'number', q.number, 'patient', core.patient_line(p), 'practitionerId', q.practitioner_id, 'practitioner', core.practitioner_name(q.practitioner_id),
        'service', (SELECT s.name FROM clinic.services s WHERE s.tenant_id = q.tenant_id AND s.id = q.service_id),
        'room', (SELECT r.name FROM sched.appointments a JOIN clinic.rooms r ON r.tenant_id = a.tenant_id AND r.id = a.room_id WHERE a.tenant_id = q.tenant_id AND a.id = q.appointment_id),
        'appointmentAt', (SELECT to_char(a.starts_at AT TIME ZONE core.branch_tz(q.branch_id), 'HH24:MI') FROM sched.appointments a WHERE a.tenant_id = q.tenant_id AND a.id = q.appointment_id),
        'status', q.status, 'note', CASE WHEN NOT p.restricted THEN q.note END, 'arrivedAt', q.created_at, 'calledAt', q.called_at, 'startedAt', q.started_at, 'endedAt', q.ended_at,
        -- That there is a visit and that the nurse has measured; what is in them is asked for separately.
        'visitId', (SELECT e.id FROM emr.encounters e WHERE e.tenant_id = q.tenant_id AND e.ticket_id = q.id AND e.status <> 'discarded'),
        'measured', EXISTS (SELECT 1 FROM emr.vitals v WHERE v.tenant_id = q.tenant_id AND v.patient_id = q.patient_id AND v.branch_id = q.branch_id AND v.voided_at IS NULL AND v.measured_at >= q.created_at))
    FROM patient.patients p WHERE p.tenant_id = q.tenant_id AND p.id = q.patient_id
$$;

-- One entry in the status trail, one in the audit log, one event for the open calendars.
CREATE OR REPLACE FUNCTION core.appointment_event(a sched.appointments, p_kind text, p_details jsonb DEFAULT '{}') RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    INSERT INTO sched.appointment_events (tenant_id, appointment_id, kind, details, via, created_by) VALUES (a.tenant_id, a.id, p_kind, p_details, CASE WHEN core.current_account() IS NULL THEN 'staff' ELSE 'portal' END, core.current_user_id());
    PERFORM core.audit('appointment.' || p_kind, 'appointment', a.id, p_details, a.branch_id);
    PERFORM core.emit('appointment.changed', jsonb_build_object('id', a.id, 'status', a.status), a.branch_id);
END $$;

-- Puts a message to the patient in the queue: by email, by WhatsApp, both or none (core.reach).
CREATE OR REPLACE FUNCTION core.appointment_mail(a sched.appointments, p_kind text) RETURNS void
LANGUAGE sql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
    INSERT INTO core.notifications (tenant_id, branch_id, kind, appointment_id, starts_at, channel)
    SELECT a.tenant_id, a.branch_id, p_kind, a.id, a.starts_at, r.channel FROM patient.patients p CROSS JOIN LATERAL core.reach(a.tenant_id, p_kind, p.email, p.wants_whatsapp) AS r (channel)
     WHERE p.tenant_id = a.tenant_id AND p.id = a.patient_id AND a.starts_at > now()
$$;

-- Locks one appointment for a change of status (T-13).
CREATE OR REPLACE FUNCTION core.appointment_take(p_id uuid, p_from text[]) RETURNS sched.appointments
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a sched.appointments%ROWTYPE;
BEGIN
    SELECT * INTO a FROM sched.appointments WHERE tenant_id = core.current_tenant() AND id = p_id AND patient_id IS NOT NULL FOR UPDATE;
    IF NOT FOUND THEN PERFORM core.assert_permission('appointment.manage'); PERFORM core.raise_stale(false, 'appointment'); END IF;
    PERFORM core.assert_scheduling(a.branch_id, true);
    IF a.status <> ALL (p_from) THEN
        RAISE EXCEPTION 'The appointment has changed since you opened it. Look at it again.' USING ERRCODE = 'RC409', HINT = 'status_changed';
    END IF;
    RETURN a;
END $$;

-- A recall whose appointment did not take place is due again.
CREATE OR REPLACE FUNCTION core.recall_reopen(p_appointment uuid) RETURNS void
LANGUAGE sql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$ UPDATE sched.recalls SET status = 'due', appointment_id = NULL WHERE tenant_id = core.current_tenant() AND appointment_id = p_appointment $$;

-- The next token of the branch's day. The branch row serialises them.
CREATE OR REPLACE FUNCTION core.ticket_add(p_branch uuid, p_patient uuid, p_practitioner uuid, p_service uuid, p_appointment uuid, p_note text, p_key uuid) RETURNS sched.queue_tickets
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE q sched.queue_tickets%ROWTYPE; v_t uuid := core.current_tenant(); v_day date := core.branch_today(p_branch);
BEGIN
    PERFORM 1 FROM core.branches WHERE id = p_branch FOR NO KEY UPDATE;
    INSERT INTO sched.queue_tickets (tenant_id, branch_id, day, number, patient_id, practitioner_id, service_id, appointment_id, note, idempotency_key, created_by)
    VALUES (v_t, p_branch, v_day, (SELECT coalesce(max(number), 0) + 1 FROM sched.queue_tickets WHERE tenant_id = v_t AND branch_id = p_branch AND day = v_day),
            p_patient, p_practitioner, p_service, p_appointment, p_note, p_key, core.current_user_id()) RETURNING * INTO q;
    PERFORM core.audit('queue.added', 'queue_ticket', q.id, jsonb_build_object('number', q.number), p_branch);
    PERFORM core.emit('queue.changed', jsonb_build_object('id', q.id, 'status', q.status), p_branch);
    RETURN q;
END $$;

SET LOCAL ROLE rivecore_exec;

-- ---- Looking ------------------------------------------------------------------------------------

-- p_except: the appointment being moved does not stand in its own way.
CREATE OR REPLACE FUNCTION app.availability_get(p_branch uuid, p_service uuid, p_practitioner uuid, p_from date, p_days int, p_except uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_tz text; v_step int := (core.tenant_settings(core.current_tenant()) #>> '{booking,slotMinutes}')::int;
BEGIN
    PERFORM core.assert_scheduling(p_branch, false);
    v_tz := core.branch_tz(p_branch);
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('practitionerId', f.practitioner_id, 'roomId', f.room_id, 'day', (f.starts_at AT TIME ZONE v_tz)::date, 'time', to_char(f.starts_at AT TIME ZONE v_tz, 'HH24:MI'))
                                    ORDER BY f.starts_at, n.name), '[]')
              FROM core.free_slots(p_branch, p_service, p_practitioner, p_from, p_from + least(greatest(p_days, 1), 31) - 1, v_step, p_except) f
              JOIN (SELECT p.id, core.practitioner_name(p.id) AS name FROM clinic.practitioners p WHERE p.tenant_id = core.current_tenant()) n ON n.id = f.practitioner_id);
END $$;

CREATE OR REPLACE FUNCTION app.calendar_get(p_branch uuid, p_from date, p_days int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_tz text; v_to date := p_from + least(greatest(p_days, 1), 7) - 1; v_people jsonb;
BEGIN
    PERFORM core.assert_scheduling(p_branch, false);
    v_tz := core.branch_tz(p_branch);
    -- Also someone who has left but still has appointments here.
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', core.practitioner_name(x.id), 'active', x.active,
                'serviceIds', (SELECT coalesce(jsonb_agg(s.service_id), '[]') FROM clinic.practitioner_services s WHERE s.tenant_id = v_t AND s.practitioner_id = x.id)) ORDER BY core.practitioner_name(x.id)), '[]')
      INTO v_people
      FROM (SELECT id, bool_or(active) AS active FROM (
                SELECT (l ->> 'id')::uuid AS id, true AS active FROM jsonb_array_elements(app.practitioner_list()) l WHERE l -> 'branchIds' ? p_branch::text
                UNION ALL SELECT DISTINCT a.practitioner_id, false FROM sched.appointments a WHERE a.tenant_id = v_t AND a.branch_id = p_branch
                             AND a.starts_at >= p_from::timestamp AT TIME ZONE v_tz AND a.starts_at < (v_to + 1)::timestamp AT TIME ZONE v_tz) y GROUP BY id) x;
    RETURN jsonb_build_object(
        'today', core.branch_today(p_branch), 'now', to_char(now() AT TIME ZONE v_tz, 'HH24:MI'), 'slotMinutes', core.tenant_settings(v_t) #> '{booking,slotMinutes}',
        'me', core.my_practitioner(), 'practitioners', v_people,
        'rooms', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) ORDER BY lower(r.name)), '[]') FROM clinic.rooms r WHERE r.tenant_id = v_t AND r.branch_id = p_branch AND r.archived_at IS NULL),
        'holidays', (SELECT coalesce(jsonb_agg(jsonb_build_object('day', h.day, 'name', h.name) ORDER BY h.day), '[]') FROM core.branch_holidays h WHERE h.tenant_id = v_t AND h.branch_id = p_branch AND h.day BETWEEN p_from AND v_to),
        'working', (SELECT coalesce(jsonb_agg(jsonb_build_object('practitionerId', w.practitioner_id, 'roomId', w.room_id, 'day', (lower(w.during) AT TIME ZONE v_tz)::date,
                            'from', to_char(lower(w.during) AT TIME ZONE v_tz, 'HH24:MI'), 'to', CASE WHEN (upper(w.during) AT TIME ZONE v_tz)::time = '00:00' THEN '24:00' ELSE to_char(upper(w.during) AT TIME ZONE v_tz, 'HH24:MI') END)), '[]')
                      FROM core.working_hours(p_branch, p_from, v_to) w),
        'appointments', (SELECT coalesce(jsonb_agg(core.appointment_line(a) ORDER BY a.starts_at, a.id), '[]') FROM sched.appointments a
                          WHERE a.tenant_id = v_t AND a.branch_id = p_branch AND a.patient_id IS NOT NULL
                            AND a.starts_at >= p_from::timestamp AT TIME ZONE v_tz AND a.starts_at < (v_to + 1)::timestamp AT TIME ZONE v_tz));
END $$;

-- One appointment with its trail.
CREATE OR REPLACE FUNCTION app.appointment_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a sched.appointments%ROWTYPE;
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_permission('appointment.manage');
    SELECT * INTO a FROM sched.appointments WHERE tenant_id = core.current_tenant() AND id = p_id AND patient_id IS NOT NULL AND branch_id = ANY (core.my_branch_ids());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'appointment'); END IF;
    PERFORM core.assert_scheduling(a.branch_id, false);
    RETURN core.appointment_line(a) || jsonb_build_object(
        'cancelReason', a.cancel_reason, 'startsAt', a.starts_at, 'answers', CASE WHEN (SELECT p.restricted FROM patient.patients p WHERE p.tenant_id = a.tenant_id AND p.id = a.patient_id) THEN '[]' ELSE a.answers END,
        'laterInSeries', (SELECT count(*) FROM sched.appointments s WHERE s.tenant_id = a.tenant_id AND s.series_id = a.series_id AND s.starts_at > a.starts_at AND s.status IN ('booked', 'confirmed')),
        'trail', (SELECT jsonb_agg(jsonb_build_object('kind', e.kind, 'at', e.created_at, 'via', e.via, 'by', u.full_name, 'details', e.details) ORDER BY e.id)
                    FROM sched.appointment_events e LEFT JOIN core.users u ON u.tenant_id = e.tenant_id AND u.id = e.created_by WHERE e.tenant_id = a.tenant_id AND e.appointment_id = a.id));
END $$;

-- A patient's appointments in every branch, newest first; and open recalls.
CREATE OR REPLACE FUNCTION app.patient_appointments_get(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_feature('appointments');
    PERFORM core.assert_permission('appointment.manage');
    PERFORM core.assert_patient_open(p_patient);
    RETURN jsonb_build_object(
        'appointments', (SELECT coalesce(jsonb_agg(core.appointment_line(a) || jsonb_build_object('upcoming', a.starts_at > now() AND a.status IN ('booked', 'confirmed'), 'branch', (SELECT b.name FROM core.branches b WHERE b.id = a.branch_id))
                                    ORDER BY a.starts_at DESC), '[]')
                           FROM (SELECT * FROM sched.appointments WHERE tenant_id = core.current_tenant() AND patient_id = p_patient ORDER BY starts_at DESC LIMIT 100) x JOIN sched.appointments a ON a.tenant_id = x.tenant_id AND a.id = x.id),
        'recalls', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'version', r.version, 'reason', r.reason, 'dueOn', r.due_on, 'status', r.status) ORDER BY r.due_on), '[]')
                      FROM sched.recalls r WHERE r.tenant_id = core.current_tenant() AND r.patient_id = p_patient AND r.status IN ('due', 'contacted')));
END $$;

-- ---- Booking ------------------------------------------------------------------------------------

-- "repeat": the same time every so many weeks; all of them or none. The same key always gives the
-- same answer, so a request sent twice books once (A-4).
CREATE OR REPLACE FUNCTION app.appointment_book(p_key uuid, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_t uuid := core.current_tenant(); v_branch uuid := (p_data ->> 'branchId')::uuid; v_practitioner uuid := (p_data ->> 'practitionerId')::uuid; v_patient uuid := (p_data ->> 'patientId')::uuid;
    v_recall uuid := (p_data ->> 'recallId')::uuid; v_times int := coalesce((p_data #>> '{repeat,times}')::int, 1); v_weeks int := coalesce((p_data #>> '{repeat,everyWeeks}')::int, 1);
    s clinic.services%ROWTYPE; a sched.appointments%ROWTYPE; v_place record; v_id uuid; v_series uuid; v_start timestamptz; v_minutes int;
BEGIN
    PERFORM core.assert_scheduling(v_branch, true);
    PERFORM pg_advisory_xact_lock(hashtextextended(p_key::text, 0));
    SELECT id INTO v_id FROM sched.appointments WHERE tenant_id = v_t AND idempotency_key = p_key;
    IF FOUND THEN RETURN v_id; END IF;

    PERFORM core.assert_patient_bookable(v_patient);
    PERFORM core.assert_offers(v_branch, v_practitioner, (p_data ->> 'serviceId')::uuid);
    SELECT * INTO STRICT s FROM clinic.services WHERE tenant_id = v_t AND id = (p_data ->> 'serviceId')::uuid;
    v_minutes := coalesce((p_data ->> 'durationMin')::int, s.duration_min);
    IF v_times > 1 THEN INSERT INTO sched.appointment_series (tenant_id) VALUES (v_t) RETURNING id INTO v_series; END IF;
    FOR n IN 0 .. v_times - 1 LOOP
        v_start := ((p_data ->> 'day')::date + n * 7 * v_weeks + (p_data ->> 'time')::time) AT TIME ZONE core.branch_tz(v_branch);
        SELECT * INTO v_place FROM core.place_appointment(v_branch, v_practitioner, (p_data ->> 'roomId')::uuid, v_start, v_minutes, s.buffer_min, coalesce((p_data ->> 'overbook')::boolean, false), NULL);
        INSERT INTO sched.appointments (tenant_id, branch_id, patient_id, practitioner_id, service_id, room_id, series_id, starts_at, ends_at, busy, overbooked, note, idempotency_key, created_by)
        VALUES (v_t, v_branch, v_patient, v_practitioner, s.id, v_place.room_id, v_series, v_start, v_start + make_interval(mins => v_minutes),
                tstzrange(v_start, v_start + make_interval(mins => v_minutes + s.buffer_min)), v_place.overbooked, p_data ->> 'note', CASE WHEN n = 0 THEN p_key END, core.current_user_id()) RETURNING * INTO a;
        PERFORM core.appointment_event(a, 'booked', jsonb_build_object('at', a.starts_at, 'overbooked', a.overbooked));
        IF n = 0 THEN
            v_id := a.id;
            PERFORM core.appointment_mail(a, 'booked'); -- one email, which lists the whole series
        END IF;
    END LOOP;
    IF v_recall IS NOT NULL THEN
        UPDATE sched.recalls SET status = 'booked', appointment_id = v_id WHERE tenant_id = v_t AND id = v_recall AND patient_id = v_patient AND status IN ('due', 'contacted');
        IF NOT FOUND THEN PERFORM core.raise_stale(false, 'recall'); END IF;
    END IF;
    RETURN v_id;
EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'That time was just booked. Choose another time.' USING ERRCODE = 'RC409', HINT = 'slot_taken';
END $$;

-- Moves it (dragging), or changes the length, room, service or note. What is not named stays.
CREATE OR REPLACE FUNCTION app.appointment_reschedule(p_id uuid, p_version int, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    a sched.appointments%ROWTYPE; b sched.appointments%ROWTYPE; s clinic.services%ROWTYPE; v_place record; v_tz text; v_minutes int; v_start timestamptz; v_practitioner uuid; v_service uuid; v_room uuid; v_moves boolean;
BEGIN
    a := core.appointment_take(p_id, ARRAY['booked', 'confirmed']);
    IF a.version <> p_version THEN PERFORM core.raise_stale(true, 'appointment'); END IF;
    v_tz := core.branch_tz(a.branch_id);
    v_start := (coalesce((p_data ->> 'day')::date, (a.starts_at AT TIME ZONE v_tz)::date) + coalesce((p_data ->> 'time')::time, (a.starts_at AT TIME ZONE v_tz)::time)) AT TIME ZONE v_tz;
    v_practitioner := coalesce((p_data ->> 'practitionerId')::uuid, a.practitioner_id);
    v_service := coalesce((p_data ->> 'serviceId')::uuid, a.service_id);
    -- Another person has another room, unless one was chosen.
    v_room := CASE WHEN p_data ? 'roomId' THEN (p_data ->> 'roomId')::uuid WHEN v_practitioner = a.practitioner_id THEN a.room_id END;
    SELECT * INTO STRICT s FROM clinic.services WHERE tenant_id = a.tenant_id AND id = v_service;
    v_minutes := coalesce((p_data ->> 'durationMin')::int, CASE WHEN v_service <> a.service_id THEN s.duration_min ELSE extract(epoch FROM a.ends_at - a.starts_at) / 60 END);
    v_moves := (v_start, v_practitioner, v_start + make_interval(mins => v_minutes)) IS DISTINCT FROM (a.starts_at, a.practitioner_id, a.ends_at) OR (p_data ? 'roomId' AND v_room IS DISTINCT FROM a.room_id);
    IF (v_practitioner, v_service) IS DISTINCT FROM (a.practitioner_id, a.service_id) THEN PERFORM core.assert_offers(a.branch_id, v_practitioner, v_service); END IF;
    IF v_moves THEN
        SELECT * INTO v_place FROM core.place_appointment(a.branch_id, v_practitioner, v_room, v_start, v_minutes, s.buffer_min, coalesce((p_data ->> 'overbook')::boolean, false), a.id);
    ELSE
        SELECT a.room_id, a.overbooked INTO v_place;
    END IF;
    UPDATE sched.appointments SET starts_at = v_start, ends_at = v_start + make_interval(mins => v_minutes),
           busy = CASE WHEN v_moves THEN tstzrange(v_start, v_start + make_interval(mins => v_minutes + s.buffer_min)) ELSE busy END, practitioner_id = v_practitioner, room_id = v_place.room_id,
           service_id = v_service, needs_approval = needs_approval AND NOT v_moves, overbooked = v_place.overbooked, note = CASE WHEN p_data ? 'note' THEN p_data ->> 'note' ELSE note END
     WHERE tenant_id = a.tenant_id AND id = a.id RETURNING * INTO b;
    IF v_moves THEN
        PERFORM core.appointment_event(b, 'moved', jsonb_build_object('from', a.starts_at, 'to', b.starts_at, 'fromPractitioner', a.practitioner_id, 'toPractitioner', b.practitioner_id));
        IF b.starts_at <> a.starts_at THEN PERFORM core.appointment_mail(b, 'moved'); END IF;
    ELSE
        PERFORM core.appointment_event(b, 'changed');
    END IF;
    RETURN jsonb_build_object('id', b.id, 'version', b.version);
EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'That time was just booked. Choose another time.' USING ERRCODE = 'RC409', HINT = 'slot_taken';
END $$;

-- The patient said yes, on the phone or at the desk.
CREATE OR REPLACE FUNCTION app.appointment_confirm(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a sched.appointments%ROWTYPE := core.appointment_take(p_id, ARRAY['booked']);
BEGIN
    UPDATE sched.appointments SET status = 'confirmed', needs_approval = false WHERE tenant_id = a.tenant_id AND id = a.id RETURNING * INTO a;
    PERFORM core.appointment_event(a, 'confirmed');
    PERFORM core.appointment_mail(a, 'confirmed');
END $$;

-- p_following: also the later ones of the same series.
CREATE OR REPLACE FUNCTION app.appointment_cancel(p_id uuid, p_reason text, p_following boolean) RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a sched.appointments%ROWTYPE := core.appointment_take(p_id, ARRAY['booked', 'confirmed']); x sched.appointments%ROWTYPE; n int := 0;
BEGIN
    IF coalesce(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'Enter a reason' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
    FOR x IN UPDATE sched.appointments SET status = 'cancelled', cancel_reason = btrim(p_reason)
              WHERE tenant_id = a.tenant_id AND (id = a.id OR (p_following AND series_id = a.series_id AND starts_at > a.starts_at)) AND status IN ('booked', 'confirmed') RETURNING * LOOP
        PERFORM core.appointment_event(x, 'cancelled');
        PERFORM core.recall_reopen(x.id);
        IF x.id = a.id THEN PERFORM core.appointment_mail(x, 'cancelled'); END IF;
        n := n + 1;
    END LOOP;
    RETURN n;
END $$;

CREATE OR REPLACE FUNCTION app.appointment_no_show(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a sched.appointments%ROWTYPE := core.appointment_take(p_id, ARRAY['booked', 'confirmed']);
BEGIN
    IF a.starts_at > now() THEN RAISE EXCEPTION 'The appointment has not started yet' USING ERRCODE = 'RC422', HINT = 'too_early'; END IF;
    UPDATE sched.appointments SET status = 'no_show' WHERE tenant_id = a.tenant_id AND id = a.id RETURNING * INTO a;
    PERFORM core.appointment_event(a, 'no_show');
    PERFORM core.recall_reopen(a.id);
END $$;

-- The patient is here: a token, and a place in the queue. Also someone late who was already
-- marked as not come; their time may be gone, so they do not claim it back.
CREATE OR REPLACE FUNCTION app.appointment_check_in(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a sched.appointments%ROWTYPE := core.appointment_take(p_id, ARRAY['booked', 'confirmed', 'no_show']); q sched.queue_tickets%ROWTYPE;
BEGIN
    IF (a.starts_at AT TIME ZONE core.branch_tz(a.branch_id))::date <> core.branch_today(a.branch_id) THEN
        RAISE EXCEPTION 'This appointment is not today. Move it to today first.' USING ERRCODE = 'RC422', HINT = 'not_today';
    END IF;
    UPDATE sched.appointments SET status = 'checked_in', overbooked = overbooked OR a.status = 'no_show' WHERE tenant_id = a.tenant_id AND id = a.id RETURNING * INTO a;
    PERFORM core.appointment_event(a, 'checked_in');
    q := core.ticket_add(a.branch_id, a.patient_id, a.practitioner_id, a.service_id, a.id, a.note, NULL);
    RETURN core.ticket_line(q);
END $$;

-- ---- Queue ----------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.walk_in_create(p_key uuid, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_branch uuid := (p_data ->> 'branchId')::uuid; v_practitioner uuid := (p_data ->> 'practitionerId')::uuid; v_service uuid := (p_data ->> 'serviceId')::uuid; q sched.queue_tickets%ROWTYPE;
BEGIN
    PERFORM core.assert_scheduling(v_branch, true);
    PERFORM pg_advisory_xact_lock(hashtextextended(p_key::text, 0));
    SELECT * INTO q FROM sched.queue_tickets WHERE tenant_id = core.current_tenant() AND idempotency_key = p_key;
    IF FOUND THEN RETURN core.ticket_line(q); END IF;
    PERFORM core.assert_patient_bookable((p_data ->> 'patientId')::uuid);
    IF v_practitioner IS NOT NULL THEN PERFORM core.assert_offers(v_branch, v_practitioner, v_service);
    ELSIF v_service IS NOT NULL AND NOT EXISTS (SELECT 1 FROM clinic.services WHERE tenant_id = core.current_tenant() AND id = v_service AND archived_at IS NULL) THEN PERFORM core.raise_stale(false, 'service'); END IF;
    IF EXISTS (SELECT 1 FROM sched.queue_tickets WHERE tenant_id = core.current_tenant() AND branch_id = v_branch AND day = core.branch_today(v_branch) AND patient_id = (p_data ->> 'patientId')::uuid
                AND status IN ('waiting', 'called', 'skipped', 'in_consultation')) THEN
        RAISE EXCEPTION 'This patient is already in the queue' USING ERRCODE = 'RC409', HINT = 'already_waiting';
    END IF;
    q := core.ticket_add(v_branch, (p_data ->> 'patientId')::uuid, v_practitioner, v_service, NULL, p_data ->> 'note', p_key);
    RETURN core.ticket_line(q);
END $$;

-- Today's queue of the branch.
CREATE OR REPLACE FUNCTION app.queue_get(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_scheduling(p_branch, false);
    RETURN jsonb_build_object('me', core.my_practitioner(), 'now', now(),
        'practitioners', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l ->> 'id', 'name', concat_ws(' ', l ->> 'title', l ->> 'fullName'))), '[]') FROM jsonb_array_elements(app.practitioner_list()) l WHERE l -> 'branchIds' ? p_branch::text),
        'tickets', (SELECT coalesce(jsonb_agg(core.ticket_line(q) ORDER BY q.number), '[]') FROM sched.queue_tickets q
                     WHERE q.tenant_id = core.current_tenant() AND q.branch_id = p_branch AND q.day = core.branch_today(p_branch) AND q.status <> 'undone'));
END $$;

-- The lowest number waiting for this person, or for anyone. Two people calling at once get two patients.
CREATE OR REPLACE FUNCTION app.queue_call_next(p_branch uuid, p_practitioner uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE q sched.queue_tickets%ROWTYPE;
BEGIN
    PERFORM core.assert_scheduling(p_branch, true);
    PERFORM core.assert_offers(p_branch, p_practitioner, NULL);
    SELECT * INTO q FROM sched.queue_tickets WHERE tenant_id = core.current_tenant() AND branch_id = p_branch AND day = core.branch_today(p_branch) AND status = 'waiting'
       AND (practitioner_id = p_practitioner OR practitioner_id IS NULL) ORDER BY number LIMIT 1 FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN RETURN NULL; END IF;
    UPDATE sched.queue_tickets SET status = 'called', called_at = now(), practitioner_id = p_practitioner WHERE tenant_id = q.tenant_id AND id = q.id RETURNING * INTO q;
    PERFORM core.audit('queue.call', 'queue_ticket', q.id, '{}', p_branch);
    PERFORM core.emit('queue.changed', jsonb_build_object('id', q.id, 'status', q.status), p_branch);
    RETURN core.ticket_line(q);
END $$;

-- call, skip (did not answer), return (is back), start, done, leave (went home), undo (added by
-- mistake). An appointment follows its ticket.
CREATE OR REPLACE FUNCTION app.queue_update(p_id uuid, p_action text, p_practitioner uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE q sched.queue_tickets%ROWTYPE; a sched.appointments%ROWTYPE; v_practitioner uuid;
BEGIN
    SELECT * INTO q FROM sched.queue_tickets WHERE tenant_id = core.current_tenant() AND id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM core.assert_permission('appointment.manage'); PERFORM core.raise_stale(false, 'ticket'); END IF;
    PERFORM core.assert_scheduling(q.branch_id, true);
    IF NOT coalesce(CASE p_action WHEN 'call' THEN q.status IN ('waiting', 'called') WHEN 'skip' THEN q.status IN ('waiting', 'called') WHEN 'return' THEN q.status = 'skipped' WHEN 'start' THEN q.status IN ('waiting', 'called')
                         WHEN 'done' THEN q.status = 'in_consultation' WHEN 'leave' THEN q.status IN ('waiting', 'called', 'skipped') WHEN 'undo' THEN q.status IN ('waiting', 'called', 'skipped') END, false) THEN
        RAISE EXCEPTION 'The queue has changed. Look at it again.' USING ERRCODE = 'RC409', HINT = 'status_changed';
    END IF;
    v_practitioner := coalesce(p_practitioner, q.practitioner_id, CASE WHEN p_action IN ('call', 'start') THEN core.my_practitioner() END);
    IF v_practitioner IS DISTINCT FROM q.practitioner_id THEN PERFORM core.assert_offers(q.branch_id, v_practitioner, NULL); END IF;
    IF p_action = 'start' AND v_practitioner IS NULL THEN RAISE EXCEPTION 'Choose who sees the patient' USING ERRCODE = 'RC422', HINT = 'practitioner_required'; END IF;
    UPDATE sched.queue_tickets SET practitioner_id = v_practitioner,
           status = CASE p_action WHEN 'call' THEN 'called' WHEN 'skip' THEN 'skipped' WHEN 'return' THEN 'waiting' WHEN 'start' THEN 'in_consultation' WHEN 'done' THEN 'done' WHEN 'leave' THEN 'left' ELSE 'undone' END,
           called_at = CASE WHEN p_action = 'call' THEN now() ELSE called_at END, started_at = CASE WHEN p_action = 'start' THEN now() ELSE started_at END,
           ended_at = CASE WHEN p_action IN ('done', 'leave') THEN now() ELSE ended_at END
     WHERE tenant_id = q.tenant_id AND id = q.id RETURNING * INTO q;
    IF q.appointment_id IS NOT NULL AND p_action IN ('start', 'done', 'leave', 'undo') THEN
        UPDATE sched.appointments SET status = CASE p_action WHEN 'start' THEN 'in_consultation' WHEN 'done' THEN 'completed' WHEN 'leave' THEN 'cancelled' ELSE 'booked' END,
               cancel_reason = CASE WHEN p_action = 'leave' THEN 'Left before being seen' END
         WHERE tenant_id = q.tenant_id AND id = q.appointment_id RETURNING * INTO a;
        PERFORM core.appointment_event(a, CASE p_action WHEN 'start' THEN 'started' WHEN 'done' THEN 'completed' WHEN 'leave' THEN 'left' ELSE 'check_in_undone' END);
        IF p_action = 'leave' THEN PERFORM core.recall_reopen(a.id); END IF;
    END IF;
    PERFORM core.audit('queue.' || p_action, 'queue_ticket', q.id, '{}', q.branch_id);
    PERFORM core.emit('queue.changed', jsonb_build_object('id', q.id, 'status', q.status), q.branch_id);
    RETURN core.ticket_line(q);
END $$;

-- ---- Reminding by phone, recalls ------------------------------------------------------------------

-- Not confirmed, soon, and no message can do it: no address and no WhatsApp, or it did not arrive by any way (AP-8).
CREATE OR REPLACE FUNCTION app.reminder_list(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_hours int;
BEGIN
    PERFORM core.assert_scheduling(p_branch, false);
    SELECT coalesce(max(x::int), 0) + 24 INTO v_hours FROM jsonb_array_elements_text(core.tenant_settings(core.current_tenant()) #> '{booking,reminderHours}') x;
    RETURN (SELECT coalesce(jsonb_agg(core.appointment_line(a) || jsonb_build_object('emailFailed', f.failed,
                        'calls', (SELECT count(*) FROM sched.appointment_events e WHERE e.tenant_id = a.tenant_id AND e.appointment_id = a.id AND e.kind = 'no_answer')) ORDER BY a.starts_at), '[]')
              FROM sched.appointments a JOIN patient.patients p ON p.tenant_id = a.tenant_id AND p.id = a.patient_id
              CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM core.notifications n WHERE n.tenant_id = a.tenant_id AND n.appointment_id = a.id AND n.status = 'failed'
                                     AND NOT EXISTS (SELECT 1 FROM core.notifications o WHERE o.tenant_id = n.tenant_id AND o.appointment_id = n.appointment_id AND o.kind = n.kind AND o.starts_at = n.starts_at AND o.status = 'sent')) AS failed) f
             WHERE a.tenant_id = core.current_tenant() AND a.branch_id = p_branch AND a.status = 'booked' AND a.starts_at > now() AND a.starts_at < now() + make_interval(hours => v_hours)
               AND (f.failed OR (p.email IS NULL AND NOT EXISTS (SELECT 1 FROM core.reach(a.tenant_id, 'reminder', NULL, p.wants_whatsapp)))));
END $$;

CREATE OR REPLACE FUNCTION app.reminder_no_answer(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a sched.appointments%ROWTYPE := core.appointment_take(p_id, ARRAY['booked']);
BEGIN
    PERFORM core.appointment_event(a, 'no_answer');
END $$;

-- p_id NULL: plans one. Afterwards only the reason, the day and the status change.
CREATE OR REPLACE FUNCTION app.recall_save(p_id uuid, p_version int, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE r sched.recalls%ROWTYPE; v_t uuid := core.current_tenant();
BEGIN
    IF p_id IS NULL THEN
        PERFORM core.assert_scheduling((p_data ->> 'branchId')::uuid, true);
        PERFORM core.assert_patient_bookable((p_data ->> 'patientId')::uuid);
        IF p_data ->> 'practitionerId' IS NOT NULL THEN PERFORM core.assert_offers((p_data ->> 'branchId')::uuid, (p_data ->> 'practitionerId')::uuid, NULL); END IF;
        INSERT INTO sched.recalls (tenant_id, branch_id, patient_id, practitioner_id, reason, due_on, created_by)
        VALUES (v_t, (p_data ->> 'branchId')::uuid, (p_data ->> 'patientId')::uuid, (p_data ->> 'practitionerId')::uuid, btrim(p_data ->> 'reason'), (p_data ->> 'dueOn')::date, core.current_user_id()) RETURNING * INTO r;
    ELSE
        SELECT * INTO r FROM sched.recalls WHERE tenant_id = v_t AND id = p_id AND status IN ('due', 'contacted') FOR UPDATE;
        IF NOT FOUND THEN PERFORM core.assert_permission('appointment.manage'); PERFORM core.raise_stale(false, 'recall'); END IF;
        PERFORM core.assert_scheduling(r.branch_id, true);
        IF r.version <> p_version THEN PERFORM core.raise_stale(true, 'recall'); END IF;
        IF p_data ->> 'status' NOT IN ('due', 'contacted', 'dismissed') THEN RAISE EXCEPTION 'Unknown status' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF; -- booked comes from booking
        UPDATE sched.recalls SET reason = btrim(p_data ->> 'reason'), due_on = (p_data ->> 'dueOn')::date, status = p_data ->> 'status' WHERE tenant_id = v_t AND id = p_id RETURNING * INTO r;
    END IF;
    PERFORM core.audit('recall.saved', 'recall', r.id, jsonb_build_object('dueOn', r.due_on, 'status', r.status), r.branch_id);
    RETURN jsonb_build_object('id', r.id, 'version', r.version);
END $$;

-- Who to call in: due now or within the given days. One page of 25, and how many there are.
DROP FUNCTION IF EXISTS app.recall_list(uuid, int); -- it had no pages before
CREATE OR REPLACE FUNCTION app.recall_list(p_branch uuid, p_days int, p_offset int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_scheduling(p_branch, false);
    RETURN (WITH hit AS (SELECT q.tenant_id, q.id, q.due_on FROM sched.recalls q JOIN patient.patients p ON p.tenant_id = q.tenant_id AND p.id = q.patient_id
                          WHERE q.tenant_id = core.current_tenant() AND q.branch_id = p_branch AND q.status IN ('due', 'contacted') AND p.status <> 'deceased' AND q.due_on <= core.branch_today(p_branch) + least(greatest(p_days, 0), 366))
            SELECT jsonb_build_object('total', (SELECT count(*) FROM hit), 'rows', coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'version', r.version, 'patient', core.patient_line(p), 'reason', CASE WHEN NOT p.restricted THEN r.reason END, 'dueOn', r.due_on,
                        'overdue', r.due_on < core.branch_today(p_branch), 'status', r.status,
                        'emailedOn', (SELECT (max(n.finished_at) AT TIME ZONE core.branch_tz(p_branch))::date FROM core.notifications n WHERE n.tenant_id = r.tenant_id AND n.recall_id = r.id AND n.status = 'sent'),
                        -- Whoever booked by themselves needs no call.
                        'nextVisit', (SELECT (min(a.starts_at) AT TIME ZONE core.branch_tz(p_branch))::date FROM sched.appointments a WHERE a.tenant_id = r.tenant_id AND a.patient_id = r.patient_id AND a.starts_at > now() AND a.status IN ('booked', 'confirmed')), 'practitioner', core.practitioner_name(r.practitioner_id)) ORDER BY r.due_on, r.id), '[]'))
              FROM (SELECT * FROM hit ORDER BY due_on, id LIMIT 25 OFFSET p_offset) x
              JOIN sched.recalls r ON r.tenant_id = x.tenant_id AND r.id = x.id JOIN patient.patients p ON p.tenant_id = r.tenant_id AND p.id = r.patient_id);
END $$;

-- ---- The day at a glance ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.dashboard_get(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_day date; v_from timestamptz; v_to timestamptz;
BEGIN
    PERFORM core.assert_scheduling(p_branch, false);
    v_day := core.branch_today(p_branch);
    v_from := v_day::timestamp AT TIME ZONE core.branch_tz(p_branch); v_to := (v_day + 1)::timestamp AT TIME ZONE core.branch_tz(p_branch);
    RETURN jsonb_build_object(
        'day', v_day, 'me', core.my_practitioner(),
        'waiting', (SELECT count(*) FROM sched.queue_tickets WHERE tenant_id = v_t AND branch_id = p_branch AND day = v_day AND status IN ('waiting', 'called', 'skipped')),
        'toRemind', jsonb_array_length(app.reminder_list(p_branch)), 'recallsDue', (app.recall_list(p_branch, 0, 0) -> 'total'))
      || (SELECT jsonb_build_object('total', count(*) FILTER (WHERE status <> 'cancelled'), 'arrived', count(*) FILTER (WHERE status IN ('checked_in', 'in_consultation', 'completed')),
                                    'unconfirmed', count(*) FILTER (WHERE status = 'booked'), 'noShow', count(*) FILTER (WHERE status = 'no_show'))
            FROM sched.appointments WHERE tenant_id = v_t AND branch_id = p_branch AND starts_at >= v_from AND starts_at < v_to AND patient_id IS NOT NULL)
      || jsonb_build_object('next', (SELECT coalesce(jsonb_agg(core.appointment_line(a) ORDER BY a.starts_at), '[]')
            FROM (SELECT * FROM sched.appointments WHERE tenant_id = v_t AND branch_id = p_branch AND starts_at >= v_from AND starts_at < v_to AND status IN ('booked', 'confirmed') ORDER BY starts_at LIMIT 8) x
            JOIN sched.appointments a ON a.tenant_id = x.tenant_id AND a.id = x.id));
END $$;

COMMIT;
