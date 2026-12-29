-- =============================================================================
-- Salaries from attendance (docs 1.7: PY-1 to PY-8). core.pay_calc is the only place that works out a salary. A month is
-- a draft until it is approved; its slips never change afterwards. Reopening makes a new run and keeps the old one.
-- Owned by rivecore_exec, so bound by RLS. Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

-- One person's month. NULL: no salary is set, or they did not work here then. Lines below zero are taken off.
CREATE OR REPLACE FUNCTION core.pay_calc(p_user uuid, p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); a hr.pay%ROWTYPE; p hr.people%ROWTYPE; s jsonb := core.tenant_settings(core.current_tenant()) -> 'attendance'; t record; v_end date := (p_month + interval '1 month')::date - 1;
        v_off smallint[]; v_all int; v_out numeric; v_div numeric; v_calendar boolean; v_day numeric; v_gone numeric; v_hours numeric; v_worked numeric; v_over numeric; v_lines jsonb := '[]'; v_gross numeric; v_minus numeric; v_net numeric;
BEGIN
    SELECT * INTO a FROM hr.pay WHERE tenant_id = v_t AND user_id = p_user;
    SELECT * INTO p FROM hr.people WHERE tenant_id = v_t AND user_id = p_user;
    IF a.user_id IS NULL OR p.started_on > v_end OR p.ended_on < p_month THEN RETURN NULL; END IF;
    SELECT sum(due) AS due, sum(worked) AS worked, sum(leave_paid) AS leave_paid, sum(leave_unpaid) AS leave_unpaid, sum(absent) AS absent, sum(pending) AS pending, sum(extra) AS extra, sum(minutes) AS minutes, sum(overtime) AS overtime, count(*) FILTER (WHERE missed) AS missed
      INTO t FROM core.team_days(ARRAY[p_user], p_month, v_end);
    -- Whoever does not check in is paid as if they had come.
    IF NOT p.attendance THEN t.worked := t.due - t.leave_paid - t.leave_unpaid; t.absent := 0; t.pending := 0; t.extra := 0; t.overtime := 0; END IF;

    v_off := coalesce(p.weekly_off, ARRAY(SELECT o::smallint FROM jsonb_array_elements_text(s -> 'weeklyOff') o));
    v_calendar := s ->> 'dayRate' = 'calendar';
    SELECT count(*) FILTER (WHERE extract(isodow FROM g)::smallint <> ALL (v_off) AND NOT EXISTS (SELECT 1 FROM core.branch_holidays o WHERE o.tenant_id = v_t AND o.branch_id = p.branch_id AND o.day = g::date)),
           count(*) FILTER (WHERE g::date < p.started_on OR g::date > p.ended_on) INTO v_all, v_out FROM generate_series(p_month::timestamp, v_end::timestamp, interval '1 day') g;
    v_div := greatest(CASE WHEN v_calendar THEN v_end - p_month + 1 ELSE v_all END, 1);
    IF NOT v_calendar THEN v_out := v_all - t.due; END IF;
    v_hours := extract(epoch FROM coalesce(p.work_to, (s ->> 'to')::time) - coalesce(p.work_from, (s ->> 'from')::time)) / 3600;
    IF NOT p.attendance THEN t.minutes := (t.worked * v_hours * 60)::int; END IF;
    v_over := round(t.overtime / 60.0, 2);

    IF a.kind = 'monthly' THEN
        v_day := a.rate / v_div;
        v_gone := v_out + t.absent + t.leave_unpaid;
        v_lines := v_lines || jsonb_build_object('kind', 'salary', 'amount', a.rate::text);
        IF v_out > 0 THEN v_lines := v_lines || jsonb_build_object('kind', 'not_employed', 'quantity', v_out, 'amount', (-round(least(v_day * v_out, a.rate), 2))::text); END IF;
        IF t.absent > 0 THEN v_lines := v_lines || jsonb_build_object('kind', 'absent', 'quantity', t.absent, 'amount', (-round(v_day * t.absent, 2))::text); END IF;
        IF t.leave_unpaid > 0 THEN v_lines := v_lines || jsonb_build_object('kind', 'unpaid_leave', 'quantity', t.leave_unpaid, 'amount', (-round(v_day * t.leave_unpaid, 2))::text); END IF;
        IF a.extra_days AND t.extra > 0 THEN v_lines := v_lines || jsonb_build_object('kind', 'extra_days', 'quantity', t.extra, 'amount', round(v_day * t.extra, 2)::text); END IF;
    ELSIF a.kind = 'daily' THEN
        v_day := a.rate;
        v_lines := v_lines || jsonb_build_object('kind', 'days', 'quantity', t.worked + t.extra, 'amount', round(a.rate * (t.worked + t.extra), 2)::text);
        IF t.leave_paid > 0 THEN v_lines := v_lines || jsonb_build_object('kind', 'paid_leave', 'quantity', t.leave_paid, 'amount', round(a.rate * t.leave_paid, 2)::text); END IF;
    ELSE
        v_day := a.rate * v_hours;
        v_worked := round((t.minutes - t.overtime) / 60.0, 2);
        v_lines := v_lines || jsonb_build_object('kind', 'hours', 'quantity', v_worked, 'amount', round(a.rate * v_worked, 2)::text);
        IF t.leave_paid > 0 THEN v_lines := v_lines || jsonb_build_object('kind', 'paid_leave', 'quantity', t.leave_paid, 'amount', round(v_day * t.leave_paid, 2)::text); END IF;
    END IF;
    IF v_over > 0 AND (a.overtime_rate > 0 OR (a.overtime_rate IS NULL AND a.kind = 'hourly')) THEN
        v_lines := v_lines || jsonb_build_object('kind', 'overtime', 'quantity', v_over, 'amount', round(coalesce(a.overtime_rate, a.rate) * v_over, 2)::text);
    END IF;
    v_lines := v_lines || (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', 'addition', 'name', x ->> 'name', 'amount', x ->> 'amount')), '[]') FROM jsonb_array_elements(a.additions) x)
                       || (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', 'deduction', 'name', x ->> 'name', 'amount', (-(x ->> 'amount')::numeric)::text)), '[]') FROM jsonb_array_elements(a.deductions) x)
                       || (SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'kind', CASE e.kind WHEN 'deduction' THEN 'taken_off' ELSE e.kind END, 'name', e.note, 'amount', (CASE e.kind WHEN 'bonus' THEN e.amount ELSE -e.amount END)::text) ORDER BY e.id), '[]') FROM hr.pay_extras e WHERE e.tenant_id = v_t AND e.user_id = p_user AND e.month = p_month AND e.cancelled_at IS NULL);
    -- What was earned, and what goes off it: the days that were not worked are not earned.
    SELECT greatest(coalesce(sum((x ->> 'amount')::numeric) FILTER (WHERE x ->> 'kind' NOT IN ('deduction', 'taken_off', 'advance')), 0), 0), coalesce(-sum((x ->> 'amount')::numeric) FILTER (WHERE x ->> 'kind' IN ('deduction', 'taken_off', 'advance')), 0) INTO v_gross, v_minus FROM jsonb_array_elements(v_lines) x;
    v_net := greatest(v_gross - v_minus, 0);
    RETURN jsonb_build_object('userId', p_user, 'name', (SELECT full_name FROM core.users WHERE tenant_id = v_t AND id = p_user), 'kind', a.kind, 'rate', a.rate::text, 'lines', v_lines, 'gross', round(v_gross, 2)::text, 'net', round(v_net, 2)::text, 'short', round(greatest(v_minus - v_gross, 0), 2)::text,
        'days', jsonb_build_object('due', t.due, 'worked', t.worked, 'leavePaid', t.leave_paid, 'leaveUnpaid', t.leave_unpaid, 'absent', t.absent, 'pending', t.pending, 'extra', t.extra, 'hours', round(t.minutes / 60.0, 2), 'overtime', v_over, 'missed', t.missed));
END $$;

SET LOCAL ROLE rivecore_exec;

-- The month of a branch: worked out now, or the slips of the run.
CREATE OR REPLACE FUNCTION app.payroll_get(p_branch uuid, p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_from date := date_trunc('month', p_month::timestamp)::date; v_to date; r hr.pay_runs%ROWTYPE; v_rows jsonb;
BEGIN
    PERFORM core.assert_team(false, p_branch, 'payroll.manage');
    v_to := (v_from + interval '1 month')::date - 1;
    SELECT * INTO r FROM hr.pay_runs WHERE tenant_id = v_t AND branch_id = p_branch AND month = v_from AND reopened_at IS NULL;
    IF r.id IS NULL THEN
        SELECT coalesce(jsonb_agg(c || jsonb_build_object('slipId', NULL) ORDER BY lower(c ->> 'name')), '[]') INTO v_rows FROM hr.people x CROSS JOIN LATERAL core.pay_calc(x.user_id, v_from) c WHERE x.tenant_id = v_t AND x.branch_id = p_branch AND c IS NOT NULL;
    ELSE
        SELECT coalesce(jsonb_agg(l.detail || jsonb_build_object('slipId', l.id) ORDER BY lower(l.detail ->> 'name')), '[]') INTO v_rows FROM hr.pay_slips l WHERE l.tenant_id = v_t AND l.run_id = r.id;
    END IF;
    RETURN jsonb_build_object('month', v_from, 'today', core.branch_today(p_branch), 'ended', core.branch_today(p_branch) > v_to, 'status', CASE WHEN r.id IS NULL THEN 'draft' WHEN r.paid_on IS NULL THEN 'approved' ELSE 'paid' END,
        'run', CASE WHEN r.id IS NOT NULL THEN jsonb_build_object('id', r.id, 'version', r.version, 'approvedBy', (SELECT full_name FROM core.users WHERE tenant_id = v_t AND id = r.approved_by), 'approvedOn', (r.approved_at AT TIME ZONE core.branch_tz(p_branch))::date, 'paidOn', r.paid_on,
                                                                  'method', (SELECT name FROM bill.payment_methods WHERE tenant_id = v_t AND id = r.method_id)) END,
        'people', v_rows, 'gross', (SELECT coalesce(sum((x ->> 'gross')::numeric), 0.00)::text FROM jsonb_array_elements(v_rows) x), 'net', (SELECT coalesce(sum((x ->> 'net')::numeric), 0.00)::text FROM jsonb_array_elements(v_rows) x),
        -- What would change the amounts and is not settled yet.
        'asked', (SELECT count(*) FROM hr.leaves l JOIN hr.people x ON x.tenant_id = v_t AND x.user_id = l.user_id AND x.branch_id = p_branch WHERE l.tenant_id = v_t AND l.status = 'asked' AND l.first_day <= v_to AND l.last_day >= v_from),
        'methods', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) ORDER BY id), '[]') FROM bill.payment_methods WHERE tenant_id = v_t AND archived_at IS NULL),
        -- Who is paid how. Without "pay": nothing set yet.
        'team', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.full_name, 'pay', (SELECT jsonb_build_object('kind', a.kind, 'rate', a.rate::text, 'overtimeRate', a.overtime_rate::text, 'extraDays', a.extra_days, 'additions', a.additions, 'deductions', a.deductions, 'version', a.version) FROM hr.pay a WHERE a.tenant_id = v_t AND a.user_id = u.id)) ORDER BY lower(u.full_name)), '[]')
                   FROM hr.people x JOIN core.users u ON u.tenant_id = v_t AND u.id = x.user_id AND u.archived_at IS NULL WHERE x.tenant_id = v_t AND x.branch_id = p_branch AND (x.ended_on IS NULL OR x.ended_on >= v_from)));
END $$;

-- p_version NULL: the first salary of this person. The audit log says that it changed, not how much it is.
CREATE OR REPLACE FUNCTION app.pay_save(p_user uuid, p_version int, p_data jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p hr.people%ROWTYPE;
BEGIN
    PERFORM core.assert_team(true, NULL, 'payroll.manage');
    p := core.team_person(p_user, true);
    INSERT INTO hr.pay (tenant_id, user_id, kind, rate, overtime_rate, extra_days, additions, deductions)
    SELECT p.tenant_id, p_user, p_data ->> 'kind', (p_data ->> 'rate')::numeric, (p_data ->> 'overtimeRate')::numeric, (p_data ->> 'extraDays')::boolean, p_data -> 'additions', p_data -> 'deductions' WHERE p_version IS NULL ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN
        UPDATE hr.pay SET kind = p_data ->> 'kind', rate = (p_data ->> 'rate')::numeric, overtime_rate = (p_data ->> 'overtimeRate')::numeric, extra_days = (p_data ->> 'extraDays')::boolean, additions = p_data -> 'additions', deductions = p_data -> 'deductions' WHERE tenant_id = p.tenant_id AND user_id = p_user AND version = p_version;
        IF NOT FOUND THEN PERFORM core.raise_stale(true, 'salary'); END IF;
    END IF;
    PERFORM core.audit('payroll.salary_saved', 'user', p_user, jsonb_build_object('kind', p_data ->> 'kind'), p.branch_id);
END $$;

-- p_data: userId, month, kind, amount, note; for an advance also day and methodId: the money leaves the clinic now.
CREATE OR REPLACE FUNCTION app.pay_extra_add(p_key uuid, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p hr.people%ROWTYPE; e bill.expenses%ROWTYPE; v_id uuid; v_month date := date_trunc('month', (p_data ->> 'month')::timestamp)::date;
BEGIN
    PERFORM core.assert_team(true, NULL, 'payroll.manage');
    p := core.team_person((p_data ->> 'userId')::uuid, true);
    PERFORM pg_advisory_xact_lock(hashtextextended('payroll:' || p.branch_id, 0));
    SELECT id INTO v_id FROM hr.pay_extras WHERE tenant_id = p.tenant_id AND idempotency_key = p_key;
    IF v_id IS NOT NULL THEN RETURN v_id; END IF;
    IF NOT EXISTS (SELECT 1 FROM hr.pay WHERE tenant_id = p.tenant_id AND user_id = p.user_id) THEN RAISE EXCEPTION 'Set the salary of this person first' USING ERRCODE = 'RC422', HINT = 'no_salary'; END IF;
    PERFORM core.assert_pay_open(p.branch_id, v_month, v_month);
    IF p_data ->> 'kind' = 'advance' THEN
        e := core.expense_add(p_key, p.branch_id, (p_data ->> 'day')::date, 'salaries', (p_data ->> 'amount')::numeric, 'Advance on a salary', 'payroll');
        PERFORM core.expense_pay(e, p_key, e.day, e.amount, (p_data ->> 'methodId')::uuid, NULL);
    END IF;
    INSERT INTO hr.pay_extras (tenant_id, user_id, month, kind, amount, note, expense_id, idempotency_key, created_by)
    VALUES (p.tenant_id, p.user_id, v_month, p_data ->> 'kind', (p_data ->> 'amount')::numeric, nullif(btrim(p_data ->> 'note'), ''), e.id, p_key, core.current_user_id()) RETURNING id INTO v_id;
    PERFORM core.audit('payroll.extra_added', 'user', p.user_id, jsonb_build_object('kind', p_data ->> 'kind', 'month', v_month), p.branch_id);
    RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION app.pay_extra_cancel(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p hr.people%ROWTYPE; x hr.pay_extras%ROWTYPE; e bill.expenses%ROWTYPE;
BEGIN
    PERFORM core.assert_team(true, NULL, 'payroll.manage');
    SELECT * INTO x FROM hr.pay_extras WHERE tenant_id = core.current_tenant() AND id = p_id;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'entry'); END IF;
    p := core.team_person(x.user_id, true);
    PERFORM pg_advisory_xact_lock(hashtextextended('payroll:' || p.branch_id, 0));
    PERFORM core.assert_pay_open(p.branch_id, x.month, x.month);
    UPDATE hr.pay_extras SET cancelled_at = now() WHERE tenant_id = x.tenant_id AND id = p_id AND cancelled_at IS NULL;
    IF NOT FOUND THEN PERFORM core.raise_stale(true, 'entry'); END IF;
    IF x.expense_id IS NOT NULL THEN
        SELECT * INTO e FROM bill.expenses WHERE tenant_id = x.tenant_id AND id = x.expense_id;
        PERFORM core.expense_undo(e, NULL);
    END IF;
    PERFORM core.audit('payroll.extra_cancelled', 'user', x.user_id, jsonb_build_object('kind', x.kind, 'month', x.month), p.branch_id);
END $$;

CREATE OR REPLACE FUNCTION app.payroll_approve(p_branch uuid, p_month date) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_from date := date_trunc('month', p_month::timestamp)::date; v_run uuid; n int;
BEGIN
    PERFORM core.assert_team(true, p_branch, 'payroll.manage');
    PERFORM pg_advisory_xact_lock(hashtextextended('payroll:' || p_branch, 0));
    IF v_from > core.branch_today(p_branch) THEN RAISE EXCEPTION 'This month has not started' USING ERRCODE = 'RC422', HINT = 'day_in_future'; END IF;
    INSERT INTO hr.pay_runs (tenant_id, branch_id, month, approved_by) VALUES (v_t, p_branch, v_from, core.current_user_id()) ON CONFLICT DO NOTHING RETURNING id INTO v_run;
    IF v_run IS NULL THEN PERFORM core.raise_stale(true, 'month'); END IF;
    INSERT INTO hr.pay_slips (tenant_id, run_id, user_id, gross, net, detail) SELECT v_t, v_run, x.user_id, (c ->> 'gross')::numeric, (c ->> 'net')::numeric, c FROM hr.people x CROSS JOIN LATERAL core.pay_calc(x.user_id, v_from) c WHERE x.tenant_id = v_t AND x.branch_id = p_branch AND c IS NOT NULL;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 THEN RAISE EXCEPTION 'Nobody has a salary here yet' USING ERRCODE = 'RC422', HINT = 'no_salary'; END IF;
    PERFORM core.audit('payroll.approved', 'pay_run', v_run, jsonb_build_object('month', v_from, 'people', n), p_branch);
    PERFORM core.emit('attendance.changed', '{}', p_branch);
    RETURN v_run;
END $$;

CREATE OR REPLACE FUNCTION app.payroll_reopen(p_id uuid, p_version int, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE r hr.pay_runs%ROWTYPE; e bill.expenses%ROWTYPE;
BEGIN
    PERFORM core.assert_team(true, NULL, 'payroll.manage');
    SELECT * INTO r FROM hr.pay_runs WHERE tenant_id = core.current_tenant() AND id = p_id AND branch_id = ANY (core.my_branch_ids()) FOR UPDATE;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'month'); END IF;
    IF r.version <> p_version OR r.reopened_at IS NOT NULL THEN PERFORM core.raise_stale(true, 'month'); END IF;
    IF r.expense_id IS NOT NULL THEN
        SELECT * INTO e FROM bill.expenses WHERE tenant_id = r.tenant_id AND id = r.expense_id;
        PERFORM core.expense_undo(e, btrim(p_reason));
    END IF;
    UPDATE hr.pay_runs SET reopened_at = now(), reopened_by = core.current_user_id(), reason = btrim(p_reason), paid_on = NULL, paid_by = NULL WHERE tenant_id = r.tenant_id AND id = p_id;
    PERFORM core.audit('payroll.reopened', 'pay_run', p_id, jsonb_build_object('month', r.month, 'wasPaid', r.paid_on, 'reason', p_reason), r.branch_id);
    PERFORM core.emit('attendance.changed', '{}', r.branch_id);
END $$;

-- One expense for everybody together, so that who may see expenses does not see single salaries.
CREATE OR REPLACE FUNCTION app.payroll_pay(p_id uuid, p_version int, p_day date, p_method uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE r hr.pay_runs%ROWTYPE; e bill.expenses%ROWTYPE; v_total numeric; v_key uuid := uuidv7();
BEGIN
    PERFORM core.assert_team(true, NULL, 'payroll.manage');
    SELECT * INTO r FROM hr.pay_runs WHERE tenant_id = core.current_tenant() AND id = p_id AND branch_id = ANY (core.my_branch_ids()) FOR UPDATE;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'month'); END IF;
    IF r.version <> p_version OR r.reopened_at IS NOT NULL OR r.paid_on IS NOT NULL THEN PERFORM core.raise_stale(true, 'month'); END IF;
    PERFORM core.payment_method(p_method);
    PERFORM core.assert_spending_day(r.branch_id, p_day);
    SELECT sum(net) INTO v_total FROM hr.pay_slips WHERE tenant_id = r.tenant_id AND run_id = p_id;
    IF v_total > 0 THEN
        e := core.expense_add(v_key, r.branch_id, p_day, 'salaries', v_total, 'Salaries ' || to_char(r.month, 'FMMonth YYYY'), 'payroll');
        PERFORM core.expense_pay(e, v_key, p_day, v_total, p_method, NULL);
    END IF;
    UPDATE hr.pay_runs SET paid_on = p_day, paid_by = core.current_user_id(), method_id = p_method, expense_id = e.id WHERE tenant_id = r.tenant_id AND id = p_id;
    PERFORM core.audit('payroll.paid', 'pay_run', p_id, jsonb_build_object('month', r.month, 'day', p_day), r.branch_id);
    PERFORM core.emit('attendance.changed', '{}', r.branch_id);
END $$;

-- ---- A slip on paper: the person's own, or for who runs the payroll ------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.payslip_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE l hr.pay_slips%ROWTYPE; r hr.pay_runs%ROWTYPE;
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_staff();
    PERFORM core.assert_feature('payroll');
    SELECT * INTO l FROM hr.pay_slips WHERE tenant_id = core.current_tenant() AND id = p_id;
    SELECT * INTO r FROM hr.pay_runs WHERE tenant_id = core.current_tenant() AND id = l.run_id AND reopened_at IS NULL;
    IF r.id IS NULL OR (l.user_id <> core.current_user_id() AND NOT (core.has_permission('payroll.manage') AND r.branch_id = ANY (core.my_branch_ids()))) THEN PERFORM core.raise_stale(false, 'payslip'); END IF;
    RETURN l.detail || jsonb_build_object('slipId', l.id, 'month', r.month, 'paidOn', r.paid_on, 'clinic', (SELECT t.name FROM core.tenants t WHERE t.id = r.tenant_id), 'legalName', core.tenant_settings(r.tenant_id) #>> '{profile,legalName}',
        'branch', (SELECT name FROM core.branches WHERE id = r.branch_id), 'address', (SELECT address FROM core.branches WHERE id = r.branch_id));
END $$;

CREATE OR REPLACE FUNCTION app.my_payslips_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_staff();
    PERFORM core.assert_feature('payroll');
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'month', r.month, 'net', l.net::text, 'paidOn', r.paid_on) ORDER BY r.month DESC), '[]') FROM hr.pay_slips l JOIN hr.pay_runs r ON r.tenant_id = l.tenant_id AND r.id = l.run_id AND r.reopened_at IS NULL
             WHERE l.tenant_id = core.current_tenant() AND l.user_id = core.current_user_id());
END $$;
COMMIT;
