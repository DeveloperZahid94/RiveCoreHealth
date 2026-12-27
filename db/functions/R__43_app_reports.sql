-- =============================================================================
-- Reports on appointments and patients, and the advanced ones: branches side by side and
-- trends (docs 1.7: RP-2, RP-5, RP-9). Every day is the branch's own day (F-8). Counts only:
-- no patient is named. Owned by rivecore_exec, so bound by RLS. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on

-- ---- Internal, SECURITY INVOKER: under RLS as the calling function's owner -----------------------
BEGIN;
CREATE OR REPLACE FUNCTION core.assert_period(p_from date, p_to date) RETURNS void
LANGUAGE plpgsql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF (p_from <= p_to AND p_to - p_from <= 1100) IS NOT TRUE THEN RAISE EXCEPTION 'Choose at most three years' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
END $$;

-- Appointments that were really made, on the day they were for. "came": the patient was here.
CREATE OR REPLACE FUNCTION core.appointment_facts(p_branches uuid[], p_from date, p_to date)
RETURNS TABLE (branch_id uuid, day date, practitioner_id uuid, service_id uuid, minutes int, online boolean, outcome text)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT a.branch_id, l.day, a.practitioner_id, a.service_id, (extract(epoch FROM a.ends_at - a.starts_at) / 60)::int, a.source = 'portal',
           CASE WHEN a.status IN ('checked_in', 'in_consultation', 'completed') THEN 'came' WHEN a.status IN ('cancelled', 'no_show') THEN a.status
                WHEN a.starts_at > now() THEN 'ahead' ELSE 'unknown' END
      FROM sched.appointments a JOIN core.branches b ON b.tenant_id = a.tenant_id AND b.id = a.branch_id CROSS JOIN LATERAL (SELECT (a.starts_at AT TIME ZONE b.timezone)::date AS day) l
     WHERE a.tenant_id = core.current_tenant() AND a.branch_id = ANY (p_branches) AND a.status NOT IN ('held', 'expired')
       AND a.starts_at >= p_from - 1 AND a.starts_at < p_to + 2 AND l.day BETWEEN p_from AND p_to
$$;

-- Who was seen, on which day: from the queue, and visits written without a ticket.
CREATE OR REPLACE FUNCTION core.attendances(p_branches uuid[], p_from date, p_to date)
RETURNS TABLE (branch_id uuid, day date, patient_id uuid, practitioner_id uuid)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT q.branch_id, q.day, q.patient_id, q.practitioner_id FROM sched.queue_tickets q
     WHERE q.tenant_id = core.current_tenant() AND q.branch_id = ANY (p_branches) AND q.status IN ('in_consultation', 'done') AND q.day BETWEEN p_from AND p_to
    UNION ALL
    SELECT e.branch_id, l.day, e.patient_id, e.practitioner_id
      FROM emr.encounters e JOIN core.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id CROSS JOIN LATERAL (SELECT (e.visit_at AT TIME ZONE b.timezone)::date AS day) l
     WHERE e.tenant_id = core.current_tenant() AND e.branch_id = ANY (p_branches) AND e.ticket_id IS NULL AND e.status <> 'discarded'
       AND e.visit_at >= p_from - 1 AND e.visit_at < p_to + 2 AND l.day BETWEEN p_from AND p_to
$$;

CREATE OR REPLACE FUNCTION core.registrations(p_branches uuid[], p_from date, p_to date)
RETURNS TABLE (branch_id uuid, day date, patient_id uuid, online boolean)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT p.branch_id, l.day, p.id, p.created_by IS NULL
      FROM patient.patients p JOIN core.branches b ON b.tenant_id = p.tenant_id AND b.id = p.branch_id CROSS JOIN LATERAL (SELECT (p.created_at AT TIME ZONE b.timezone)::date AS day) l
     WHERE p.tenant_id = core.current_tenant() AND p.branch_id = ANY (p_branches) AND p.merged_into IS NULL
       AND p.created_at >= p_from - 1 AND p.created_at < p_to + 2 AND l.day BETWEEN p_from AND p_to
$$;

-- One row for each group (a branch, or a month): what both advanced reports show. Money only for people who may see it.
CREATE OR REPLACE FUNCTION core.key_figures(p_branches uuid[], p_from date, p_to date, p_months boolean)
RETURNS TABLE (branch_id uuid, month date, figures jsonb)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    WITH may AS (SELECT core.has_feature('billing') AND core.has_permission('report.finance') AS money),
    groups AS (SELECT b AS branch_id, NULL::date AS month FROM unnest(p_branches) b WHERE NOT p_months
               UNION ALL SELECT NULL, m::date FROM generate_series(date_trunc('month', p_from::timestamp), p_to::timestamp, interval '1 month') m WHERE p_months),
    moves AS (
        SELECT branch_id, day, 'came' AS what, 1::numeric AS n, NULL::uuid AS patient FROM core.appointment_facts(p_branches, p_from, p_to) WHERE outcome = 'came'
        UNION ALL SELECT branch_id, day, 'noShow', 1, NULL FROM core.appointment_facts(p_branches, p_from, p_to) WHERE outcome = 'no_show'
        UNION ALL SELECT branch_id, day, 'appointments', 1, NULL FROM core.appointment_facts(p_branches, p_from, p_to) WHERE outcome <> 'cancelled'
        UNION ALL SELECT branch_id, day, 'visits', 1, patient_id FROM core.attendances(p_branches, p_from, p_to)
        UNION ALL SELECT branch_id, day, 'registered', 1, NULL FROM core.registrations(p_branches, p_from, p_to)
        UNION ALL SELECT branch_id, day, 'revenue', net, NULL FROM core.revenue_lines(p_branches, p_from, p_to), may WHERE may.money
        UNION ALL SELECT branch_id, day, 'collected', amount, NULL FROM bill.payments, may WHERE may.money AND tenant_id = core.current_tenant() AND day BETWEEN p_from AND p_to AND branch_id = ANY (p_branches)
        UNION ALL SELECT branch_id, day, 'collected', -amount, NULL FROM bill.refunds, may WHERE may.money AND tenant_id = core.current_tenant() AND day BETWEEN p_from AND p_to AND branch_id = ANY (p_branches)
        UNION ALL SELECT branch_id, day, 'expenses', amount, NULL FROM bill.expenses, may WHERE may.money AND tenant_id = core.current_tenant() AND day BETWEEN p_from AND p_to AND branch_id = ANY (p_branches))
    SELECT g.branch_id, g.month, jsonb_build_object(
               'appointments', count(*) FILTER (WHERE what = 'appointments'), 'came', count(*) FILTER (WHERE what = 'came'), 'noShow', count(*) FILTER (WHERE what = 'noShow'),
               'visits', count(*) FILTER (WHERE what = 'visits'), 'patients', count(DISTINCT patient), 'registered', count(*) FILTER (WHERE what = 'registered'),
               'revenue', CASE WHEN bool_and(may.money) THEN round(coalesce(sum(n) FILTER (WHERE what = 'revenue'), 0), 2)::text END,
               'collected', CASE WHEN bool_and(may.money) THEN round(coalesce(sum(n) FILTER (WHERE what = 'collected'), 0), 2)::text END,
               'expenses', CASE WHEN bool_and(may.money) THEN round(coalesce(sum(n) FILTER (WHERE what = 'expenses'), 0), 2)::text END)
      FROM groups g CROSS JOIN may LEFT JOIN moves m ON m.branch_id = g.branch_id OR date_trunc('month', m.day::timestamp)::date = g.month
     GROUP BY g.branch_id, g.month
$$;

SET LOCAL ROLE rivecore_exec;

-- Volume, who did not come, and how full the working hours were. A doctor sees their own (RP-2).
CREATE OR REPLACE FUNCTION app.report_appointments(p_branch uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_b uuid[]; v_all boolean := core.has_permission('report.operations'); v_me uuid := core.my_practitioner();
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_feature('appointments');
    IF NOT v_all THEN PERFORM core.assert_permission('report.own'); END IF;
    PERFORM core.assert_period(p_from, p_to);
    v_b := core.report_branches(p_branch);
    RETURN (
        WITH f AS MATERIALIZED (SELECT * FROM core.appointment_facts(v_b, p_from, p_to) WHERE v_all OR practitioner_id = v_me),
        hours AS (SELECT w.practitioner_id, sum(extract(epoch FROM upper(w.during) - lower(w.during)) / 60)::int AS minutes FROM unnest(v_b) b CROSS JOIN LATERAL core.working_hours(b, p_from, p_to) w
                   WHERE v_all OR w.practitioner_id = v_me GROUP BY 1),
        people AS (SELECT coalesce(x.practitioner_id, h.practitioner_id) AS id, coalesce(x.total, 0) AS total, coalesce(x.came, 0) AS came, coalesce(x.no_show, 0) AS no_show, coalesce(x.cancelled, 0) AS cancelled,
                          coalesce(x.minutes, 0) AS booked, coalesce(h.minutes, 0) AS working
                     FROM (SELECT practitioner_id, count(*) AS total, count(*) FILTER (WHERE outcome = 'came') AS came, count(*) FILTER (WHERE outcome = 'no_show') AS no_show,
                                  count(*) FILTER (WHERE outcome = 'cancelled') AS cancelled, sum(minutes) FILTER (WHERE outcome <> 'cancelled') AS minutes FROM f GROUP BY 1) x FULL JOIN hours h USING (practitioner_id))
        SELECT jsonb_build_object('onlyMine', NOT v_all, 'total', count(*), 'came', count(*) FILTER (WHERE outcome = 'came'), 'noShow', count(*) FILTER (WHERE outcome = 'no_show'),
            'cancelled', count(*) FILTER (WHERE outcome = 'cancelled'), 'ahead', count(*) FILTER (WHERE outcome = 'ahead'), 'unknown', count(*) FILTER (WHERE outcome = 'unknown'), 'online', count(*) FILTER (WHERE online),
            'walkIns', (SELECT count(*) FROM sched.queue_tickets q WHERE q.tenant_id = v_t AND q.branch_id = ANY (v_b) AND q.day BETWEEN p_from AND p_to AND q.appointment_id IS NULL AND q.status <> 'undone' AND (v_all OR q.practitioner_id = v_me)),
            'byPractitioner', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', core.practitioner_name(id), 'total', total, 'came', came, 'noShow', no_show, 'cancelled', cancelled, 'bookedMinutes', booked, 'workingMinutes', working)
                                                         ORDER BY total DESC, core.practitioner_name(id)), '[]') FROM people),
            'byService', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', s.name, 'total', x.n, 'noShow', x.missed) ORDER BY x.n DESC, s.name), '[]')
                            FROM (SELECT service_id, count(*) AS n, count(*) FILTER (WHERE outcome = 'no_show') AS missed FROM f GROUP BY 1) x JOIN clinic.services s ON s.tenant_id = v_t AND s.id = x.service_id),
            'byWeekday', (SELECT jsonb_agg(jsonb_build_object('weekday', d, 'total', (SELECT count(*) FROM f WHERE extract(isodow FROM day) = d), 'noShow', (SELECT count(*) FROM f WHERE extract(isodow FROM day) = d AND outcome = 'no_show')) ORDER BY d) FROM generate_series(1, 7) d))
        FROM f);
END $$;

-- New and returning, and who they are (RP-5).
CREATE OR REPLACE FUNCTION app.report_patients(p_branch uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_b uuid[];
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_permission('report.operations');
    PERFORM core.assert_period(p_from, p_to);
    v_b := core.report_branches(p_branch);
    RETURN (
        WITH r AS MATERIALIZED (SELECT * FROM core.registrations(v_b, p_from, p_to)),
        s AS MATERIALIZED (SELECT patient_id, count(*) AS visits FROM core.attendances(v_b, p_from, p_to) GROUP BY 1),
        -- Returning: was here before this period, in any branch.
        seen AS MATERIALIZED (SELECT s.*, p.sex, extract(year FROM age(p_to, p.birth_date))::int AS age,
                                     EXISTS (SELECT 1 FROM sched.queue_tickets q WHERE q.tenant_id = v_t AND q.patient_id = s.patient_id AND q.status IN ('in_consultation', 'done') AND q.day < p_from)
                                     OR EXISTS (SELECT 1 FROM emr.encounters e WHERE e.tenant_id = v_t AND e.patient_id = s.patient_id AND e.status <> 'discarded' AND e.visit_at < p_from::timestamp AT TIME ZONE core.branch_tz(e.branch_id)) AS back
                                FROM s JOIN patient.patients p ON p.tenant_id = v_t AND p.id = s.patient_id)
        SELECT jsonb_build_object('registered', (SELECT count(*) FROM r), 'online', (SELECT count(*) FROM r WHERE online), 'seen', count(*), 'visits', coalesce(sum(visits), 0)::int,
            'returning', count(*) FILTER (WHERE back), 'firstTime', count(*) FILTER (WHERE NOT back),
            'bySex', (SELECT coalesce(jsonb_agg(jsonb_build_object('sex', sex, 'count', n) ORDER BY n DESC, sex), '[]') FROM (SELECT sex, count(*) AS n FROM seen GROUP BY 1) x),
            'byAge', (SELECT jsonb_agg(jsonb_build_object('from', a.first, 'to', a.last, 'count', (SELECT count(*) FROM seen WHERE age BETWEEN a.first AND coalesce(a.last, 200))) ORDER BY a.first)
                        FROM (VALUES (0, 4), (5, 17), (18, 29), (30, 44), (45, 59), (60, 74), (75, NULL)) a (first, last)),
            'byMonth', (SELECT jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'), 'registered', (SELECT count(*) FROM r WHERE date_trunc('month', r.day::timestamp) = m)) ORDER BY m)
                          FROM generate_series(date_trunc('month', p_from::timestamp), p_to::timestamp, interval '1 month') m))
        FROM seen);
END $$;

-- ---- Module "reports" (RP-9) ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.report_branches(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_feature('reports');
    PERFORM core.assert_permission('report.operations');
    PERFORM core.assert_period(p_from, p_to);
    RETURN jsonb_build_object('rows', (SELECT coalesce(jsonb_agg(k.figures || jsonb_build_object('name', b.name, 'closed', b.archived_at IS NOT NULL) ORDER BY b.archived_at IS NOT NULL, lower(b.name)), '[]')
        FROM core.key_figures(core.my_branch_ids(), p_from, p_to, false) k JOIN core.branches b ON b.tenant_id = core.current_tenant() AND b.id = k.branch_id));
END $$;

-- Whole months, so that they can be compared; the current one is not over yet.
CREATE OR REPLACE FUNCTION app.report_trends(p_branch uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_from date := date_trunc('month', p_from::timestamp)::date; v_to date := (date_trunc('month', p_to::timestamp) + interval '1 month')::date - 1;
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_feature('reports');
    PERFORM core.assert_permission('report.operations');
    PERFORM core.assert_period(p_from, p_to);
    RETURN jsonb_build_object('months', (SELECT jsonb_agg(k.figures || jsonb_build_object('month', to_char(k.month, 'YYYY-MM')) ORDER BY k.month) FROM core.key_figures(core.report_branches(p_branch), v_from, v_to, true) k));
END $$;

COMMIT;
