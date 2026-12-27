-- =============================================================================
-- Reports about stock and the pharmacy (docs 1.7: IN-11, PH-10, RP-4), and what the goods cost
-- for the estimated profit (RP-8). Every day is the branch's own day.
-- Owned by rivecore_exec, so bound by RLS. Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on

-- ---- Internal, SECURITY INVOKER: under RLS as the calling function's owner -----------------------
BEGIN;
-- What left for good at what was paid for it: sold, used, damaged, lost. A return or a found item takes it back.
CREATE OR REPLACE FUNCTION core.goods_cost(p_branches uuid[], p_from date, p_to date) RETURNS TABLE (branch_id uuid, day date, item_id uuid, sold boolean, quantity numeric, cost numeric)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT x.branch_id, x.day, x.item_id, x.kind <> 'adjustment', -x.quantity, -x.quantity * b.unit_cost FROM inv.stock_ledger x JOIN inv.batches b ON b.tenant_id = x.tenant_id AND b.id = x.batch_id
     WHERE x.tenant_id = core.current_tenant() AND x.kind IN ('dispense', 'sale', 'patient_return', 'adjustment') AND x.day BETWEEN p_from AND p_to AND x.branch_id = ANY (p_branches)
$$;

CREATE OR REPLACE FUNCTION core.assert_stock_report(p_from date, p_to date) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_stock('inventory.view', false);
    IF p_from > p_to OR p_to - p_from > 1100 THEN RAISE EXCEPTION 'Choose at most three years' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
END $$;

SET LOCAL ROLE rivecore_exec;

-- What is there now and what it cost.
CREATE OR REPLACE FUNCTION app.report_stock(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_b uuid[];
BEGIN
    PERFORM core.assert_stock('inventory.view', false);
    v_b := core.report_branches(p_branch);
    RETURN (
        WITH s AS (SELECT b.name AS branch, i.kind, core.item_label(i) AS name, i.unit, x.quantity + x.expired AS quantity, round(x.value, 2) AS value, x.low
                     FROM unnest(v_b) v (id) JOIN core.branches b ON b.tenant_id = v_t AND b.id = v.id CROSS JOIN LATERAL core.branch_stock(v_t, v.id) x JOIN inv.items i ON i.tenant_id = v_t AND i.id = x.item_id)
        SELECT jsonb_build_object('value', coalesce(sum(value), 0.00)::text,
            -- Sent and not yet received: in no branch, but still the clinic's.
            'onTheWay', (SELECT round(coalesce(sum(-x.quantity * b.unit_cost), 0), 2)::text FROM inv.stock_documents d JOIN inv.stock_ledger x ON x.tenant_id = v_t AND x.document_id = d.id JOIN inv.batches b ON b.tenant_id = v_t AND b.id = x.batch_id
                           WHERE d.tenant_id = v_t AND d.kind = 'transfer' AND d.received_at IS NULL AND d.branch_id = ANY (v_b)),
            'byKind', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'value', value::text) ORDER BY value DESC), '[]') FROM (SELECT kind, sum(value) AS value FROM s GROUP BY 1) k),
            'rows', coalesce(jsonb_agg(jsonb_build_object('branch', branch, 'name', name, 'unit', unit, 'quantity', trim_scale(quantity)::text, 'value', value::text, 'low', low) ORDER BY branch, lower(name)) FILTER (WHERE quantity > 0 OR low), '[]')) FROM s);
END $$;

-- Expired, or soon: within the clinic's number of days.
CREATE OR REPLACE FUNCTION app.report_expiry(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_b uuid[]; v_days int := (core.tenant_settings(core.current_tenant()) #>> '{inventory,expiryDays}')::int;
BEGIN
    PERFORM core.assert_stock('inventory.view', false);
    v_b := core.report_branches(p_branch);
    RETURN (
        WITH s AS (SELECT br.name AS branch, l.name AS location, core.item_label(i) AS name, i.unit, b.number, b.expires_on, x.quantity, round(x.quantity * b.unit_cost, 2) AS value, b.expires_on < core.branch_today(l.branch_id) AS expired
                     FROM inv.stock_locations l JOIN core.branches br ON br.tenant_id = v_t AND br.id = l.branch_id JOIN inv.stock_balances x ON x.tenant_id = v_t AND x.location_id = l.id AND x.quantity > 0
                     JOIN inv.batches b ON b.tenant_id = v_t AND b.id = x.batch_id JOIN inv.items i ON i.tenant_id = v_t AND i.id = x.item_id
                    WHERE l.tenant_id = v_t AND l.branch_id = ANY (v_b) AND b.expires_on <= core.branch_today(l.branch_id) + v_days)
        SELECT jsonb_build_object('days', v_days, 'expired', coalesce(sum(value) FILTER (WHERE expired), 0.00)::text, 'expiring', coalesce(sum(value) FILTER (WHERE NOT expired), 0.00)::text,
            'rows', coalesce(jsonb_agg(jsonb_build_object('branch', branch, 'location', location, 'name', name, 'unit', unit, 'batch', number, 'expiresOn', expires_on, 'quantity', trim_scale(quantity)::text, 'value', value::text, 'expired', expired) ORDER BY expires_on, lower(name)), '[]')) FROM s);
END $$;

-- What was there, came, went, and is there: for each item.
CREATE OR REPLACE FUNCTION app.report_movement(p_branch uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_b uuid[];
BEGIN
    PERFORM core.assert_stock_report(p_from, p_to);
    v_b := core.report_branches(p_branch);
    RETURN (
        WITH m AS (SELECT item_id, coalesce(sum(quantity) FILTER (WHERE day < p_from), 0) AS opening, coalesce(sum(quantity) FILTER (WHERE day >= p_from AND kind = 'receipt'), 0) AS received,
                          coalesce(-sum(quantity) FILTER (WHERE day >= p_from AND kind IN ('dispense', 'sale', 'patient_return')), 0) AS sold, coalesce(sum(quantity) FILTER (WHERE day >= p_from AND kind IN ('transfer_in', 'transfer_out')), 0) AS moved,
                          coalesce(sum(quantity) FILTER (WHERE day >= p_from AND kind = 'adjustment'), 0) AS adjusted, coalesce(-sum(quantity) FILTER (WHERE day >= p_from AND kind = 'supplier_return'), 0) AS returned, sum(quantity) AS closing
                     FROM inv.stock_ledger WHERE tenant_id = v_t AND branch_id = ANY (v_b) AND day <= p_to GROUP BY item_id)
        SELECT jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object('name', core.item_label(i), 'unit', i.unit, 'opening', trim_scale(m.opening)::text, 'received', trim_scale(m.received)::text, 'sold', trim_scale(m.sold)::text,
                   'moved', trim_scale(m.moved)::text, 'adjusted', trim_scale(m.adjusted)::text, 'returned', trim_scale(m.returned)::text, 'closing', trim_scale(m.closing)::text) ORDER BY lower(i.name), i.id), '[]'))
          FROM m JOIN inv.items i ON i.tenant_id = v_t AND i.id = m.item_id WHERE m.opening <> 0 OR m.closing <> 0 OR m.received <> 0 OR m.sold <> 0 OR m.moved <> 0 OR m.adjusted <> 0);
END $$;

-- What was bought, less what went back.
CREATE OR REPLACE FUNCTION app.report_purchases(p_branch uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_b uuid[];
BEGIN
    PERFORM core.assert_stock_report(p_from, p_to);
    v_b := core.report_branches(p_branch);
    RETURN (
        WITH l AS (SELECT d.supplier_id, x.item_id, x.quantity, x.quantity * b.unit_cost AS cost FROM inv.stock_documents d JOIN inv.stock_ledger x ON x.tenant_id = v_t AND x.document_id = d.id JOIN inv.batches b ON b.tenant_id = v_t AND b.id = x.batch_id
                    WHERE d.tenant_id = v_t AND d.kind IN ('receipt', 'supplier_return') AND d.day BETWEEN p_from AND p_to AND d.branch_id = ANY (v_b))
        SELECT jsonb_build_object('cost', (SELECT round(coalesce(sum(cost), 0), 2)::text FROM l),
            'bySupplier', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', s.name, 'cost', round(x.cost, 2)::text) ORDER BY x.cost DESC), '[]') FROM (SELECT supplier_id, sum(cost) AS cost FROM l GROUP BY 1) x LEFT JOIN inv.suppliers s ON s.tenant_id = v_t AND s.id = x.supplier_id),
            'byItem', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', core.item_label(i), 'unit', i.unit, 'quantity', trim_scale(x.quantity)::text, 'cost', round(x.cost, 2)::text) ORDER BY x.cost DESC), '[]')
                         FROM (SELECT item_id, sum(quantity) AS quantity, sum(cost) AS cost FROM l GROUP BY 1) x JOIN inv.items i ON i.tenant_id = v_t AND i.id = x.item_id)));
END $$;

-- What the pharmacy sold, what it cost, what is left (RP-4). Without tax, less what came back.
CREATE OR REPLACE FUNCTION app.report_pharmacy(p_branch uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_b uuid[];
BEGIN
    PERFORM core.assert_stock_report(p_from, p_to);
    PERFORM core.assert_feature('pharmacy');
    v_b := core.report_branches(p_branch);
    RETURN (
        WITH g AS (SELECT item_id, sum(quantity) AS quantity, sum(cost) AS cost FROM core.goods_cost(v_b, p_from, p_to) WHERE sold GROUP BY 1),
        r AS (SELECT item_id, sum(net) AS net FROM (
                SELECT x.item_id, l.net FROM bill.invoices i JOIN bill.invoice_items l ON l.tenant_id = v_t AND l.invoice_id = i.id AND l.source = 'dispensation' JOIN inv.dispensation_items x ON x.tenant_id = v_t AND x.id = l.dispensation_item_id
                 WHERE i.tenant_id = v_t AND i.status = 'issued' AND i.day BETWEEN p_from AND p_to AND i.branch_id = ANY (v_b)
                UNION ALL SELECT x.item_id, -k.net FROM bill.credit_notes c JOIN bill.credit_note_items k ON k.tenant_id = v_t AND k.credit_note_id = c.id JOIN bill.invoice_items l ON l.tenant_id = v_t AND l.id = k.invoice_item_id
                  JOIN inv.dispensation_items x ON x.tenant_id = v_t AND x.id = l.dispensation_item_id WHERE c.tenant_id = v_t AND c.day BETWEEN p_from AND p_to AND c.branch_id = ANY (v_b)) q GROUP BY 1),
        t AS (SELECT item_id, coalesce(g.quantity, 0) AS quantity, coalesce(r.net, 0.00) AS net, round(coalesce(g.cost, 0), 2) AS cost FROM g FULL JOIN r USING (item_id))
        SELECT jsonb_build_object('revenue', coalesce(sum(net), 0.00)::text, 'cost', coalesce(sum(cost), 0.00)::text, 'margin', coalesce(sum(net - cost), 0.00)::text,
            'prescriptions', (SELECT count(*) FROM inv.dispensations WHERE tenant_id = v_t AND prescription_id IS NOT NULL AND day BETWEEN p_from AND p_to AND branch_id = ANY (v_b)),
            'sales', (SELECT count(*) FROM inv.dispensations WHERE tenant_id = v_t AND prescription_id IS NULL AND day BETWEEN p_from AND p_to AND branch_id = ANY (v_b)),
            'rows', coalesce(jsonb_agg(jsonb_build_object('name', core.item_label(i), 'unit', i.unit, 'quantity', trim_scale(t.quantity)::text, 'revenue', t.net::text, 'cost', t.cost::text, 'margin', (t.net - t.cost)::text) ORDER BY t.net DESC, i.name), '[]'))
          FROM t JOIN inv.items i ON i.tenant_id = v_t AND i.id = t.item_id);
END $$;

-- The controlled-medicine register (PH-10): every movement with the balance of the branch. It names
-- patients, so it needs the right to see prescriptions too.
CREATE OR REPLACE FUNCTION app.report_controlled(p_branch uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_b uuid[];
BEGIN
    PERFORM core.assert_stock_report(p_from, p_to);
    PERFORM core.assert_permission('rx.view');
    v_b := core.report_branches(p_branch);
    RETURN (
        SELECT jsonb_build_object('rows', coalesce(jsonb_agg(core.local_time(x.created_at, b.timezone) || jsonb_build_object('id', x.id, 'branch', b.name, 'item', core.item_label(i), 'unit', i.unit, 'kind', x.kind, 'quantity', trim_scale(x.quantity)::text, 'balance', trim_scale(x.running)::text,
                   'batch', t.number, 'by', u.full_name, 'reason', d.reason, 'supplier', s.name, 'prescription', r.number, 'prescriber', core.practitioner_name(r.practitioner_id),
                   -- A restricted record stays closed here too (C-11).
                   'patient', CASE WHEN p.restricted THEN p.mrn ELSE p.full_name || ' (' || p.mrn || ')' END) ORDER BY lower(i.name), i.id, b.name, x.id), '[]'))
          FROM (SELECT g.*, sum(g.quantity) OVER (PARTITION BY g.branch_id, g.item_id ORDER BY g.id) AS running FROM inv.stock_ledger g JOIN inv.items c ON c.tenant_id = v_t AND c.id = g.item_id AND c.controlled
                 WHERE g.tenant_id = v_t AND g.branch_id = ANY (v_b) AND g.day <= p_to) x
          JOIN core.branches b ON b.tenant_id = v_t AND b.id = x.branch_id JOIN inv.items i ON i.tenant_id = v_t AND i.id = x.item_id JOIN inv.batches t ON t.tenant_id = v_t AND t.id = x.batch_id JOIN core.users u ON u.tenant_id = v_t AND u.id = x.created_by
          LEFT JOIN inv.stock_documents d ON d.tenant_id = v_t AND d.id = x.document_id LEFT JOIN inv.suppliers s ON s.tenant_id = v_t AND s.id = d.supplier_id
          LEFT JOIN inv.dispensation_items y ON y.tenant_id = v_t AND y.id = x.dispensation_item_id LEFT JOIN inv.dispensations o ON o.tenant_id = v_t AND o.id = y.dispensation_id
          LEFT JOIN emr.prescriptions r ON r.tenant_id = v_t AND r.id = o.prescription_id LEFT JOIN patient.patients p ON p.tenant_id = v_t AND p.id = o.patient_id
         WHERE x.day >= p_from);
END $$;

COMMIT;
