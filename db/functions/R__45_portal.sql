-- =============================================================================
-- Patient portal (docs 5): the public page of a clinic, times and holds, signing in with a
-- code, what a patient sees and does, and what staff do about it.
--   * sys.public_* and sys.portal_*: before sign-in. The clinic comes from its public address,
--     and only auth.portal_enter turns that into a context. The portal must be open.
--   * portal.*: the account comes from the verified token. A patient id is accepted only
--     through core.assert_patient_link (docs 5.8).
-- Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

-- ---- Checks -------------------------------------------------------------------------------------

-- The clinic behind a public address, for this transaction only. In schema auth, so no clinic
-- or portal function can ever call it.
CREATE OR REPLACE FUNCTION auth.portal_enter(p_slug text, p_write boolean) RETURNS uuid
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_id uuid; v_status text;
BEGIN
    SELECT id, status INTO v_id, v_status FROM core.tenants WHERE slug = p_slug;
    IF v_id IS NULL OR NOT core.portal_is_open(v_id) THEN
        RAISE EXCEPTION 'Online booking is not open here. Please contact the clinic.' USING ERRCODE = 'RC404', HINT = 'portal_closed';
    END IF;
    IF p_write AND v_status = 'read_only' THEN
        RAISE EXCEPTION 'Online booking is not possible at the moment. Please call the clinic.' USING ERRCODE = 'RC403', HINT = 'tenant_read_only';
    END IF;
    PERFORM set_config('app.tenant_id', v_id::text, true);
    RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION core.portal_setting(p_key text) RETURNS text
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT core.tenant_settings(core.current_tenant()) -> 'portal' ->> p_key $$;

CREATE OR REPLACE FUNCTION core.assert_portal(p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_write THEN PERFORM core.assert_tenant_writable(); ELSE PERFORM core.assert_tenant_readable(); END IF;
    IF NOT core.portal_is_open(core.current_tenant()) THEN
        RAISE EXCEPTION 'The clinic has closed its online portal. Please contact the clinic.' USING ERRCODE = 'RC403', HINT = 'portal_closed';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM patient.portal_accounts WHERE tenant_id = core.current_tenant() AND id = core.current_account()) THEN
        RAISE EXCEPTION 'Please sign in' USING ERRCODE = 'RC401', HINT = 'session_ended';
    END IF;
END $$;

-- A child who is old enough speaks for themselves (docs 5.6).
CREATE OR REPLACE FUNCTION core.portal_grown_up(l patient.portal_links) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT l.relation = 'child' AND coalesce((SELECT p.birth_date + make_interval(years => core.portal_setting('guardianAge')::int) <= now()
                                               FROM patient.patients p WHERE p.tenant_id = l.tenant_id AND p.id = l.patient_id), false)
$$;

-- The records the signed-in account may use.
CREATE OR REPLACE FUNCTION core.portal_links() RETURNS SETOF patient.portal_links
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT l FROM patient.portal_links l
     WHERE l.tenant_id = core.current_tenant() AND l.account_id = core.current_account() AND l.ended_at IS NULL AND NOT core.portal_grown_up(l)
$$;

-- p_record: also what is in the record, not just the appointments.
CREATE OR REPLACE FUNCTION core.assert_patient_link(p_patient uuid, p_record boolean) RETURNS patient.portal_links
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE l patient.portal_links%ROWTYPE;
BEGIN
    SELECT * INTO l FROM core.portal_links() x WHERE x.patient_id = p_patient;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'record'); END IF;
    IF p_record AND l.verified_at IS NULL THEN
        RAISE EXCEPTION 'The clinic opens this record when it has confirmed that you may see it, usually at the next visit.' USING ERRCODE = 'RC403', HINT = 'link_unverified';
    END IF;
    RETURN l;
END $$;

-- Prescriptions and documents ask for a code again after half an hour. The time is in the token.
CREATE OR REPLACE FUNCTION core.assert_fresh_code() RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF coalesce(nullif(current_setting('app.code_at', true), '')::timestamptz, '-infinity') < now() - interval '30 minutes' THEN
        RAISE EXCEPTION 'Enter a new code from your email to open this' USING ERRCODE = 'RC403', HINT = 'code_needed';
    END IF;
END $$;

-- ---- Times (docs 5.4): the same calculation as the staff calendar, with the clinic's rules for patients ----

CREATE OR REPLACE FUNCTION core.portal_bookable(p_branch uuid, p_service uuid) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT core.has_feature('appointments')
       AND EXISTS (SELECT 1 FROM core.branches WHERE tenant_id = core.current_tenant() AND id = p_branch AND archived_at IS NULL AND portal_open)
       AND EXISTS (SELECT 1 FROM clinic.services WHERE tenant_id = core.current_tenant() AND id = p_service AND archived_at IS NULL AND portal_bookable)
$$;

CREATE OR REPLACE FUNCTION core.portal_slots(p_branch uuid, p_service uuid, p_practitioner uuid, p_from date, p_to date, p_except uuid)
RETURNS TABLE (practitioner_id uuid, room_id uuid, starts_at timestamptz)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT s.practitioner_id, s.room_id, s.starts_at
      FROM core.free_slots(p_branch, p_service, p_practitioner, p_from, p_to, (core.tenant_settings(core.current_tenant()) #>> '{booking,slotMinutes}')::int, p_except) s
      JOIN clinic.practitioners p ON p.tenant_id = core.current_tenant() AND p.id = s.practitioner_id AND p.portal_visible
      JOIN core.users u ON u.tenant_id = p.tenant_id AND u.id = p.user_id AND u.status <> 'disabled' AND u.archived_at IS NULL
     WHERE s.starts_at >= now() + make_interval(hours => core.portal_setting('noticeHours')::int)
       AND (s.starts_at AT TIME ZONE core.branch_tz(p_branch))::date <= core.branch_today(p_branch) + core.portal_setting('daysAhead')::int
$$;

-- Only times, never who has how many patients.
CREATE OR REPLACE FUNCTION core.portal_times(p_branch uuid, p_service uuid, p_practitioner uuid, p_from date, p_days int, p_except uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_tz text := core.branch_tz(p_branch); v_today date := core.branch_today(p_branch); v_last date := v_today + core.portal_setting('daysAhead')::int;
    v_from date := greatest(coalesce(p_from, v_today), v_today); v_to date := least(v_from + least(greatest(p_days, 1), 14) - 1, v_last); v_days jsonb; v_next date;
BEGIN
    SELECT coalesce(jsonb_agg(jsonb_build_object('day', d.day::date, 'times', coalesce(t.times, '[]')) ORDER BY d.day), '[]') INTO v_days
      FROM generate_series(v_from, v_to, interval '1 day') d (day)
      LEFT JOIN (SELECT (x.at)::date AS day, jsonb_agg(to_char(x.at, 'HH24:MI') ORDER BY x.at) AS times
                   FROM (SELECT DISTINCT s.starts_at AT TIME ZONE v_tz AS at FROM core.portal_slots(p_branch, p_service, p_practitioner, v_from, v_to, p_except) s) x GROUP BY 1) t ON t.day = d.day::date;
    IF v_to < v_last AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_days) x WHERE x -> 'times' <> '[]') THEN
        SELECT min((s.starts_at AT TIME ZONE v_tz)::date) INTO v_next FROM core.portal_slots(p_branch, p_service, p_practitioner, greatest(v_to + 1, v_today), v_last, p_except) s;
    END IF;
    RETURN jsonb_build_object('timezone', v_tz, 'today', v_today, 'last', v_last, 'days', v_days, 'next', v_next);
END $$;

-- Who will see the patient at this time. "Anyone": whoever has the fewest appointments that day.
CREATE OR REPLACE FUNCTION core.portal_pick(p_branch uuid, p_service uuid, p_practitioner uuid, p_start timestamptz, p_except uuid, OUT practitioner_id uuid, OUT room_id uuid)
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_day date := (p_start AT TIME ZONE core.branch_tz(p_branch))::date;
BEGIN
    SELECT s.practitioner_id, s.room_id INTO practitioner_id, room_id FROM core.portal_slots(p_branch, p_service, p_practitioner, v_day, v_day, p_except) s
     WHERE s.starts_at = p_start
     ORDER BY (SELECT count(*) FROM sched.appointments a WHERE a.tenant_id = core.current_tenant() AND a.practitioner_id = s.practitioner_id AND core.appointment_holds_time(a.status)
                  AND a.starts_at >= p_start - interval '12 hours' AND a.starts_at < p_start + interval '12 hours'), s.practitioner_id LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'That time was just taken. Choose another time.' USING ERRCODE = 'RC409', HINT = 'slot_taken'; END IF;
END $$;

-- ---- What a patient may read ----------------------------------------------------------------------

-- Changes stop some hours before the visit. A request that nobody has answered can always be withdrawn.
CREATE OR REPLACE FUNCTION core.portal_can_change(a sched.appointments) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT a.status IN ('booked', 'confirmed') AND a.starts_at > now() AND (a.needs_approval OR a.starts_at > now() + make_interval(hours => core.portal_setting('cancelHours')::int)) $$;

CREATE OR REPLACE FUNCTION core.portal_appointment(a sched.appointments) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', a.id, 'version', a.version, 'patientId', a.patient_id, 'patient', p.full_name, 'branchId', b.id, 'branch', b.name, 'address', b.address,
        'phone', coalesce(b.phone, core.tenant_settings(a.tenant_id) #>> '{profile,phone}'), 'timezone', b.timezone, 'serviceId', a.service_id, 'service', s.name,
        'practitionerId', a.practitioner_id, 'practitioner', core.practitioner_name(a.practitioner_id),
        'day', (a.starts_at AT TIME ZONE b.timezone)::date, 'from', to_char(a.starts_at AT TIME ZONE b.timezone, 'HH24:MI'), 'to', to_char(a.ends_at AT TIME ZONE b.timezone, 'HH24:MI'),
        'startsAt', a.starts_at, 'endsAt', a.ends_at, 'status', a.status, 'needsApproval', a.needs_approval AND a.status = 'booked', 'upcoming', a.status IN ('booked', 'confirmed') AND a.starts_at > now(),
        'canCancel', core.portal_can_change(a), 'canMove', core.portal_can_change(a) AND core.portal_bookable(a.branch_id, a.service_id))
      FROM core.branches b, clinic.services s, patient.patients p WHERE b.id = a.branch_id AND s.tenant_id = a.tenant_id AND s.id = a.service_id AND p.tenant_id = a.tenant_id AND p.id = a.patient_id
$$;

-- After a visit that took place, for half a year.
CREATE OR REPLACE FUNCTION core.reviewable(a sched.appointments) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT a.status = 'completed' AND a.ends_at > now() - interval '180 days' $$;

-- What the website says instead of a name: "Maria L." with the patient's yes, or nothing.
CREATE OR REPLACE FUNCTION core.review_name(p_name text, p_show boolean) RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE WHEN p_show THEN split_part(btrim(p_name), ' ', 1) || coalesce(' ' || upper(left(nullif(split_part(btrim(p_name), ' ', -1), split_part(btrim(p_name), ' ', 1)), 1)) || '.', '') END $$;

-- What everybody may read on the website: only what the clinic allowed, and never which treatment it was.
CREATE OR REPLACE FUNCTION core.reviews_shown(p_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('count', count(*), 'average', round(avg(r.stars), 1), 'items', (
               SELECT coalesce(jsonb_agg(jsonb_build_object('name', core.review_name(p.full_name, x.show_name), 'stars', x.stars, 'comment', x.comment, 'reply', x.reply, 'month', to_char(x.created_at, 'YYYY-MM')) ORDER BY x.id DESC), '[]')
                 FROM (SELECT * FROM patient.reviews WHERE tenant_id = p_tenant AND status = 'published' AND comment IS NOT NULL ORDER BY id DESC LIMIT 12) x JOIN patient.patients p ON p.tenant_id = p_tenant AND p.id = x.patient_id))
      FROM patient.reviews r WHERE r.tenant_id = p_tenant AND r.status = 'published'
$$;

-- The answers to the clinic's own questions ({"question id": "text"}), as they are kept: in the words of today. Unknown ones are left out.
CREATE OR REPLACE FUNCTION core.booking_answers(p_answers jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE q jsonb; v text; r jsonb := '[]';
BEGIN
    FOR q IN SELECT x FROM jsonb_array_elements(core.tenant_settings(core.current_tenant()) #> '{questions,steps}') s, jsonb_array_elements(s -> 'questions') x LOOP
        v := nullif(btrim(p_answers ->> (q ->> 'id')), '');
        IF (v IS NULL AND (q ->> 'required')::boolean) OR (v IS NOT NULL AND q ->> 'kind' = 'choice' AND NOT q -> 'options' ? v) OR length(v) > 1000 THEN
            RAISE EXCEPTION 'The questions have changed. Please look at them again.' USING ERRCODE = 'RC422', HINT = 'questions_changed';
        END IF;
        IF v IS NOT NULL THEN r := r || jsonb_build_object('question', q ->> 'label', 'answer', v); END IF;
    END LOOP;
    RETURN r;
END $$;

-- Locks an appointment that the account may change.
CREATE OR REPLACE FUNCTION core.portal_take(p_id uuid) RETURNS sched.appointments
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a sched.appointments%ROWTYPE;
BEGIN
    SELECT * INTO a FROM sched.appointments WHERE tenant_id = core.current_tenant() AND id = p_id AND patient_id IN (SELECT patient_id FROM core.portal_links()) FOR UPDATE;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'appointment'); END IF;
    RETURN a;
END $$;

CREATE OR REPLACE FUNCTION core.assert_portal_can_change(a sched.appointments) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF a.status NOT IN ('booked', 'confirmed') OR a.starts_at <= now() THEN RAISE EXCEPTION 'This appointment has changed. Look at it again.' USING ERRCODE = 'RC409', HINT = 'status_changed'; END IF;
    IF NOT core.portal_can_change(a) THEN
        RAISE EXCEPTION 'Changes are possible online until % hours before the visit. Please call the clinic.', core.portal_setting('cancelHours') USING ERRCODE = 'RC422', HINT = 'too_late';
    END IF;
END $$;

CREATE OR REPLACE FUNCTION core.assert_daily_limit(p_patient uuid, p_branch uuid, p_start timestamptz, p_except uuid) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_tz text := core.branch_tz(p_branch); v_day date := (p_start AT TIME ZONE v_tz)::date;
BEGIN
    IF (SELECT count(*) FROM sched.appointments WHERE tenant_id = core.current_tenant() AND patient_id = p_patient AND core.appointment_holds_time(status) AND id IS DISTINCT FROM p_except
           AND starts_at >= v_day::timestamp AT TIME ZONE v_tz AND starts_at < (v_day + 1)::timestamp AT TIME ZONE v_tz) >= core.portal_setting('dailyLimit')::int THEN
        RAISE EXCEPTION 'There is already an appointment on this day. Choose another day, or call the clinic.' USING ERRCODE = 'RC422', HINT = 'daily_limit';
    END IF;
END $$;

-- What a patient reads of a prescription: not why a warning was set aside.
-- The appointment that a prescription or file belongs to: the one its consultation came from; without one, the patient's only appointment of that day.
CREATE OR REPLACE FUNCTION core.portal_visit_of(p_patient uuid, p_encounter uuid, p_day date) RETURNS uuid
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce(
        (SELECT q.appointment_id FROM emr.encounters e JOIN sched.queue_tickets q ON q.tenant_id = e.tenant_id AND q.id = e.ticket_id WHERE e.tenant_id = core.current_tenant() AND e.id = p_encounter),
        (SELECT (array_agg(a.id))[1] FROM sched.appointments a JOIN core.branches b ON b.tenant_id = a.tenant_id AND b.id = a.branch_id
          WHERE a.tenant_id = core.current_tenant() AND a.patient_id = p_patient AND a.status NOT IN ('held', 'cancelled', 'no_show')
            AND (a.starts_at AT TIME ZONE b.timezone)::date = coalesce((SELECT (e.visit_at AT TIME ZONE x.timezone)::date FROM emr.encounters e JOIN core.branches x ON x.tenant_id = e.tenant_id AND x.id = e.branch_id
                                                                         WHERE e.tenant_id = a.tenant_id AND e.id = p_encounter), p_day)
         HAVING count(*) = 1))
$$;

CREATE OR REPLACE FUNCTION core.portal_prescription(r emr.prescriptions) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', r.id, 'number', x.l ->> 'number', 'status', x.l ->> 'status', 'day', x.l ->> 'day', 'validUntil', x.l ->> 'validUntil', 'note', x.l ->> 'note', 'practitioner', x.l ->> 'practitioner',
        'appointmentId', core.portal_visit_of(r.patient_id, r.encounter_id, (x.l ->> 'day')::date),
        'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', i -> 'name', 'dose', i -> 'dose', 'route', i -> 'route', 'frequency', i -> 'frequency', 'durationDays', i -> 'durationDays', 'quantity', i -> 'quantity', 'instructions', i -> 'instructions') ORDER BY n), '[]')
                    FROM jsonb_array_elements(x.l -> 'items') WITH ORDINALITY AS e (i, n)))
      FROM (SELECT core.prescription_line(r) AS l) x
$$;

-- ---- Before signing in -----------------------------------------------------------------------------

-- Everything the public page shows, and nothing the clinic has not made public. NULL: no portal here.
CREATE OR REPLACE FUNCTION sys.public_clinic_get(p_slug text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid; v jsonb;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM core.tenants t WHERE t.slug = p_slug AND core.portal_is_open(t.id)) THEN RETURN NULL; END IF;
    v_t := auth.portal_enter(p_slug, false);
    v := core.tenant_settings(v_t);
    RETURN (
        WITH people AS (
            SELECT p.*, u.full_name FROM clinic.practitioners p JOIN core.users u ON u.tenant_id = p.tenant_id AND u.id = p.user_id
             WHERE p.tenant_id = v_t AND p.archived_at IS NULL AND p.portal_visible AND u.status <> 'disabled' AND u.archived_at IS NULL),
        offers AS (
            SELECT s.id, s.name, c.name AS category, s.duration_min, s.price, x.practitioner_id FROM clinic.services s JOIN clinic.service_categories c ON c.tenant_id = v_t AND c.id = s.category_id
              JOIN clinic.practitioner_services x ON x.tenant_id = v_t AND x.service_id = s.id JOIN people p ON p.id = x.practitioner_id
             WHERE s.tenant_id = v_t AND s.archived_at IS NULL AND s.portal_bookable)
        SELECT jsonb_build_object('slug', t.slug, 'name', t.name, 'theme', t.theme, 'currency', t.currency, 'hasLogo', t.logo_file_id IS NOT NULL, 'phone', v #>> '{profile,phone}', 'email', v #>> '{profile,email}', 'website', v #>> '{profile,website}',
            'booking', core.has_feature('appointments') AND t.status <> 'read_only' AND EXISTS (SELECT 1 FROM offers),
            'approval', v #> '{portal,approval}', 'cancelHours', v #> '{portal,cancelHours}', 'policy', v #>> '{portal,policy}', 'site', core.site_of(v_t), 'reviews', core.reviews_shown(v_t), 'questions', v -> 'questions',
            'branches', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'address', b.address, 'phone', b.phone, 'timezone', b.timezone, 'bookable', b.portal_open,
                                'hours', (SELECT coalesce(jsonb_agg(jsonb_build_object('weekday', h.weekday, 'from', to_char(h.opens, 'HH24:MI'), 'to', to_char(h.closes, 'HH24:MI')) ORDER BY h.weekday, h.opens), '[]')
                                            FROM core.branch_hours h WHERE h.tenant_id = v_t AND h.branch_id = b.id),
                                'holidays', (SELECT coalesce(jsonb_agg(jsonb_build_object('day', h.day, 'name', h.name) ORDER BY h.day), '[]') FROM core.branch_holidays h
                                              WHERE h.tenant_id = v_t AND h.branch_id = b.id AND h.day BETWEEN core.branch_today(b.id) AND core.branch_today(b.id) + 30)) ORDER BY lower(b.name)), '[]')
                           FROM core.branches b WHERE b.tenant_id = v_t AND b.archived_at IS NULL),
            'services', (SELECT coalesce(jsonb_agg(to_jsonb(o) ORDER BY lower(o.category), lower(o.name)), '[]')
                           FROM (SELECT id, name, category, duration_min AS "durationMin", CASE WHEN (v #>> '{portal,prices}')::boolean THEN price::text END AS price, jsonb_agg(practitioner_id) AS "practitionerIds"
                                   FROM offers GROUP BY id, name, category, duration_min, offers.price) o),
            'practitioners', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', concat_ws(' ', p.title, p.full_name), 'about', p.about, 'hasPhoto', p.photo_file_id IS NOT NULL,
                                'specialties', (SELECT coalesce(jsonb_agg(y.name ORDER BY y.name), '[]') FROM clinic.practitioner_specialties x JOIN clinic.specialties y ON y.code = x.specialty_code WHERE x.tenant_id = v_t AND x.practitioner_id = p.id),
                                'branchIds', (SELECT coalesce(jsonb_agg(DISTINCT x.branch_id), '[]') FROM clinic.schedules x WHERE x.tenant_id = v_t AND x.practitioner_id = p.id)) ORDER BY lower(p.full_name)), '[]') FROM people p))
          FROM core.tenants t WHERE t.id = v_t);
END $$;

-- The logo, or the photo of somebody who is on the page.
CREATE OR REPLACE FUNCTION sys.public_file_get(p_slug text, p_practitioner uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := auth.portal_enter(p_slug, false); v_file uuid;
BEGIN
    IF p_practitioner IS NULL THEN SELECT logo_file_id INTO v_file FROM core.tenants WHERE id = v_t;
    ELSE SELECT photo_file_id INTO v_file FROM clinic.practitioners WHERE tenant_id = v_t AND id = p_practitioner AND archived_at IS NULL AND portal_visible; END IF;
    RETURN (SELECT jsonb_build_object('id', id, 'mime', mime, 'tenantId', tenant_id) FROM core.media_files WHERE tenant_id = v_t AND id = v_file);
END $$;

-- A picture that the clinic's website shows now.
CREATE OR REPLACE FUNCTION sys.public_site_picture_get(p_slug text, p_file uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := auth.portal_enter(p_slug, false);
BEGIN
    RETURN (SELECT jsonb_build_object('id', f.id, 'mime', f.mime, 'tenantId', f.tenant_id) FROM core.site_pictures s JOIN core.media_files f ON f.tenant_id = s.tenant_id AND f.id = p_file WHERE s.tenant_id = v_t AND p_file IN (s.file_id, s.poster_id)
               AND strpos((core.tenant_settings(v_t) -> 'site')::text, s.file_id::text) > 0);
END $$;

CREATE OR REPLACE FUNCTION sys.public_availability_get(p_slug text, p_branch uuid, p_service uuid, p_practitioner uuid, p_from date, p_days int) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.portal_enter(p_slug, true);
    IF NOT core.portal_bookable(p_branch, p_service) THEN PERFORM core.raise_stale(false, 'service'); END IF;
    RETURN core.portal_times(p_branch, p_service, p_practitioner, p_from, p_days, NULL);
END $$;

-- Keeps a time for five minutes for whoever has the token (docs 5.3). A visitor has one at a time.
CREATE OR REPLACE FUNCTION sys.portal_hold_place(p_slug text, p_old bytea, p_new bytea, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_t uuid := auth.portal_enter(p_slug, true); v_branch uuid := (p_data ->> 'branchId')::uuid; v_service uuid := (p_data ->> 'serviceId')::uuid; v_start timestamptz;
    s clinic.services%ROWTYPE; v_who record; v_place record; v_id uuid;
BEGIN
    IF NOT core.portal_bookable(v_branch, v_service) THEN PERFORM core.raise_stale(false, 'service'); END IF;
    IF p_old IS NOT NULL THEN UPDATE sched.appointments SET status = 'expired' WHERE tenant_id = v_t AND hold_hash = p_old AND status = 'held'; END IF;
    -- One address cannot fill the calendar. Many patients can share one, so not too strict.
    IF (SELECT count(*) FROM sched.appointments WHERE tenant_id = v_t AND status = 'held' AND hold_expires_at > now() AND hold_ip = core.current_ip()) >= 20 THEN
        RAISE EXCEPTION 'Too many people are booking from this connection. Please try again in a few minutes.' USING ERRCODE = 'RC429', HINT = 'too_many_holds';
    END IF;
    SELECT * INTO STRICT s FROM clinic.services WHERE tenant_id = v_t AND id = v_service;
    v_start := ((p_data ->> 'day')::date + (p_data ->> 'time')::time) AT TIME ZONE core.branch_tz(v_branch);
    SELECT * INTO v_who FROM core.portal_pick(v_branch, v_service, (p_data ->> 'practitionerId')::uuid, v_start, NULL);
    SELECT * INTO v_place FROM core.place_appointment(v_branch, v_who.practitioner_id, v_who.room_id, v_start, s.duration_min, s.buffer_min, false, NULL);
    INSERT INTO sched.appointments (tenant_id, branch_id, practitioner_id, service_id, room_id, starts_at, ends_at, busy, status, source, hold_hash, hold_expires_at, hold_ip)
    VALUES (v_t, v_branch, v_who.practitioner_id, s.id, v_place.room_id, v_start, v_start + make_interval(mins => s.duration_min), tstzrange(v_start, v_start + make_interval(mins => s.duration_min + s.buffer_min)),
            'held', 'portal', p_new, now() + interval '5 minutes', core.current_ip()) RETURNING id INTO v_id;
    PERFORM core.emit('appointment.changed', jsonb_build_object('id', v_id, 'status', 'held'), v_branch);
    RETURN jsonb_build_object('practitionerId', v_who.practitioner_id, 'practitioner', core.practitioner_name(v_who.practitioner_id), 'seconds', 300);
EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'That time was just taken. Choose another time.' USING ERRCODE = 'RC409', HINT = 'slot_taken';
END $$;

CREATE OR REPLACE FUNCTION sys.portal_hold_release(p_slug text, p_hold bytea) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := auth.portal_enter(p_slug, false); a sched.appointments%ROWTYPE;
BEGIN
    UPDATE sched.appointments SET status = 'expired' WHERE tenant_id = v_t AND hold_hash = p_hold AND status = 'held' RETURNING * INTO a;
    IF FOUND THEN PERFORM core.emit('appointment.changed', jsonb_build_object('id', a.id, 'status', a.status), a.branch_id); END IF;
END $$;

-- The same answer for every address, known or not: a code goes out to each (docs 5.5).
CREATE OR REPLACE FUNCTION sys.portal_code_request(p_slug text, p_email text, p_code bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := auth.portal_enter(p_slug, false);
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended(v_t::text || p_email, 0));
    IF EXISTS (SELECT 1 FROM auth.email_codes WHERE tenant_id = v_t AND email = p_email AND created_at > now() - interval '30 seconds') THEN
        RAISE EXCEPTION 'A code is on its way. You can ask for another one after 30 seconds.' USING ERRCODE = 'RC429', HINT = 'code_too_soon';
    END IF;
    IF (SELECT count(*) FROM auth.email_codes WHERE tenant_id = v_t AND email = p_email AND created_at > now() - interval '1 hour') >= 6
       -- Invented addresses can use up what a clinic may send in an hour, but do not keep out the people it knows.
       OR ((SELECT count(*) FROM auth.email_codes WHERE tenant_id = v_t AND created_at > now() - interval '1 hour') >= 500
           AND NOT EXISTS (SELECT 1 FROM patient.portal_accounts WHERE tenant_id = v_t AND email = p_email) AND NOT EXISTS (SELECT 1 FROM patient.patients WHERE tenant_id = v_t AND lower(email) = p_email)) THEN
        RAISE EXCEPTION 'Too many codes were sent. Please try again in an hour, or call the clinic.' USING ERRCODE = 'RC429', HINT = 'too_many_codes';
    END IF;
    -- An earlier code keeps working for its five minutes, or a stranger could cancel it by asking for another.
    INSERT INTO auth.email_codes (tenant_id, email, code_hash, expires_at) VALUES (v_t, p_email, p_code, now() + interval '5 minutes');
    RETURN (SELECT jsonb_build_object('clinic', name, 'tenantId', id) FROM core.tenants WHERE id = v_t);
END $$;

-- Opens a session, and the account at the first time. NULL: wrong, used up or too old.
CREATE OR REPLACE FUNCTION sys.portal_code_verify(p_slug text, p_email text, p_code bytea, p_refresh bytea, p_device text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := auth.portal_enter(p_slug, false); c auth.email_codes%ROWTYPE; v_account uuid; v_login uuid;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended(v_t::text || p_email, 0));
    SELECT * INTO c FROM auth.email_codes WHERE tenant_id = v_t AND email = p_email AND used_at IS NULL AND expires_at > now() AND attempts < 5 AND code_hash = p_code LIMIT 1;
    IF NOT FOUND THEN -- one guess counts for every code that is open
        UPDATE auth.email_codes SET attempts = attempts + 1 WHERE tenant_id = v_t AND email = p_email AND used_at IS NULL AND expires_at > now();
        RETURN NULL;
    END IF;
    UPDATE auth.email_codes SET used_at = now() WHERE tenant_id = v_t AND email = p_email AND used_at IS NULL;
    INSERT INTO patient.portal_accounts (tenant_id, email) VALUES (v_t, p_email) ON CONFLICT (tenant_id, email) DO NOTHING;
    SELECT id INTO STRICT v_account FROM patient.portal_accounts WHERE tenant_id = v_t AND email = p_email;
    INSERT INTO auth.accounts (patient_account_id) VALUES (v_account) ON CONFLICT (patient_account_id) DO NOTHING;
    SELECT id INTO STRICT v_login FROM auth.accounts WHERE patient_account_id = v_account;
    RETURN auth.open_session(v_login, p_refresh, p_device);
END $$;

-- The screen in the waiting room: numbers and rooms, never a name (P-3).
CREATE OR REPLACE FUNCTION sys.queue_screen_get(p_screen bytea) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v jsonb;
BEGIN
    SELECT jsonb_build_object('clinic', t.name, 'branch', b.name, 'time', to_char(now() AT TIME ZONE b.timezone, 'HH24:MI'),
        'called', (SELECT coalesce(jsonb_agg(jsonb_build_object('number', q.number, 'room', q.room) ORDER BY q.called_at DESC), '[]')
                     FROM (SELECT q.number, q.called_at, r.name AS room FROM sched.queue_tickets q LEFT JOIN sched.appointments a ON a.tenant_id = q.tenant_id AND a.id = q.appointment_id LEFT JOIN clinic.rooms r ON r.tenant_id = a.tenant_id AND r.id = a.room_id
                            WHERE q.tenant_id = b.tenant_id AND q.branch_id = b.id AND q.day = l.day AND q.status IN ('called', 'in_consultation') AND q.called_at IS NOT NULL ORDER BY q.called_at DESC LIMIT 5) q),
        'waiting', (SELECT count(*) FROM sched.queue_tickets q WHERE q.tenant_id = b.tenant_id AND q.branch_id = b.id AND q.day = l.day AND q.status = 'waiting')) INTO v
      FROM core.branches b JOIN core.tenants t ON t.id = b.tenant_id CROSS JOIN LATERAL (SELECT (now() AT TIME ZONE b.timezone)::date AS day) l
     WHERE b.screen_hash = p_screen AND b.archived_at IS NULL AND t.status NOT IN ('suspended', 'closed') AND core.tenant_has_feature(t.id, 'appointments');
    IF v IS NULL THEN RAISE EXCEPTION 'This link no longer works. Make a new one on the queue page.' USING ERRCODE = 'RC404', HINT = 'link_expired'; END IF;
    RETURN v;
END $$;

SET LOCAL ROLE rivecore_exec;

-- ---- The account and its people (docs 5.5) ------------------------------------------------------------

CREATE OR REPLACE FUNCTION portal.me_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_portal(false);
    RETURN (SELECT jsonb_build_object('email', a.email, 'fullName', a.full_name, 'phone', a.phone,
        'address', (SELECT p.address FROM patient.portal_links l JOIN patient.patients p ON p.tenant_id = l.tenant_id AND p.id = l.patient_id WHERE l.tenant_id = a.tenant_id AND l.account_id = a.id AND l.relation = 'self' AND l.ended_at IS NULL),
        'wantsReminders', coalesce((SELECT bool_and(p.wants_reminders) FROM core.portal_links() l JOIN patient.patients p ON p.tenant_id = l.tenant_id AND p.id = l.patient_id), true),
        'wantsRecalls', coalesce((SELECT bool_and(p.wants_recalls) FROM core.portal_links() l JOIN patient.patients p ON p.tenant_id = l.tenant_id AND p.id = l.patient_id), true),
        'wantsWhatsapp', coalesce((SELECT bool_and(p.wants_whatsapp) FROM core.portal_links() l JOIN patient.patients p ON p.tenant_id = l.tenant_id AND p.id = l.patient_id), false),
        'whatsapp', core.has_whatsapp(a.tenant_id),
        'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('patientId', p.id, 'fullName', p.full_name, 'birthDate', p.birth_date, 'relation', l.relation, 'verified', l.verified_at IS NOT NULL, 'closed', core.portal_grown_up(l))
                                             ORDER BY l.relation <> 'self', l.id), '[]')
                     FROM patient.portal_links l JOIN patient.patients p ON p.tenant_id = l.tenant_id AND p.id = l.patient_id WHERE l.tenant_id = a.tenant_id AND l.account_id = a.id AND l.ended_at IS NULL))
        FROM patient.portal_accounts a WHERE a.tenant_id = core.current_tenant() AND a.id = core.current_account());
END $$;

-- The account holder, or somebody they book for. An existing record is opened only when email,
-- name and birthday all match exactly one, and only for the account holder: not a child whose record
-- carries the parent's email, and not a record that staff closed for this account. Nobody is told that
-- a similar record exists; staff see it and merge.
CREATE OR REPLACE FUNCTION portal.person_add(p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_t uuid := core.current_tenant(); a patient.portal_accounts%ROWTYPE; v_relation text := p_data ->> 'relation'; v_name text := btrim(p_data ->> 'fullName'); v_birth date := (p_data ->> 'birthDate')::date;
    v_branch uuid := (p_data ->> 'branchId')::uuid; v_found uuid[]; v_id uuid; v_self boolean := p_data ->> 'relation' = 'self'; v_review boolean := false;
BEGIN
    PERFORM core.assert_portal(true);
    SELECT * INTO a FROM patient.portal_accounts WHERE tenant_id = v_t AND id = core.current_account() FOR UPDATE;
    IF v_birth > current_date + 1 THEN RAISE EXCEPTION 'The date of birth is in the future' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
    -- Sent twice: the same person, the same answer.
    SELECT p.id INTO v_id FROM patient.portal_links l JOIN patient.patients p ON p.tenant_id = v_t AND p.id = l.patient_id
     WHERE l.tenant_id = v_t AND l.account_id = a.id AND l.ended_at IS NULL AND lower(p.full_name) = lower(v_name) AND p.birth_date = v_birth;
    IF FOUND THEN RETURN v_id; END IF;
    IF v_self AND EXISTS (SELECT 1 FROM patient.portal_links WHERE tenant_id = v_t AND account_id = a.id AND ended_at IS NULL AND relation = 'self') THEN
        RAISE EXCEPTION 'Your own details are here already. To correct them, please call the clinic.' USING ERRCODE = 'RC409', HINT = 'already_linked';
    END IF;
    IF (SELECT count(*) FROM patient.portal_links WHERE tenant_id = v_t AND account_id = a.id) >= 12 THEN
        RAISE EXCEPTION 'No more people can be added here. Please call the clinic.' USING ERRCODE = 'RC422', HINT = 'too_many_people';
    END IF;
    UPDATE patient.portal_accounts SET full_name = CASE WHEN v_self THEN v_name ELSE coalesce(full_name, nullif(btrim(p_data ->> 'holderName'), '')) END, phone = coalesce(nullif(btrim(p_data ->> 'phone'), ''), phone)
     WHERE tenant_id = v_t AND id = a.id RETURNING * INTO a;
    IF a.full_name IS NULL OR a.phone IS NULL THEN RAISE EXCEPTION 'Enter your own name and phone number too' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;

    IF v_self THEN
        SELECT array_agg(id) INTO v_found FROM patient.patients WHERE tenant_id = v_t AND merged_into IS NULL AND lower(email) = a.email AND lower(full_name) = lower(v_name) AND birth_date = v_birth;
        IF cardinality(v_found) = 1 THEN SELECT id INTO v_id FROM patient.patients WHERE tenant_id = v_t AND id = v_found[1] AND status <> 'deceased' AND NOT restricted
            AND birth_date + make_interval(years => core.portal_setting('guardianAge')::int) <= now()
            AND NOT EXISTS (SELECT 1 FROM patient.contacts c WHERE c.tenant_id = v_t AND c.patient_id = v_found[1] AND c.guardian)
            AND NOT EXISTS (SELECT 1 FROM patient.portal_links o WHERE o.tenant_id = v_t AND o.account_id = a.id AND o.patient_id = v_found[1]); END IF;
    END IF;
    IF v_id IS NULL THEN
        v_review := EXISTS (SELECT 1 FROM core.patient_duplicates(jsonb_build_object('fullName', v_name, 'birthDate', v_birth, 'phone', CASE WHEN v_self THEN a.phone ELSE '' END)));
        SELECT id INTO v_branch FROM core.branches WHERE tenant_id = v_t AND archived_at IS NULL ORDER BY id = v_branch DESC NULLS LAST, portal_open DESC, id LIMIT 1;
        INSERT INTO patient.patients (tenant_id, branch_id, mrn, full_name, sex, birth_date, phone, email)
        VALUES (v_t, v_branch, core.next_number('patient'), v_name, p_data ->> 'sex', v_birth, a.phone, a.email) RETURNING id INTO v_id;
        IF NOT v_self THEN
            INSERT INTO patient.contacts (tenant_id, patient_id, position, full_name, relation, phone, guardian)
            VALUES (v_t, v_id, 1, a.full_name, CASE v_relation WHEN 'child' THEN 'Parent' WHEN 'parent' THEN 'Child' WHEN 'partner' THEN 'Partner' ELSE 'Other' END, a.phone, v_relation = 'child');
        END IF;
        PERFORM core.audit('patient.registered', 'patient', v_id, jsonb_build_object('online', true, 'review', v_review), v_branch);
    END IF;
    INSERT INTO patient.portal_links (tenant_id, account_id, patient_id, relation, verified_at, needs_review) VALUES (v_t, a.id, v_id, v_relation, CASE WHEN v_self THEN now() END, v_review);
    PERFORM core.audit('portal.linked', 'patient', v_id, jsonb_build_object('relation', v_relation));
    PERFORM core.emit('portal.changed', '{}', v_branch);
    RETURN v_id;
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'That did not work. Please call the clinic.' USING ERRCODE = 'RC409', HINT = 'duplicate';
END $$;

-- Name, birthday and email are the clinic's to correct: they say whose record it is.
CREATE OR REPLACE FUNCTION portal.me_update(p_data jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_old text; v_id uuid;
BEGIN
    PERFORM core.assert_portal(true);
    SELECT phone INTO v_old FROM patient.portal_accounts WHERE tenant_id = v_t AND id = core.current_account() FOR UPDATE;
    UPDATE patient.portal_accounts SET phone = btrim(p_data ->> 'phone') WHERE tenant_id = v_t AND id = core.current_account();
    FOR v_id IN
        UPDATE patient.patients p SET phone = CASE WHEN l.relation = 'self' OR p.phone = v_old THEN btrim(p_data ->> 'phone') ELSE p.phone END, address = CASE WHEN l.relation = 'self' THEN nullif(btrim(p_data ->> 'address'), '') ELSE p.address END,
               wants_reminders = (p_data ->> 'wantsReminders')::boolean, wants_recalls = (p_data ->> 'wantsRecalls')::boolean, wants_whatsapp = coalesce((p_data ->> 'wantsWhatsapp')::boolean, p.wants_whatsapp)
          FROM core.portal_links() l WHERE p.tenant_id = v_t AND p.id = l.patient_id RETURNING p.id
    LOOP
        PERFORM core.audit('patient.updated', 'patient', v_id, '{"fields": ["phone", "address", "wants_reminders", "wants_recalls", "wants_whatsapp"]}');
    END LOOP;
END $$;

-- ---- Appointments ---------------------------------------------------------------------------------------

-- Gives the held time to a patient. The same key always gives the same answer (A-4).
DROP FUNCTION IF EXISTS portal.booking_confirm(uuid, bytea, uuid, text);
CREATE OR REPLACE FUNCTION portal.booking_confirm(p_key uuid, p_hold bytea, p_patient uuid, p_note text, p_answers jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); a sched.appointments%ROWTYPE; v_ask boolean;
BEGIN
    PERFORM core.assert_portal(true);
    PERFORM core.assert_feature('appointments');
    PERFORM core.assert_patient_link(p_patient, false);
    PERFORM pg_advisory_xact_lock(hashtextextended(p_key::text, 0));
    SELECT * INTO a FROM sched.appointments WHERE tenant_id = v_t AND idempotency_key = p_key AND patient_id = p_patient;
    IF FOUND THEN RETURN core.portal_appointment(a); END IF;
    PERFORM core.assert_patient_bookable(p_patient);
    -- A little late is fine as long as nobody else has taken the time.
    SELECT * INTO a FROM sched.appointments WHERE tenant_id = v_t AND hold_hash = p_hold AND status = 'held' FOR UPDATE;
    IF NOT FOUND OR a.starts_at <= now() THEN RAISE EXCEPTION 'The time was kept for five minutes and is free again. Choose a time once more.' USING ERRCODE = 'RC409', HINT = 'hold_expired'; END IF;
    PERFORM core.assert_daily_limit(p_patient, a.branch_id, a.starts_at, a.id);
    v_ask := core.portal_setting('approval')::boolean;
    UPDATE sched.appointments SET patient_id = p_patient, status = 'booked', needs_approval = v_ask, note = nullif(btrim(p_note), ''), answers = core.booking_answers(p_answers), idempotency_key = p_key, hold_expires_at = NULL
     WHERE tenant_id = v_t AND id = a.id RETURNING * INTO a;
    PERFORM core.appointment_event(a, CASE WHEN v_ask THEN 'requested' ELSE 'booked' END, jsonb_build_object('at', a.starts_at));
    PERFORM core.appointment_mail(a, CASE WHEN v_ask THEN 'requested' ELSE 'booked' END);
    IF v_ask THEN PERFORM core.emit('portal.changed', '{}', a.branch_id); END IF;
    RETURN core.portal_appointment(a);
END $$;

-- With how many prescriptions and files each visit has: only the number, and only for people whose record the account may see. What they are needs a fresh code.
CREATE OR REPLACE FUNCTION portal.appointment_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_portal(false);
    RETURN (WITH mine AS (SELECT l.patient_id FROM core.portal_links() l WHERE l.verified_at IS NOT NULL),
            files AS (SELECT visit, count(*) AS n FROM (
                SELECT core.portal_visit_of(r.patient_id, r.encounter_id, NULL) FROM emr.prescriptions r WHERE r.tenant_id = core.current_tenant() AND r.patient_id IN (SELECT patient_id FROM mine) AND r.status NOT IN ('draft', 'cancelled')
                UNION ALL SELECT core.portal_visit_of(d.patient_id, d.encounter_id, d.dated) FROM patient.documents d WHERE d.tenant_id = core.current_tenant() AND d.patient_id IN (SELECT patient_id FROM mine) AND d.archived_at IS NULL AND d.released_at IS NOT NULL) x (visit)
             WHERE visit IS NOT NULL GROUP BY visit)
            SELECT coalesce(jsonb_agg(core.portal_appointment(a) || jsonb_build_object('files', coalesce((SELECT n FROM files WHERE visit = a.id), 0), 'canReview', core.reviewable(a),
                       'review', (SELECT jsonb_build_object('stars', w.stars, 'comment', w.comment, 'showName', w.show_name, 'status', w.status, 'reply', w.reply) FROM patient.reviews w WHERE w.tenant_id = a.tenant_id AND w.appointment_id = a.id)) ORDER BY a.starts_at DESC), '[]')
              FROM (SELECT x.id FROM sched.appointments x WHERE x.tenant_id = core.current_tenant() AND x.patient_id IN (SELECT patient_id FROM core.portal_links()) ORDER BY x.starts_at DESC LIMIT 100) i
              JOIN sched.appointments a ON a.tenant_id = core.current_tenant() AND a.id = i.id);
END $$;

CREATE OR REPLACE FUNCTION portal.appointment_cancel(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a sched.appointments%ROWTYPE;
BEGIN
    PERFORM core.assert_portal(true);
    a := core.portal_take(p_id);
    IF a.status = 'cancelled' THEN RETURN core.portal_appointment(a); END IF; -- sent twice
    PERFORM core.assert_portal_can_change(a);
    UPDATE sched.appointments SET status = 'cancelled', cancel_reason = coalesce(nullif(btrim(p_reason), ''), 'Cancelled online') WHERE tenant_id = a.tenant_id AND id = a.id RETURNING * INTO a;
    PERFORM core.appointment_event(a, 'cancelled');
    PERFORM core.recall_reopen(a.id);
    PERFORM core.appointment_mail(a, 'cancelled');
    PERFORM core.emit('portal.changed', '{}', a.branch_id);
    RETURN core.portal_appointment(a);
END $$;

-- Free times for moving it; its own time does not stand in the way.
CREATE OR REPLACE FUNCTION portal.move_times_get(p_id uuid, p_practitioner uuid, p_from date, p_days int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a sched.appointments%ROWTYPE;
BEGIN
    PERFORM core.assert_portal(false);
    SELECT * INTO a FROM sched.appointments WHERE tenant_id = core.current_tenant() AND id = p_id AND patient_id IN (SELECT patient_id FROM core.portal_links());
    IF NOT FOUND OR NOT core.portal_bookable(a.branch_id, a.service_id) THEN PERFORM core.raise_stale(false, 'appointment'); END IF;
    RETURN core.portal_times(a.branch_id, a.service_id, p_practitioner, p_from, p_days, a.id);
END $$;

CREATE OR REPLACE FUNCTION portal.appointment_move(p_id uuid, p_version int, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a sched.appointments%ROWTYPE; b sched.appointments%ROWTYPE; s clinic.services%ROWTYPE; v_start timestamptz; v_who record; v_place record; v_ask boolean := core.portal_setting('approval')::boolean;
BEGIN
    PERFORM core.assert_portal(true);
    a := core.portal_take(p_id);
    PERFORM core.assert_portal_can_change(a);
    IF a.version <> p_version THEN PERFORM core.raise_stale(true, 'appointment'); END IF;
    IF NOT core.portal_bookable(a.branch_id, a.service_id) THEN RAISE EXCEPTION 'This visit cannot be moved online. Please call the clinic.' USING ERRCODE = 'RC422', HINT = 'call_clinic'; END IF;
    SELECT * INTO STRICT s FROM clinic.services WHERE tenant_id = a.tenant_id AND id = a.service_id;
    v_start := ((p_data ->> 'day')::date + (p_data ->> 'time')::time) AT TIME ZONE core.branch_tz(a.branch_id);
    PERFORM core.assert_daily_limit(a.patient_id, a.branch_id, v_start, a.id);
    SELECT * INTO v_who FROM core.portal_pick(a.branch_id, a.service_id, (p_data ->> 'practitionerId')::uuid, v_start, a.id);
    SELECT * INTO v_place FROM core.place_appointment(a.branch_id, v_who.practitioner_id, v_who.room_id, v_start, s.duration_min, s.buffer_min, false, a.id);
    UPDATE sched.appointments SET starts_at = v_start, ends_at = v_start + make_interval(mins => s.duration_min), busy = tstzrange(v_start, v_start + make_interval(mins => s.duration_min + s.buffer_min)),
           practitioner_id = v_who.practitioner_id, room_id = v_place.room_id, overbooked = false, status = CASE WHEN v_ask THEN 'booked' ELSE status END, needs_approval = v_ask
     WHERE tenant_id = a.tenant_id AND id = a.id RETURNING * INTO b;
    PERFORM core.appointment_event(b, 'moved', jsonb_build_object('from', a.starts_at, 'to', b.starts_at, 'fromPractitioner', a.practitioner_id, 'toPractitioner', b.practitioner_id));
    PERFORM core.appointment_mail(b, CASE WHEN v_ask THEN 'requested' ELSE 'moved' END);
    IF v_ask THEN PERFORM core.emit('portal.changed', '{}', a.branch_id); END IF;
    RETURN core.portal_appointment(b);
EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'That time was just taken. Choose another time.' USING ERRCODE = 'RC409', HINT = 'slot_taken';
END $$;

-- ---- Records (docs 5.6): released on purpose, never notes ---------------------------------------------------

CREATE OR REPLACE FUNCTION portal.records_get(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_portal(false);
    PERFORM core.assert_patient_link(p_patient, true);
    PERFORM core.assert_fresh_code();
    RETURN jsonb_build_object(
        'prescriptions', (SELECT coalesce(jsonb_agg(core.portal_prescription(r) ORDER BY r.issued_at DESC), '[]') FROM emr.prescriptions r WHERE r.tenant_id = v_t AND r.patient_id = p_patient AND r.status NOT IN ('draft', 'cancelled')),
        'documents', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'title', d.title, 'category', d.category, 'day', d.dated, 'mime', f.mime, 'sizeBytes', f.size_bytes,
                                 'appointmentId', core.portal_visit_of(d.patient_id, d.encounter_id, d.dated)) ORDER BY d.dated DESC, d.id DESC), '[]')
                        FROM patient.documents d JOIN core.media_files f ON f.tenant_id = d.tenant_id AND f.id = d.file_id WHERE d.tenant_id = v_t AND d.patient_id = p_patient AND d.archived_at IS NULL AND d.released_at IS NOT NULL));
END $$;

CREATE OR REPLACE FUNCTION portal.prescription_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE r emr.prescriptions%ROWTYPE;
BEGIN
    PERFORM core.assert_portal(false);
    SELECT * INTO r FROM emr.prescriptions WHERE tenant_id = core.current_tenant() AND id = p_id AND status NOT IN ('draft', 'cancelled') AND patient_id IN (SELECT patient_id FROM core.portal_links());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'prescription'); END IF;
    PERFORM core.assert_patient_link(r.patient_id, true);
    PERFORM core.assert_fresh_code();
    PERFORM core.audit('portal.prescription_opened', 'prescription', r.id, jsonb_build_object('patient', r.patient_id), r.branch_id);
    RETURN core.portal_prescription(r) || jsonb_build_object('head', core.print_head(r.branch_id, r.practitioner_id) - 'hasSignature' - 'practitionerId', 'paper', core.tenant_settings(r.tenant_id) -> 'paper', 'dental', core.rx_dental(r),
        'patient', (SELECT jsonb_build_object('fullName', p.full_name, 'birthDate', p.birth_date, 'mrn', p.mrn) FROM patient.patients p WHERE p.tenant_id = r.tenant_id AND p.id = r.patient_id));
END $$;

-- Which file to send. Written down before a single byte leaves.
CREATE OR REPLACE FUNCTION portal.document_open(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE d patient.documents%ROWTYPE;
BEGIN
    PERFORM core.assert_portal(false);
    SELECT * INTO d FROM patient.documents WHERE tenant_id = core.current_tenant() AND id = p_id AND archived_at IS NULL AND released_at IS NOT NULL AND patient_id IN (SELECT patient_id FROM core.portal_links());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'document'); END IF;
    PERFORM core.assert_patient_link(d.patient_id, true);
    PERFORM core.assert_fresh_code();
    PERFORM core.audit('portal.document_opened', 'document', d.id, jsonb_build_object('patient', d.patient_id));
    RETURN (SELECT jsonb_build_object('id', id, 'mime', mime) FROM core.media_files WHERE tenant_id = d.tenant_id AND id = d.file_id);
END $$;

-- What was charged and paid, and the estimates the patient was given.
CREATE OR REPLACE FUNCTION portal.bills_get(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_portal(false);
    PERFORM core.assert_patient_link(p_patient, true);
    RETURN jsonb_build_object('balance', core.patient_balance(p_patient)::text,
        'invoices', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'number', i.number, 'day', i.day, 'status', core.invoice_status(i), 'total', i.total::text, 'due', core.invoice_due(i)::text) ORDER BY i.issued_at DESC), '[]')
                       FROM bill.invoices i WHERE i.tenant_id = v_t AND i.patient_id = p_patient AND i.status = 'issued'),
        'plans', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.l -> 'id', 'version', x.l -> 'version', 'name', x.l -> 'name', 'status', x.l -> 'status', 'presentedOn', x.l -> 'presentedOn', 'decidedOn', x.l -> 'decidedOn', 'practitioner', x.l -> 'practitioner',
                                 'taxesIncluded', x.l -> 'taxesIncluded', 'net', x.l -> 'net', 'tax', x.l -> 'tax', 'total', x.l -> 'total', 'note', x.l -> 'note',
                                 'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i -> 'id', 'phase', i -> 'phase', 'name', i -> 'name', 'toothText', i -> 'toothText', 'quantity', i -> 'quantity', 'amount', i -> 'amount', 'done', i ->> 'doneOn' IS NOT NULL) ORDER BY n), '[]')
                                             FROM jsonb_array_elements(x.l -> 'items') WITH ORDINALITY AS e (i, n))) ORDER BY x.id DESC), '[]')
                    FROM (SELECT p.id, core.plan_line(p) AS l FROM emr.treatment_plans p WHERE p.tenant_id = v_t AND p.patient_id = p_patient AND p.status IN ('presented', 'accepted')) x));
END $$;

CREATE OR REPLACE FUNCTION portal.invoice_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); i bill.invoices%ROWTYPE;
BEGIN
    PERFORM core.assert_portal(false);
    SELECT * INTO i FROM bill.invoices WHERE tenant_id = v_t AND id = p_id AND status = 'issued' AND patient_id IN (SELECT patient_id FROM core.portal_links());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'invoice'); END IF;
    PERFORM core.assert_patient_link(i.patient_id, true);
    RETURN jsonb_build_object('id', i.id, 'number', i.number, 'day', i.day, 'status', core.invoice_status(i), 'head', i.head, 'practitioner', core.practitioner_name(i.practitioner_id), 'note', i.note, 'taxesIncluded', i.taxes_included,
        'net', i.net::text, 'tax', i.tax::text, 'total', i.total::text, 'credited', i.credited::text, 'paid', i.paid::text, 'due', core.invoice_due(i)::text,
        'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', l.name, 'quantity', trim_scale(l.quantity)::text, 'unitPrice', l.unit_price::text, 'discount', l.discount::text, 'taxName', l.tax_name, 'taxRate', trim_scale(l.tax_rate)::text, 'total', l.total::text) ORDER BY l.position), '[]')
                    FROM bill.invoice_items l WHERE l.tenant_id = v_t AND l.invoice_id = i.id),
        'payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('number', p.number, 'day', p.day, 'method', p.method_name, 'amount', a.amount::text) ORDER BY p.id), '[]')
                       FROM bill.payment_allocations a JOIN bill.payments p ON p.tenant_id = v_t AND p.id = a.payment_id WHERE a.tenant_id = v_t AND a.invoice_id = i.id),
        'refunds', (SELECT coalesce(jsonb_agg(jsonb_build_object('number', r.number, 'day', r.day, 'method', r.method_name, 'amount', r.amount::text) ORDER BY r.id), '[]') FROM bill.refunds r WHERE r.tenant_id = v_t AND r.invoice_id = i.id),
        'creditNotes', (SELECT coalesce(jsonb_agg(jsonb_build_object('number', c.number, 'day', c.day, 'amount', c.total::text) ORDER BY c.id), '[]') FROM bill.credit_notes c WHERE c.tenant_id = v_t AND c.invoice_id = i.id));
END $$;

-- "Yes" to an estimate: by the patient, or by the parent of a child.
CREATE OR REPLACE FUNCTION portal.plan_accept(p_id uuid, p_version int) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); p emr.treatment_plans%ROWTYPE; l patient.portal_links%ROWTYPE; v_by text;
BEGIN
    PERFORM core.assert_portal(true);
    SELECT * INTO p FROM emr.treatment_plans WHERE tenant_id = v_t AND id = p_id AND status NOT IN ('draft', 'void') AND patient_id IN (SELECT patient_id FROM core.portal_links());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'plan'); END IF;
    l := core.assert_patient_link(p.patient_id, true);
    PERFORM core.assert_fresh_code();
    IF l.relation NOT IN ('self', 'child') THEN RAISE EXCEPTION 'Only the patient can accept this plan. Please ask at the clinic.' USING ERRCODE = 'RC403', HINT = 'call_clinic'; END IF;
    PERFORM 1 FROM patient.patients WHERE tenant_id = v_t AND id = p.patient_id FOR UPDATE;
    SELECT * INTO p FROM emr.treatment_plans WHERE tenant_id = v_t AND id = p_id FOR UPDATE;
    IF p.status = 'accepted' THEN RETURN; END IF; -- sent twice
    IF p.status <> 'presented' OR p.version <> p_version THEN RAISE EXCEPTION 'The plan has changed. Look at it again.' USING ERRCODE = 'RC409', HINT = 'status_changed'; END IF;
    SELECT full_name INTO v_by FROM patient.portal_accounts WHERE tenant_id = v_t AND id = core.current_account();
    PERFORM core.plan_accept(p, v_by, NULL);
    PERFORM core.audit('plan.accept', 'treatment_plan', p_id, jsonb_build_object('patient', p.patient_id, 'by', v_by, 'online', true), p.branch_id);
    PERFORM core.emit('dental.changed', '{}', p.branch_id);
END $$;

-- ---- What staff do about it -----------------------------------------------------------------------------------

-- Requests that wait for an answer, and people who registered or added somebody online.
CREATE OR REPLACE FUNCTION app.portal_inbox_get(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_feature('portal');
    PERFORM core.assert_permission('patient.manage');
    PERFORM core.assert_branch(p_branch);
    RETURN jsonb_build_object(
        'requests', CASE WHEN core.has_permission('appointment.manage') THEN (SELECT coalesce(jsonb_agg(core.appointment_line(a) ORDER BY a.starts_at), '[]') FROM sched.appointments a
                            WHERE a.tenant_id = v_t AND a.branch_id = p_branch AND a.status = 'booked' AND a.needs_approval AND a.starts_at > now()) ELSE '[]' END,
        'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'patient', core.patient_line(p), 'relation', l.relation, 'verified', l.verified_at IS NOT NULL, 'needsReview', l.needs_review, 'email', a.email, 'holder', a.full_name,
                              'addedAt', l.created_at,
                              'similar', CASE WHEN l.needs_review THEN (SELECT coalesce(jsonb_agg(core.patient_line(d)), '[]') FROM core.patient_duplicates(jsonb_build_object('fullName', p.full_name, 'birthDate', p.birth_date, 'phone', p.phone)) d
                                                                         WHERE d.id <> p.id AND NOT EXISTS (SELECT 1 FROM patient.portal_links y WHERE y.tenant_id = v_t AND y.account_id = l.account_id AND y.patient_id = d.id)) ELSE '[]' END) ORDER BY l.id), '[]')
                     FROM patient.portal_links l JOIN patient.patients p ON p.tenant_id = l.tenant_id AND p.id = l.patient_id JOIN patient.portal_accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
                    WHERE l.tenant_id = v_t AND l.ended_at IS NULL AND (l.verified_at IS NULL OR l.needs_review) AND p.branch_id = ANY (core.my_branch_ids())));
END $$;

CREATE OR REPLACE FUNCTION app.appointment_approve(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a sched.appointments%ROWTYPE := core.appointment_take(p_id, ARRAY['booked', 'confirmed']);
BEGIN
    IF NOT a.needs_approval THEN RETURN; END IF; -- somebody was faster
    UPDATE sched.appointments SET needs_approval = false WHERE tenant_id = a.tenant_id AND id = a.id RETURNING * INTO a;
    PERFORM core.appointment_event(a, 'approved');
    PERFORM core.appointment_mail(a, 'confirmed');
    PERFORM core.emit('portal.changed', '{}', a.branch_id);
END $$;

-- 'confirm': the relationship is right. 'reviewed': it is not the similar patient. 'end': the account no longer sees the record.
CREATE OR REPLACE FUNCTION app.portal_link_update(p_id uuid, p_action text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE l patient.portal_links%ROWTYPE;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_feature('portal');
    PERFORM core.assert_permission('patient.manage');
    SELECT * INTO l FROM patient.portal_links WHERE tenant_id = core.current_tenant() AND id = p_id AND ended_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'connection'); END IF;
    PERFORM core.assert_patient_open(l.patient_id);
    UPDATE patient.portal_links SET verified_at = CASE WHEN p_action = 'confirm' THEN coalesce(verified_at, now()) ELSE verified_at END, verified_by = CASE WHEN p_action = 'confirm' AND verified_at IS NULL THEN core.current_user_id() ELSE verified_by END,
           needs_review = needs_review AND p_action <> 'reviewed', ended_at = CASE WHEN p_action = 'end' THEN now() END
     WHERE tenant_id = l.tenant_id AND id = l.id;
    PERFORM core.audit('portal.link_' || p_action, 'patient', l.patient_id, jsonb_build_object('relation', l.relation));
    PERFORM core.emit('portal.changed');
END $$;

-- Who sees this patient's record online, and what they get by email.
CREATE OR REPLACE FUNCTION app.patient_portal_get(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_feature('portal');
    PERFORM core.assert_permission('patient.view');
    PERFORM core.assert_patient_open(p_patient);
    RETURN (SELECT jsonb_build_object('wantsReminders', p.wants_reminders, 'wantsRecalls', p.wants_recalls,
        'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'email', a.email, 'holder', a.full_name, 'relation', l.relation, 'verified', l.verified_at IS NOT NULL, 'closed', core.portal_grown_up(l), 'addedAt', l.created_at) ORDER BY l.id), '[]')
                    FROM patient.portal_links l JOIN patient.portal_accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id WHERE l.tenant_id = p.tenant_id AND l.patient_id = p.id AND l.ended_at IS NULL))
        FROM patient.patients p WHERE p.tenant_id = core.current_tenant() AND p.id = p_patient);
END $$;

-- "Visible to patient", on or off. Clinical documents need the right to read them.
CREATE OR REPLACE FUNCTION app.document_release(p_id uuid, p_on boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE d patient.documents%ROWTYPE;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_feature('portal');
    PERFORM core.assert_permission('patient.manage');
    SELECT * INTO d FROM patient.documents WHERE tenant_id = core.current_tenant() AND id = p_id AND archived_at IS NULL;
    IF NOT FOUND OR (core.document_is_clinical(d.category) AND NOT core.has_permission('emr.view')) THEN PERFORM core.raise_stale(false, 'document'); END IF;
    PERFORM core.assert_patient_change(d.patient_id, 'patient.manage');
    UPDATE patient.documents SET released_at = CASE WHEN p_on THEN coalesce(released_at, now()) END, released_by = CASE WHEN p_on THEN coalesce(released_by, core.current_user_id()) END WHERE tenant_id = d.tenant_id AND id = d.id;
    PERFORM core.audit(CASE WHEN p_on THEN 'document.released' ELSE 'document.withdrawn' END, 'document', d.id, jsonb_build_object('patient', d.patient_id));
END $$;

-- The photo on the booking page. p_file NULL: removes it.
CREATE OR REPLACE FUNCTION app.practitioner_photo_set(p_user uuid, p_file uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_manage_user(p_user);
    IF p_file IS NOT NULL THEN PERFORM core.file_use(p_file, 'staff_photo'); END IF;
    UPDATE clinic.practitioners SET photo_file_id = p_file WHERE tenant_id = core.current_tenant() AND user_id = p_user;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'profile'); END IF;
    PERFORM core.audit('practitioner.photo', 'user', p_user, jsonb_build_object('file', p_file));
END $$;

CREATE OR REPLACE FUNCTION app.practitioner_photo_get(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_staff();
    RETURN (SELECT jsonb_build_object('id', f.id, 'mime', f.mime) FROM clinic.practitioners p JOIN core.media_files f ON f.tenant_id = p.tenant_id AND f.id = p.photo_file_id WHERE p.tenant_id = core.current_tenant() AND p.user_id = p_user);
END $$;

-- A new link for the screen in the waiting room replaces the old one. NULL: switches it off.
CREATE OR REPLACE FUNCTION app.queue_screen_set(p_branch uuid, p_screen bytea) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_scheduling(p_branch, true);
    UPDATE core.branches SET screen_hash = p_screen WHERE tenant_id = core.current_tenant() AND id = p_branch;
    PERFORM core.audit('queue.screen', 'branch', p_branch, jsonb_build_object('on', p_screen IS NOT NULL), p_branch);
END $$;
COMMIT;
