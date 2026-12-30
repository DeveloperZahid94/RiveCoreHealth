-- =============================================================================
-- Financial reports (docs 1.7: BL-8, RP-3, RP-6, RP-8). Revenue is what was invoiced, without tax,
-- less credit notes. Collections are what was paid, less what was given back. Every day is the
-- branch's own day (F-8). An export is written to the audit log.
-- Owned by rivecore_exec, so bound by RLS. Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on

-- ---- Internal, SECURITY INVOKER: under RLS as the calling function's owner -----------------------
BEGIN;
-- One branch, or all of the person's branches.
CREATE OR REPLACE FUNCTION core.report_branches(p_branch uuid) RETURNS uuid[]
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_branch IS NULL THEN RETURN core.my_branch_ids(); END IF;
    PERFORM core.assert_branch(p_branch);
    RETURN ARRAY[p_branch];
END $$;

CREATE OR REPLACE FUNCTION core.assert_finance(p_from date, p_to date) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_feature('billing');
    PERFORM core.assert_permission('report.finance');
    IF p_from > p_to OR p_to - p_from > 1100 THEN RAISE EXCEPTION 'Choose at most three years' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
END $$;

-- Every line that adds to revenue or takes from it, on the day it counts. Not what was owed before the clinic came.
CREATE OR REPLACE FUNCTION core.revenue_lines(p_branches uuid[], p_from date, p_to date)
RETURNS TABLE (branch_id uuid, day date, practitioner_id uuid, name text, quantity numeric, net numeric, tax numeric, reduction numeric, credit numeric)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT i.branch_id, i.day, l.practitioner_id, l.name, l.quantity, l.net, l.tax, l.reduction, 0.00
      FROM bill.invoices i JOIN bill.invoice_items l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
     WHERE i.tenant_id = core.current_tenant() AND i.status = 'issued' AND i.kind <> 'opening' AND i.day BETWEEN p_from AND p_to AND i.branch_id = ANY (p_branches)
    UNION ALL
    SELECT c.branch_id, c.day, l.practitioner_id, l.name, 0, -x.net, -x.tax, 0.00, x.net
      FROM bill.credit_notes c JOIN bill.credit_note_items x ON x.tenant_id = c.tenant_id AND x.credit_note_id = c.id JOIN bill.invoice_items l ON l.tenant_id = c.tenant_id AND l.id = x.invoice_item_id
      JOIN bill.invoices i ON i.tenant_id = c.tenant_id AND i.id = c.invoice_id AND i.kind <> 'opening'
     WHERE c.tenant_id = core.current_tenant() AND c.day BETWEEN p_from AND p_to AND c.branch_id = ANY (p_branches)
$$;

SET LOCAL ROLE rivecore_exec;

CREATE OR REPLACE FUNCTION app.report_revenue(p_branch uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_b uuid[]; v_result jsonb;
BEGIN
    PERFORM core.assert_finance(p_from, p_to);
    v_b := core.report_branches(p_branch);
    WITH l AS MATERIALIZED (SELECT * FROM core.revenue_lines(v_b, p_from, p_to))
    SELECT jsonb_build_object(
        'revenue', (SELECT coalesce(sum(net), 0.00)::text FROM l), 'tax', (SELECT coalesce(sum(tax), 0.00)::text FROM l),
        'discounts', (SELECT coalesce(sum(reduction), 0.00)::text FROM l), 'credits', (SELECT coalesce(sum(credit), 0.00)::text FROM l),
        'refunds', (SELECT coalesce(sum(amount), 0.00)::text FROM bill.refunds WHERE tenant_id = v_t AND kind = 'refund' AND day BETWEEN p_from AND p_to AND branch_id = ANY (v_b)),
        'invoices', (SELECT count(*) FROM bill.invoices WHERE tenant_id = v_t AND status = 'issued' AND kind <> 'opening' AND day BETWEEN p_from AND p_to AND branch_id = ANY (v_b)),
        'byService', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', name, 'quantity', trim_scale(quantity)::text, 'revenue', net::text) ORDER BY net DESC, name), '[]')
                        FROM (SELECT name, sum(quantity) AS quantity, sum(net) AS net FROM l GROUP BY name) x),
        'byPractitioner', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', core.practitioner_name(practitioner_id), 'revenue', net::text) ORDER BY net DESC), '[]')
                             FROM (SELECT practitioner_id, sum(net) AS net FROM l GROUP BY practitioner_id) x),
        'byBranch', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', b.name, 'revenue', x.net::text) ORDER BY x.net DESC), '[]')
                       FROM (SELECT branch_id, sum(net) AS net FROM l GROUP BY branch_id) x JOIN core.branches b ON b.tenant_id = v_t AND b.id = x.branch_id)) INTO v_result;
    RETURN v_result;
END $$;

-- Who took how much in which way (BL-8). Without the finance permission: only what I took myself.
CREATE OR REPLACE FUNCTION app.report_collections(p_branch uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_b uuid[]; v_all boolean := core.has_permission('report.finance');
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_feature('billing');
    IF NOT v_all AND NOT core.sells_goods() THEN PERFORM core.assert_permission('billing.collect'); END IF;
    v_b := core.report_branches(p_branch);
    RETURN (
        WITH moves AS (
            SELECT branch_id, created_by, method_name, amount AS taken, 0.00 AS given FROM bill.payments WHERE tenant_id = v_t AND day BETWEEN p_from AND p_to AND branch_id = ANY (v_b)
            UNION ALL SELECT branch_id, created_by, method_name, 0.00, amount FROM bill.refunds WHERE tenant_id = v_t AND day BETWEEN p_from AND p_to AND branch_id = ANY (v_b)),
        mine AS (SELECT * FROM moves WHERE v_all OR created_by = core.current_user_id())
        SELECT jsonb_build_object('onlyMine', NOT v_all, 'taken', (SELECT coalesce(sum(taken), 0.00)::text FROM mine), 'givenBack', (SELECT coalesce(sum(given), 0.00)::text FROM mine), 'net', (SELECT coalesce(sum(taken - given), 0.00)::text FROM mine),
            'byMethod', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', method_name, 'taken', taken::text, 'givenBack', given::text, 'net', (taken - given)::text) ORDER BY method_name), '[]')
                           FROM (SELECT method_name, sum(taken) AS taken, sum(given) AS given FROM mine GROUP BY 1) x),
            'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('branch', b.name, 'person', u.full_name, 'method', x.method_name, 'count', x.n, 'taken', x.taken::text, 'givenBack', x.given::text, 'net', (x.taken - x.given)::text)
                                        ORDER BY b.name, u.full_name, x.method_name), '[]')
                       FROM (SELECT branch_id, created_by, method_name, count(*) FILTER (WHERE taken > 0) AS n, sum(taken) AS taken, sum(given) AS given FROM mine GROUP BY 1, 2, 3) x
                       JOIN core.branches b ON b.tenant_id = v_t AND b.id = x.branch_id JOIN core.users u ON u.tenant_id = v_t AND u.id = x.created_by)));
END $$;

-- Who owes what, and for how long. Reception follows it up, so they may see it too.
CREATE OR REPLACE FUNCTION app.report_outstanding(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_b uuid[];
BEGIN
    PERFORM core.assert_reads_bills();
    v_b := core.report_branches(p_branch);
    RETURN (
        WITH due AS (SELECT i.patient_id, i.total - i.credited - i.paid AS due, b.today - i.day AS age
                       FROM bill.invoices i JOIN (SELECT id, core.branch_today(id) AS today FROM unnest(v_b) id) b ON b.id = i.branch_id
                      WHERE i.tenant_id = v_t AND i.status = 'issued' AND i.paid <> i.total - i.credited AND i.branch_id = ANY (v_b)),
        people AS (SELECT patient_id, sum(due) AS total, coalesce(sum(due) FILTER (WHERE age <= 30), 0.00) AS d30, coalesce(sum(due) FILTER (WHERE age BETWEEN 31 AND 60), 0.00) AS d60,
                          coalesce(sum(due) FILTER (WHERE age BETWEEN 61 AND 90), 0.00) AS d90, coalesce(sum(due) FILTER (WHERE age > 90), 0.00) AS older FROM due GROUP BY 1)
        SELECT jsonb_build_object('owed', (SELECT coalesce(sum(due) FILTER (WHERE due > 0), 0.00)::text FROM due), 'owedToPatients', (SELECT coalesce(-sum(due) FILTER (WHERE due < 0), 0.00)::text FROM due),
            'patients', (SELECT count(*) FROM people),
            'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('patient', CASE WHEN p.id IS NOT NULL THEN core.patient_line(p) END, 'days30', x.d30::text, 'days60', x.d60::text, 'days90', x.d90::text, 'older', x.older::text, 'total', x.total::text) ORDER BY x.total DESC, p.full_name), '[]')
                       FROM (SELECT * FROM people ORDER BY total DESC LIMIT 1000) x LEFT JOIN patient.patients p ON p.tenant_id = v_t AND p.id = x.patient_id)));
END $$;

-- An estimate, month by month (RP-8). Goods cost what was paid for them, on the day they left for good.
CREATE OR REPLACE FUNCTION app.report_profit(p_branch uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_b uuid[]; v_from date := date_trunc('month', p_from)::date; v_to date := (date_trunc('month', p_to) + interval '1 month')::date - 1;
BEGIN
    PERFORM core.assert_finance(v_from, v_to);
    v_b := core.report_branches(p_branch);
    RETURN (
        WITH m AS (SELECT d::date AS month FROM generate_series(v_from, v_to, interval '1 month') d),
        r AS (SELECT date_trunc('month', day)::date AS month, sum(net) AS revenue FROM core.revenue_lines(v_b, v_from, v_to) GROUP BY 1),
        x AS (SELECT date_trunc('month', day)::date AS month, category, sum(amount) AS amount FROM bill.expenses WHERE tenant_id = v_t AND day BETWEEN v_from AND v_to AND branch_id = ANY (v_b) GROUP BY 1, 2),
        g AS (SELECT date_trunc('month', day)::date AS month, round(sum(cost), 2) AS goods FROM core.goods_cost(v_b, v_from, v_to) GROUP BY 1),
        t AS (SELECT m.month, coalesce(r.revenue, 0.00) AS revenue, coalesce(g.goods, 0.00) AS goods, coalesce((SELECT sum(amount) FROM x WHERE x.month = m.month), 0.00) AS expenses FROM m LEFT JOIN r USING (month) LEFT JOIN g USING (month))
        SELECT jsonb_build_object('revenue', sum(revenue)::text, 'costOfGoods', sum(goods)::text, 'expenses', sum(expenses)::text, 'profit', sum(revenue - goods - expenses)::text,
            'months', jsonb_agg(jsonb_build_object('month', to_char(month, 'YYYY-MM'), 'revenue', revenue::text, 'costOfGoods', goods::text, 'expenses', expenses::text, 'profit', (revenue - goods - expenses)::text) ORDER BY month),
            'byCategory', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', k.name, 'amount', c.amount::text) ORDER BY c.amount DESC), '[]') FROM (SELECT category, sum(amount) AS amount FROM x GROUP BY 1) c JOIN bill.expense_categories k ON k.tenant_id = v_t AND k.code = c.category WHERE c.amount <> 0))
        FROM t);
END $$;

-- The same numbers for a file. Each report checks its own permission; the export is remembered (RP-6).
DROP FUNCTION IF EXISTS app.report_export(text, uuid, date, date); -- it had no person before
CREATE OR REPLACE FUNCTION app.report_export(p_kind text, p_branch uuid, p_from date, p_to date, p_person uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_data jsonb;
BEGIN
    PERFORM core.assert_not_guest();
    v_data := CASE p_kind WHEN 'revenue' THEN app.report_revenue(p_branch, p_from, p_to) WHEN 'collections' THEN app.report_collections(p_branch, p_from, p_to)
                          WHEN 'outstanding' THEN app.report_outstanding(p_branch) WHEN 'profit' THEN app.report_profit(p_branch, p_from, p_to)
                          WHEN 'prescriptions' THEN app.prescription_report_get(p_from, p_to, p_branch, NULL)
                          WHEN 'stock' THEN app.report_stock(p_branch) WHEN 'expiry' THEN app.report_expiry(p_branch) WHEN 'movement' THEN app.report_movement(p_branch, p_from, p_to)
                          WHEN 'purchases' THEN app.report_purchases(p_branch, p_from, p_to) WHEN 'pharmacy' THEN app.report_pharmacy(p_branch, p_from, p_to) WHEN 'controlled' THEN app.report_controlled(p_branch, p_from, p_to)
                          WHEN 'appointments' THEN app.report_appointments(p_branch, p_from, p_to) WHEN 'patients' THEN app.report_patients(p_branch, p_from, p_to)
                          WHEN 'branches' THEN app.report_branches(p_from, p_to) WHEN 'trends' THEN app.report_trends(p_branch, p_from, p_to)
                          WHEN 'expenses' THEN app.report_expenses(p_branch, p_from, p_to) WHEN 'attendance' THEN app.attendance_month_get(p_branch, p_from) WHEN 'team_attendance' THEN app.report_attendance(p_branch, p_from, p_to, p_person) WHEN 'salaries' THEN app.payroll_get(p_branch, p_from) END;
    IF v_data IS NULL THEN RAISE EXCEPTION 'Unknown report' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
    PERFORM core.audit('report.exported', 'report', NULL, jsonb_strip_nulls(jsonb_build_object('report', p_kind, 'from', p_from, 'to', p_to, 'person', p_person)), p_branch);
    RETURN v_data;
END $$;

COMMIT;
