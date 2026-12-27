-- =============================================================================
-- Invoices, payments, credit notes, refunds, expenses (docs 1.7, BL-1 to BL-9; rules F-1 to F-8).
-- The database calculates every amount. Everything about one patient's money first locks the
-- patient, so two payments, or a payment and a merge, cannot meet.
-- Owned by rivecore_exec, so bound by RLS. Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on

-- ---- Internal, SECURITY INVOKER: under RLS as the calling function's owner -----------------------
BEGIN;
-- Everyone who works with invoices may read them; so may the people who read the financial reports.
CREATE OR REPLACE FUNCTION core.reads_bills() RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT core.has_feature('billing') AND (core.has_permission('billing.create') OR core.has_permission('billing.collect') OR core.has_permission('report.finance')) $$;

CREATE OR REPLACE FUNCTION core.assert_reads_bills() RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_feature('billing');
    IF NOT core.reads_bills() THEN PERFORM core.assert_permission('billing.create'); END IF;
END $$;

CREATE OR REPLACE FUNCTION core.billing_setting(p_name text) RETURNS text
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT core.tenant_settings(core.current_tenant()) -> 'billing' ->> p_name $$;

-- What stays to be paid. Below zero: the clinic owes the patient.
CREATE OR REPLACE FUNCTION core.invoice_due(i bill.invoices) RETURNS numeric
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE WHEN i.status = 'issued' THEN i.total - i.credited - i.paid ELSE 0.00 END $$;

CREATE OR REPLACE FUNCTION core.invoice_status(i bill.invoices) RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE WHEN i.status <> 'issued' THEN i.status WHEN i.total > 0 AND i.credited = i.total THEN 'credited'
                WHEN i.total - i.credited - i.paid <= 0 THEN 'paid' WHEN i.paid > 0 THEN 'partly_paid' ELSE 'issued' END
$$;

CREATE OR REPLACE FUNCTION core.patient_balance(p_patient uuid) RETURNS numeric
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce(sum(core.invoice_due(i)), 0.00) FROM bill.invoices i
     WHERE i.tenant_id = core.current_tenant() AND i.patient_id = p_patient AND i.status = 'issued' AND i.paid <> i.total - i.credited
$$;

CREATE OR REPLACE FUNCTION core.invoice_line(i bill.invoices) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', i.id, 'kind', i.kind, 'status', core.invoice_status(i), 'number', i.number,
        'day', coalesce(i.day, (i.created_at AT TIME ZONE b.timezone)::date), 'branchId', i.branch_id, 'branch', b.name,
        'patient', (SELECT core.patient_line(p) FROM patient.patients p WHERE p.tenant_id = i.tenant_id AND p.id = i.patient_id),
        'total', i.total::text, 'paid', i.paid::text, 'credited', i.credited::text, 'due', core.invoice_due(i)::text, 'mine', i.branch_id = ANY (core.my_branch_ids()))
    FROM core.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id
$$;

-- The top of an invoice or receipt: kept with it, so a reprint looks the same after a move.
CREATE OR REPLACE FUNCTION core.bill_head(p_branch uuid, p_patient uuid) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('clinic', t.name, 'hasLogo', t.logo_file_id IS NOT NULL, 'legalName', s.v #>> '{profile,legalName}', 'taxNumber', s.v #>> '{profile,taxNumber}', 'branch', b.name, 'address', b.address,
        'phone', coalesce(b.phone, s.v #>> '{profile,phone}'), 'patient', p.full_name, 'mrn', p.mrn, 'patientAddress', p.address)
    FROM core.tenants t CROSS JOIN LATERAL (SELECT core.tenant_settings(t.id) AS v) s
    JOIN core.branches b ON b.tenant_id = t.id AND b.id = p_branch LEFT JOIN patient.patients p ON p.tenant_id = t.id AND p.id = p_patient
    WHERE t.id = core.current_tenant()
$$;

-- Locks the patient, then the invoice, always in this order. p_version NULL: any.
CREATE OR REPLACE FUNCTION core.invoice_take(p_id uuid, p_permission text, p_version int) RETURNS bill.invoices
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_patient uuid; i bill.invoices%ROWTYPE;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_feature('billing');
    PERFORM core.assert_permission(p_permission);
    SELECT patient_id INTO v_patient FROM bill.invoices WHERE tenant_id = v_t AND id = p_id AND branch_id = ANY (core.my_branch_ids());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'invoice'); END IF;
    IF v_patient IS NOT NULL THEN PERFORM core.assert_patient_change(v_patient, p_permission); END IF; -- a sale at the counter has none
    SELECT * INTO i FROM bill.invoices WHERE tenant_id = v_t AND id = p_id FOR UPDATE;
    IF i.patient_id IS DISTINCT FROM v_patient OR (p_version IS NOT NULL AND i.version <> p_version) THEN PERFORM core.raise_stale(true, 'invoice'); END IF;
    RETURN i;
END $$;

CREATE OR REPLACE FUNCTION core.assert_draft(i bill.invoices) RETURNS void
LANGUAGE plpgsql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF i.status <> 'draft' THEN RAISE EXCEPTION 'This invoice is locked. Correct it with a credit note.' USING ERRCODE = 'RC422', HINT = 'invoice_locked'; END IF;
END $$;

CREATE OR REPLACE FUNCTION core.assert_issued(i bill.invoices) RETURNS void
LANGUAGE plpgsql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF i.status <> 'issued' THEN RAISE EXCEPTION 'Issue the invoice first' USING ERRCODE = 'RC422', HINT = 'invoice_not_issued'; END IF;
END $$;

CREATE OR REPLACE FUNCTION core.payment_method(p_id uuid) RETURNS bill.payment_methods
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE m bill.payment_methods%ROWTYPE;
BEGIN
    SELECT * INTO m FROM bill.payment_methods WHERE tenant_id = core.current_tenant() AND id = p_id AND archived_at IS NULL;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'payment method'); END IF;
    RETURN m;
END $$;

-- Writes the lines of a draft and its totals. Name and tax of a service come from the price list;
-- its price can be changed, and less than the list counts as a discount (F-2, F-7).
CREATE OR REPLACE FUNCTION core.invoice_write(p_id uuid, p_items jsonb, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); i bill.invoices%ROWTYPE; v_agreed numeric; v_list numeric; v_old_list numeric; v_reduction numeric; v_by uuid; v_reason text := nullif(btrim(p_reason), ''); v_limit numeric := core.billing_setting('discountLimit')::numeric;
BEGIN
    SELECT * INTO STRICT i FROM bill.invoices WHERE tenant_id = v_t AND id = p_id;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) x WHERE x ->> 'serviceId' IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM clinic.services s WHERE s.tenant_id = v_t AND s.id = (x ->> 'serviceId')::uuid
               AND (s.archived_at IS NULL OR EXISTS (SELECT 1 FROM bill.invoice_items o WHERE o.tenant_id = v_t AND o.invoice_id = p_id AND o.service_id = s.id)
                    OR EXISTS (SELECT 1 FROM emr.encounter_procedures e WHERE e.tenant_id = v_t AND e.encounter_id = i.encounter_id AND e.service_id = s.id)))) THEN
        PERFORM core.raise_stale(false, 'service');
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) x WHERE x ->> 'serviceId' IS NULL AND x ->> 'taxRateId' IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM bill.tax_rates r WHERE r.tenant_id = v_t AND r.id = (x ->> 'taxRateId')::uuid
               AND (r.archived_at IS NULL OR EXISTS (SELECT 1 FROM bill.invoice_items o WHERE o.tenant_id = v_t AND o.invoice_id = p_id AND o.tax_rate_id = r.id)))) THEN
        PERFORM core.raise_stale(false, 'tax');
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) x WHERE (x ->> 'quantity')::numeric * (x ->> 'unitPrice')::numeric > 99999999.99) THEN
        RAISE EXCEPTION 'The amount is too large' USING ERRCODE = 'RC422', HINT = 'amount_too_large';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) x WHERE x ->> 'discount' NOT LIKE '%\%' AND (x ->> 'discount')::numeric > round((x ->> 'quantity')::numeric * coalesce((x ->> 'unitPrice')::numeric, 0), 2)) THEN
        RAISE EXCEPTION 'A discount cannot be more than the price' USING ERRCODE = 'RC422', HINT = 'discount_too_large';
    END IF;

    SELECT coalesce(sum(greatest(round(quantity * list_price, 2), round(quantity * unit_price, 2))), 0) INTO v_old_list FROM bill.invoice_items WHERE tenant_id = v_t AND invoice_id = p_id;
    DELETE FROM bill.invoice_items WHERE tenant_id = v_t AND invoice_id = p_id;
    INSERT INTO bill.invoice_items (tenant_id, invoice_id, position, source, service_id, practitioner_id, name, quantity, list_price, unit_price, discount_rate, discount, reduction,
                                    tax_rate_id, tax_name, tax_rate, net, tax, total, procedure_id)
    SELECT v_t, p_id, l.n, CASE WHEN s.id IS NULL THEN 'manual' ELSE 'service' END, s.id, i.practitioner_id, coalesce(s.name || coalesce(' (' || core.tooth_text(p.tooth, p.surfaces) || ')', ''), btrim(l.x ->> 'name')), a.quantity, CASE WHEN pi.id IS NULL THEN s.price ELSE pi.list_price END, a.price, a.rate, b.discount,
           greatest(b.discount, round(a.quantity * coalesce(CASE WHEN pi.id IS NULL THEN s.price ELSE pi.list_price END, 0), 2) - (b.gross - b.discount), 0), r.id, r.name, coalesce(r.rate, 0), CASE WHEN i.taxes_included THEN b.base - c.tax ELSE b.base END, c.tax, CASE WHEN i.taxes_included THEN b.base ELSE b.base + c.tax END, p.id
      FROM jsonb_array_elements(p_items) WITH ORDINALITY l (x, n)
      LEFT JOIN clinic.services s ON s.tenant_id = v_t AND s.id = (l.x ->> 'serviceId')::uuid
      -- What was done in the visit: on which tooth, and at which price when the patient agreed to a plan.
      LEFT JOIN emr.encounter_procedures p ON p.tenant_id = v_t AND p.id = (l.x ->> 'procedureId')::uuid AND p.encounter_id = i.encounter_id AND p.service_id = s.id
      LEFT JOIN emr.treatment_plan_items pi ON pi.tenant_id = v_t AND pi.id = p.plan_item_id
      LEFT JOIN bill.tax_rates r ON r.tenant_id = v_t AND r.id = CASE WHEN s.id IS NULL THEN (l.x ->> 'taxRateId')::uuid ELSE s.tax_rate_id END
      CROSS JOIN LATERAL (SELECT (l.x ->> 'quantity')::numeric(10,2) AS quantity, (l.x ->> 'unitPrice')::numeric(12,2) AS price,
                                 CASE WHEN l.x ->> 'discount' LIKE '%\%' THEN rtrim(l.x ->> 'discount', '%')::numeric(5,2) END AS rate) a
      CROSS JOIN LATERAL (SELECT g.gross, g.discount, g.gross - g.discount AS base FROM (SELECT round(a.quantity * coalesce(a.price, 0), 2) AS gross,
                                 CASE WHEN a.rate IS NOT NULL THEN round(round(a.quantity * coalesce(a.price, 0), 2) * a.rate / 100, 2) ELSE coalesce((l.x ->> 'discount')::numeric(12,2), 0) END AS discount) g) b
      CROSS JOIN LATERAL (SELECT core.line_tax(b.base, coalesce(r.rate, 0), i.taxes_included) AS tax) c;

    SELECT coalesce(sum(greatest(round(quantity * list_price, 2), round(quantity * unit_price, 2))), 0), coalesce(sum(reduction), 0) INTO v_list, v_reduction
      FROM bill.invoice_items WHERE tenant_id = v_t AND invoice_id = p_id;
    -- What was agreed in a plan was allowed when the plan was made: for what was done, and once.
    SELECT coalesce(sum(least(l.reduction, greatest(round(least(l.quantity, p.quantity) * (pi.list_price - pi.price), 2), 0))), 0) INTO v_agreed
      FROM (SELECT DISTINCT ON (y.procedure_id) y.* FROM bill.invoice_items y WHERE y.tenant_id = v_t AND y.invoice_id = p_id AND y.procedure_id IS NOT NULL ORDER BY y.procedure_id, y.position) l JOIN emr.encounter_procedures p ON p.tenant_id = v_t AND p.id = l.procedure_id JOIN emr.treatment_plan_items pi ON pi.tenant_id = v_t AND pi.id = p.plan_item_id
     WHERE l.tenant_id = v_t AND l.invoice_id = p_id;
    IF (v_reduction - v_agreed) * 100 > v_list * v_limit THEN
        IF core.has_permission('billing.discount') THEN v_by := core.current_user_id();
        -- What somebody with the permission allowed stays allowed, as long as neither the amount nor the share grows.
        ELSIF i.discount_by IS NOT NULL AND v_reduction <= i.reduction AND v_reduction * v_old_list <= i.reduction * v_list THEN v_by := i.discount_by; v_reason := i.discount_reason;
        ELSE RAISE EXCEPTION 'A discount of more than % percent needs a manager', trim_scale(v_limit) USING ERRCODE = 'RC403', HINT = 'discount_limit';
        END IF;
        IF v_reason IS NULL THEN RAISE EXCEPTION 'Give a reason for this discount' USING ERRCODE = 'RC422', HINT = 'discount_reason'; END IF;
    END IF;
    UPDATE bill.invoices x SET (gross, discount, reduction, net, tax, total) = (
               SELECT coalesce(sum(round(quantity * coalesce(unit_price, 0), 2)), 0), coalesce(sum(discount), 0), coalesce(sum(reduction), 0), coalesce(sum(net), 0), coalesce(sum(tax), 0), coalesce(sum(total), 0)
                 FROM bill.invoice_items WHERE tenant_id = v_t AND invoice_id = p_id),
           discount_by = v_by, discount_reason = CASE WHEN v_reduction > 0 THEN v_reason END
     WHERE x.tenant_id = v_t AND x.id = p_id;
END $$;

-- The tax in, or on top of, an amount after discount.
CREATE OR REPLACE FUNCTION core.line_tax(p_base numeric, p_rate numeric, p_included boolean) RETURNS numeric
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE WHEN p_included THEN p_base - round(p_base * 100 / (100 + p_rate), 2) ELSE round(p_base * p_rate / 100, 2) END $$;

-- Numbers and locks a draft. The caller checked the permission and holds the invoice.
CREATE OR REPLACE FUNCTION core.invoice_give_number(i bill.invoices) RETURNS text
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_number text;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM bill.invoice_items WHERE tenant_id = i.tenant_id AND invoice_id = i.id) THEN
        RAISE EXCEPTION 'Add at least one line' USING ERRCODE = 'RC422', HINT = 'invoice_empty';
    END IF;
    IF EXISTS (SELECT 1 FROM bill.invoice_items WHERE tenant_id = i.tenant_id AND invoice_id = i.id AND unit_price IS NULL) THEN
        RAISE EXCEPTION 'A line has no price yet' USING ERRCODE = 'RC422', HINT = 'price_missing';
    END IF;
    v_number := core.next_number('invoice');
    UPDATE bill.invoices SET status = 'issued', number = v_number, day = core.branch_today(branch_id), issued_at = now(), issued_by = core.current_user_id(),
           head = core.bill_head(branch_id, patient_id) || jsonb_build_object('note', core.billing_setting('invoiceNote'), 'practitioner', core.practitioner_name(practitioner_id))
     WHERE tenant_id = i.tenant_id AND id = i.id;
    PERFORM core.audit('invoice.issued', 'invoice', i.id, jsonb_build_object('number', v_number, 'total', i.total::text), i.branch_id);
    PERFORM core.emit('billing.changed', jsonb_build_object('id', i.id), i.branch_id);
    RETURN v_number;
END $$;

-- Takes back parts of an issued invoice. The caller checked the permission and holds the invoice.
CREATE OR REPLACE FUNCTION core.credit_write(i bill.invoices, p_key uuid, p_reason text, p_items jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_id uuid; v_items jsonb; v_number text; v_total numeric;
BEGIN
    WITH asked AS (SELECT (a ->> 'itemId')::uuid AS id, sum((a ->> 'amount')::numeric) AS amount FROM jsonb_array_elements(p_items) a GROUP BY 1),
         -- The last part of a line takes the tax that is left, so the parts add up to the line.
         split AS (SELECT a.id, a.amount, l.total - coalesce(sum(c.total), 0) AS open,
                          CASE WHEN a.amount = l.total - coalesce(sum(c.total), 0) THEN l.tax - coalesce(sum(c.tax), 0) ELSE least(round(a.amount * l.tax / l.total, 2), l.tax - coalesce(sum(c.tax), 0)) END AS tax
                     FROM asked a JOIN bill.invoice_items l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.id = a.id AND l.total > 0
                     LEFT JOIN bill.credit_note_items c ON c.tenant_id = l.tenant_id AND c.invoice_item_id = l.id GROUP BY a.id, a.amount, l.id, l.total, l.tax)
    SELECT jsonb_agg(jsonb_build_object('id', id, 'tax', tax, 'total', amount)) INTO v_items FROM split WHERE amount > 0 AND amount <= open;
    IF v_items IS NULL OR jsonb_array_length(v_items) <> jsonb_array_length(p_items) THEN
        RAISE EXCEPTION 'A line cannot be credited for more than is left of it' USING ERRCODE = 'RC422', HINT = 'credit_too_much';
    END IF;
    v_number := core.next_number('credit_note');
    INSERT INTO bill.credit_notes (tenant_id, branch_id, invoice_id, number, day, reason, net, tax, total, idempotency_key, created_by)
    SELECT i.tenant_id, i.branch_id, i.id, v_number, core.branch_today(i.branch_id), btrim(p_reason), sum((x ->> 'total')::numeric - (x ->> 'tax')::numeric), sum((x ->> 'tax')::numeric), sum((x ->> 'total')::numeric), p_key, core.current_user_id()
      FROM jsonb_array_elements(v_items) x RETURNING id, total INTO v_id, v_total;
    INSERT INTO bill.credit_note_items (tenant_id, credit_note_id, invoice_item_id, net, tax, total)
    SELECT i.tenant_id, v_id, (x ->> 'id')::uuid, (x ->> 'total')::numeric - (x ->> 'tax')::numeric, (x ->> 'tax')::numeric, (x ->> 'total')::numeric FROM jsonb_array_elements(v_items) x;
    UPDATE bill.invoices SET credited = credited + v_total WHERE tenant_id = i.tenant_id AND id = i.id;
    PERFORM core.audit('invoice.credited', 'invoice', i.id, jsonb_build_object('number', v_number, 'amount', v_total::text, 'reason', p_reason), i.branch_id);
    PERFORM core.emit('billing.changed', jsonb_build_object('id', i.id), i.branch_id);
    RETURN v_id;
END $$;

-- The people a manual invoice can be for.
CREATE OR REPLACE FUNCTION core.assert_practitioner(p_id uuid) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM clinic.practitioners WHERE tenant_id = core.current_tenant() AND id = p_id) THEN PERFORM core.raise_stale(false, 'practitioner'); END IF;
END $$;

-- Signed visits nobody has made an invoice for. When, who and with whom; not what for (C-10).
CREATE OR REPLACE FUNCTION core.visits_to_bill(p_branch uuid, p_patient uuid) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce(jsonb_agg(core.local_time(e.visit_at, b.timezone) || jsonb_build_object('encounterId', e.id, 'practitioner', core.practitioner_name(e.practitioner_id), 'branch', b.name, 'patient', core.patient_line(p)) ORDER BY e.visit_at DESC), '[]')
      FROM emr.encounters e JOIN core.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id JOIN patient.patients p ON p.tenant_id = e.tenant_id AND p.id = e.patient_id
     WHERE e.tenant_id = core.current_tenant() AND e.status = 'signed' AND e.visit_at > now() - interval '60 days' AND e.branch_id = ANY (CASE WHEN p_branch IS NULL THEN core.my_branch_ids() ELSE ARRAY[p_branch] END)
       AND (p_patient IS NULL OR e.patient_id = p_patient)
       -- One that was thrown away can still be started again from the patient's page.
       AND NOT EXISTS (SELECT 1 FROM bill.invoices i WHERE i.tenant_id = e.tenant_id AND i.encounter_id = e.id AND (p_patient IS NULL OR (i.status <> 'void' AND core.invoice_status(i) <> 'credited')))
$$;

SET LOCAL ROLE rivecore_exec;

-- ---- What the billing screens need ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.billing_options_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_feature('billing');
    IF NOT core.reads_bills() THEN PERFORM core.assert_permission('expense.manage'); END IF;
    RETURN jsonb_build_object('discountLimit', core.billing_setting('discountLimit')::numeric, 'taxesIncluded', core.billing_setting('taxesIncluded')::boolean,
        'services', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'price', price::text, 'taxRateId', tax_rate_id) ORDER BY lower(name)), '[]') FROM clinic.services WHERE tenant_id = v_t AND archived_at IS NULL),
        'taxes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'rate', rate::text) ORDER BY lower(name)), '[]') FROM bill.tax_rates WHERE tenant_id = v_t AND archived_at IS NULL),
        'methods', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'kind', kind) ORDER BY id), '[]') FROM bill.payment_methods WHERE tenant_id = v_t AND archived_at IS NULL),
        'practitioners', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', core.practitioner_name(id)) ORDER BY id), '[]') FROM clinic.practitioners WHERE tenant_id = v_t AND archived_at IS NULL));
END $$;

-- ---- Drafts ----------------------------------------------------------------------------------------------
-- From a signed visit: the booked service and what was done (BL-1). Asked again, it is the same invoice.
CREATE OR REPLACE FUNCTION app.invoice_draft_from_encounter(p_encounter uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); e emr.encounters%ROWTYPE; v_id uuid;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_feature('billing');
    PERFORM core.assert_permission('billing.create');
    SELECT * INTO e FROM emr.encounters WHERE tenant_id = v_t AND id = p_encounter AND status <> 'discarded' AND branch_id = ANY (core.my_branch_ids());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'visit'); END IF;
    PERFORM core.assert_patient_change(e.patient_id, 'billing.create');
    SELECT id INTO v_id FROM bill.invoices i WHERE tenant_id = v_t AND encounter_id = e.id AND status <> 'void' AND core.invoice_status(i) <> 'credited' ORDER BY id DESC LIMIT 1;
    IF FOUND THEN RETURN v_id; END IF;
    IF e.status <> 'signed' THEN RAISE EXCEPTION 'The visit is not signed yet' USING ERRCODE = 'RC422', HINT = 'visit_open'; END IF;
    INSERT INTO bill.invoices (tenant_id, branch_id, patient_id, kind, encounter_id, practitioner_id, taxes_included, created_by)
    VALUES (v_t, e.branch_id, e.patient_id, 'visit', e.id, e.practitioner_id, core.billing_setting('taxesIncluded')::boolean, core.current_user_id()) RETURNING id INTO v_id;
    PERFORM core.invoice_write(v_id, (
        SELECT coalesce(jsonb_agg(jsonb_build_object('serviceId', x.id, 'procedureId', x.procedure_id, 'quantity', x.quantity, 'unitPrice', x.price, 'discount', '0') ORDER BY x.position), '[]')
          FROM (SELECT s.id, s.price, 1 AS quantity, 0 AS position, NULL::uuid AS procedure_id FROM sched.queue_tickets q JOIN clinic.services s ON s.tenant_id = v_t AND s.id = q.service_id
                 WHERE q.tenant_id = v_t AND q.id = e.ticket_id AND s.archived_at IS NULL
                   AND NOT EXISTS (SELECT 1 FROM emr.encounter_procedures p WHERE p.tenant_id = v_t AND p.encounter_id = e.id AND p.service_id = s.id)
                UNION ALL SELECT s.id, CASE WHEN pi.id IS NULL THEN s.price ELSE pi.price END, p.quantity, p.position + 1, p.id FROM emr.encounter_procedures p JOIN clinic.services s ON s.tenant_id = v_t AND s.id = p.service_id
                           LEFT JOIN emr.treatment_plan_items pi ON pi.tenant_id = v_t AND pi.id = p.plan_item_id
                           WHERE p.tenant_id = v_t AND p.encounter_id = e.id) x), NULL);
    PERFORM core.audit('invoice.drafted', 'invoice', v_id, jsonb_build_object('encounter', e.id), e.branch_id);
    PERFORM core.emit('billing.changed', jsonb_build_object('id', v_id), e.branch_id);
    RETURN v_id;
END $$;

-- p_id NULL: a new one, once per key. The patient and the branch of a draft stay.
CREATE OR REPLACE FUNCTION app.invoice_save(p_id uuid, p_version int, p_key uuid, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); i bill.invoices%ROWTYPE; v_branch uuid := (p_data ->> 'branchId')::uuid; v_patient uuid := (p_data ->> 'patientId')::uuid; v_practitioner uuid := (p_data ->> 'practitionerId')::uuid;
BEGIN
    IF p_id IS NOT NULL THEN
        i := core.invoice_take(p_id, 'billing.create', p_version);
        PERFORM core.assert_draft(i);
    ELSE
        PERFORM core.assert_tenant_writable();
        PERFORM core.assert_feature('billing');
        PERFORM core.assert_permission('billing.create');
        PERFORM core.assert_branch(v_branch);
        PERFORM core.assert_patient_change(v_patient, 'billing.create');
        SELECT * INTO i FROM bill.invoices WHERE tenant_id = v_t AND idempotency_key = p_key;
        IF FOUND THEN RETURN jsonb_build_object('id', i.id, 'version', i.version); END IF;
        INSERT INTO bill.invoices (tenant_id, branch_id, patient_id, taxes_included, idempotency_key, created_by)
        VALUES (v_t, v_branch, v_patient, core.billing_setting('taxesIncluded')::boolean, p_key, core.current_user_id()) RETURNING * INTO i;
    END IF;
    PERFORM core.assert_practitioner(v_practitioner);
    UPDATE bill.invoices SET practitioner_id = CASE WHEN i.kind = 'visit' THEN practitioner_id ELSE v_practitioner END, note = nullif(btrim(p_data ->> 'note'), '') WHERE tenant_id = v_t AND id = i.id;
    PERFORM core.invoice_write(i.id, p_data -> 'items', p_data ->> 'discountReason');
    SELECT * INTO i FROM bill.invoices WHERE tenant_id = v_t AND id = i.id;
    PERFORM core.audit(CASE WHEN p_id IS NULL THEN 'invoice.drafted' ELSE 'invoice.updated' END, 'invoice', i.id, jsonb_build_object('total', i.total::text, 'reduction', i.reduction::text, 'reason', i.discount_reason), i.branch_id);
    PERFORM core.emit('billing.changed', jsonb_build_object('id', i.id), i.branch_id);
    RETURN jsonb_build_object('id', i.id, 'version', i.version);
END $$;

-- Only a draft: it never had a number. The visit behind it is settled as "nothing to charge".
CREATE OR REPLACE FUNCTION app.invoice_void(p_id uuid, p_version int) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE i bill.invoices%ROWTYPE;
BEGIN
    i := core.invoice_take(p_id, 'billing.create', p_version);
    PERFORM core.assert_draft(i);
    UPDATE bill.invoices SET status = 'void' WHERE tenant_id = i.tenant_id AND id = i.id;
    PERFORM core.audit('invoice.discarded', 'invoice', i.id, jsonb_build_object('total', i.total::text, 'encounter', i.encounter_id), i.branch_id);
    PERFORM core.emit('billing.changed', jsonb_build_object('id', i.id), i.branch_id);
END $$;

-- Gives the number and locks the invoice (BL-3). The number is taken last, so it is held shortly.
CREATE OR REPLACE FUNCTION app.invoice_issue(p_id uuid, p_version int) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE i bill.invoices%ROWTYPE;
BEGIN
    i := core.invoice_take(p_id, 'billing.create', p_version);
    PERFORM core.assert_draft(i);
    RETURN core.invoice_give_number(i);
END $$;

-- ---- Payments ------------------------------------------------------------------------------------------------
-- One payment for one or several invoices of a patient, in any branch (BL-4). Exactly the sum of its parts.
CREATE OR REPLACE FUNCTION app.payment_record(p_key uuid, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_t uuid := core.current_tenant(); v_branch uuid := (p_data ->> 'branchId')::uuid; v_patient uuid := (p_data ->> 'patientId')::uuid; v_amount numeric := (p_data ->> 'amount')::numeric;
    m bill.payment_methods%ROWTYPE; i bill.invoices%ROWTYPE; x record; v_id uuid; v_number text;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_feature('billing');
    PERFORM core.assert_permission('billing.collect');
    PERFORM core.assert_branch(v_branch);
    IF v_patient IS NOT NULL THEN PERFORM core.assert_patient_change(v_patient, 'billing.collect'); END IF;
    SELECT id INTO v_id FROM bill.payments WHERE tenant_id = v_t AND idempotency_key = p_key;
    IF FOUND THEN RETURN v_id; END IF;
    m := core.payment_method((p_data ->> 'methodId')::uuid);
    IF v_amount IS NULL OR v_amount <= 0 OR v_amount IS DISTINCT FROM (SELECT sum((a ->> 'amount')::numeric) FROM jsonb_array_elements(p_data -> 'allocations') a)
       OR (SELECT count(*) <> count(DISTINCT a ->> 'invoiceId') OR bool_or((a ->> 'amount')::numeric <= 0) FROM jsonb_array_elements(p_data -> 'allocations') a) THEN
        RAISE EXCEPTION 'The payment is not the sum of its parts' USING ERRCODE = 'RC422', HINT = 'payment_mismatch';
    END IF;
    FOR x IN SELECT (a ->> 'invoiceId')::uuid AS id, (a ->> 'amount')::numeric AS amount FROM jsonb_array_elements(p_data -> 'allocations') a ORDER BY 1 LOOP
        SELECT * INTO i FROM bill.invoices WHERE tenant_id = v_t AND id = x.id AND patient_id IS NOT DISTINCT FROM v_patient FOR UPDATE;
        IF NOT FOUND THEN PERFORM core.raise_stale(false, 'invoice'); END IF;
        PERFORM core.assert_issued(i);
        IF v_patient IS NULL THEN PERFORM core.assert_branch(i.branch_id); END IF; -- a customer of the pharmacy belongs to one branch
        IF x.amount > core.invoice_due(i) THEN
            RAISE EXCEPTION 'Only % is still open on %', core.invoice_due(i), i.number USING ERRCODE = 'RC422', HINT = 'payment_too_much';
        END IF;
        UPDATE bill.invoices SET paid = paid + x.amount WHERE tenant_id = v_t AND id = i.id;
    END LOOP;
    v_number := core.next_number('receipt');
    INSERT INTO bill.payments (tenant_id, branch_id, patient_id, number, day, method_id, method_name, amount, reference, head, idempotency_key, created_by)
    VALUES (v_t, v_branch, v_patient, v_number, core.branch_today(v_branch), m.id, m.name, v_amount, nullif(btrim(p_data ->> 'reference'), ''), core.bill_head(v_branch, v_patient), p_key, core.current_user_id()) RETURNING id INTO v_id;
    INSERT INTO bill.payment_allocations (tenant_id, payment_id, invoice_id, amount)
    SELECT v_t, v_id, (a ->> 'invoiceId')::uuid, (a ->> 'amount')::numeric FROM jsonb_array_elements(p_data -> 'allocations') a;
    PERFORM core.audit('payment.recorded', 'payment', v_id, jsonb_build_object('number', v_number, 'amount', v_amount::text, 'method', m.name, 'invoices', p_data -> 'allocations'), v_branch);
    PERFORM core.emit('billing.changed', jsonb_build_object('id', v_id), v_branch);
    RETURN v_id;
END $$;

-- Takes back some of an issued invoice, line by line (BL-5). Amounts include the tax.
CREATE OR REPLACE FUNCTION app.credit_note_issue(p_invoice uuid, p_key uuid, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE i bill.invoices%ROWTYPE; v_id uuid;
BEGIN
    i := core.invoice_take(p_invoice, 'billing.refund', NULL);
    SELECT id INTO v_id FROM bill.credit_notes WHERE tenant_id = i.tenant_id AND idempotency_key = p_key;
    IF FOUND THEN RETURN v_id; END IF;
    PERFORM core.assert_issued(i);
    IF nullif(btrim(p_data ->> 'reason'), '') IS NULL THEN RAISE EXCEPTION 'Give a reason' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
    RETURN core.credit_write(i, p_key, p_data ->> 'reason', p_data -> 'items');
END $$;

-- "refund": what was paid too much, after a credit note. "correction": the payment was entered
-- wrongly; it goes back the way it came, and the invoice is open again (F-4).
CREATE OR REPLACE FUNCTION app.refund_record(p_payment uuid, p_key uuid, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE i bill.invoices%ROWTYPE; p bill.payments%ROWTYPE; m bill.payment_methods%ROWTYPE; v_id uuid; v_left numeric; v_kind text := p_data ->> 'kind'; v_amount numeric := (p_data ->> 'amount')::numeric; v_branch uuid := (p_data ->> 'branchId')::uuid; v_number text;
BEGIN
    i := core.invoice_take((p_data ->> 'invoiceId')::uuid, 'billing.refund', NULL);
    SELECT id INTO v_id FROM bill.refunds WHERE tenant_id = i.tenant_id AND idempotency_key = p_key;
    IF FOUND THEN RETURN v_id; END IF;
    SELECT x.* INTO p FROM bill.payments x JOIN bill.payment_allocations a ON a.tenant_id = x.tenant_id AND a.payment_id = x.id AND a.invoice_id = i.id WHERE x.tenant_id = i.tenant_id AND x.id = p_payment;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'payment'); END IF;
    IF v_kind = 'correction' THEN
        v_branch := p.branch_id;
        SELECT * INTO STRICT m FROM bill.payment_methods WHERE tenant_id = i.tenant_id AND id = p.method_id; -- even if it is no longer used
    ELSE m := core.payment_method((p_data ->> 'methodId')::uuid);
    END IF;
    PERFORM core.assert_branch(v_branch);
    IF nullif(btrim(p_data ->> 'reason'), '') IS NULL OR v_amount IS NULL OR v_amount <= 0 THEN RAISE EXCEPTION 'Give an amount and a reason' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
    SELECT a.amount - coalesce((SELECT sum(r.amount) FROM bill.refunds r WHERE r.tenant_id = i.tenant_id AND r.payment_id = p.id AND r.invoice_id = i.id), 0) INTO v_left
      FROM bill.payment_allocations a WHERE a.tenant_id = i.tenant_id AND a.payment_id = p.id AND a.invoice_id = i.id;
    IF v_kind = 'refund' THEN v_left := least(v_left, greatest(-core.invoice_due(i), 0)); END IF;
    IF v_amount > v_left THEN
        RAISE EXCEPTION 'At most % can be given back', v_left USING ERRCODE = 'RC422', HINT = CASE WHEN v_left = 0 AND v_kind = 'refund' THEN 'refund_needs_credit' ELSE 'refund_too_much' END;
    END IF;
    v_number := core.next_number('receipt');
    INSERT INTO bill.refunds (tenant_id, branch_id, payment_id, invoice_id, kind, number, day, method_id, method_name, amount, reason, idempotency_key, created_by)
    VALUES (i.tenant_id, v_branch, p.id, i.id, v_kind, v_number, core.branch_today(v_branch), m.id, m.name, v_amount, btrim(p_data ->> 'reason'), p_key, core.current_user_id()) RETURNING id INTO v_id;
    UPDATE bill.invoices SET paid = paid - v_amount WHERE tenant_id = i.tenant_id AND id = i.id;
    PERFORM core.audit('payment.' || CASE v_kind WHEN 'refund' THEN 'refunded' ELSE 'corrected' END, 'payment', p.id, jsonb_build_object('number', v_number, 'amount', v_amount::text, 'invoice', i.id, 'reason', p_data ->> 'reason'), v_branch);
    PERFORM core.emit('billing.changed', jsonb_build_object('id', i.id), v_branch);
    RETURN v_id;
END $$;

-- ---- Reading ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.invoice_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); i bill.invoices%ROWTYPE;
BEGIN
    PERFORM core.assert_reads_bills();
    SELECT * INTO i FROM bill.invoices WHERE tenant_id = v_t AND id = p_id AND status <> 'void' AND branch_id = ANY (core.my_branch_ids());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'invoice'); END IF;
    IF i.patient_id IS NOT NULL THEN PERFORM core.assert_patient_open(i.patient_id); END IF;
    RETURN core.invoice_line(i) || jsonb_build_object('version', i.version, 'taxesIncluded', i.taxes_included, 'practitionerId', i.practitioner_id, 'practitioner', core.practitioner_name(i.practitioner_id),
        'visitDay', (SELECT (core.local_time(e.visit_at, core.branch_tz(e.branch_id)) ->> 'day') FROM emr.encounters e WHERE e.tenant_id = v_t AND e.id = i.encounter_id),
        'gross', i.gross::text, 'discount', i.discount::text, 'reduction', i.reduction::text, 'net', i.net::text, 'tax', i.tax::text, 'discountReason', i.discount_reason, 'note', i.note,
        'discountBy', (SELECT full_name FROM core.users WHERE tenant_id = v_t AND id = i.discount_by), 'issuedBy', (SELECT full_name FROM core.users WHERE tenant_id = v_t AND id = i.issued_by), 'head', i.head,
        'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'serviceId', l.service_id, 'procedureId', l.procedure_id, 'name', l.name, 'quantity', trim_scale(l.quantity)::text, 'listPrice', l.list_price::text, 'unitPrice', l.unit_price::text,
                             'discount', CASE WHEN l.discount_rate IS NOT NULL THEN trim_scale(l.discount_rate) || '%' ELSE l.discount::text END, 'discountAmount', l.discount::text, 'taxRateId', l.tax_rate_id, 'taxName', l.tax_name, 'taxRate', trim_scale(l.tax_rate)::text,
                             'net', l.net::text, 'tax', l.tax::text, 'total', l.total::text,
                             'credited', (SELECT coalesce(sum(c.total), 0.00)::text FROM bill.credit_note_items c WHERE c.tenant_id = v_t AND c.invoice_item_id = l.id)) ORDER BY l.position), '[]')
                    FROM bill.invoice_items l WHERE l.tenant_id = v_t AND l.invoice_id = i.id),
        'taxes', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', x.tax_name, 'rate', trim_scale(x.tax_rate)::text, 'amount', x.tax::text) ORDER BY x.tax_name), '[]')
                    FROM (SELECT tax_name, tax_rate, sum(tax) AS tax FROM bill.invoice_items WHERE tenant_id = v_t AND invoice_id = i.id AND tax_name IS NOT NULL GROUP BY 1, 2) x),
        'payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'number', p.number, 'day', p.day, 'method', p.method_name, 'reference', p.reference, 'amount', a.amount::text,
                             'left', (a.amount - coalesce((SELECT sum(r.amount) FROM bill.refunds r WHERE r.tenant_id = v_t AND r.payment_id = p.id AND r.invoice_id = i.id), 0))::text,
                             'by', (SELECT full_name FROM core.users WHERE tenant_id = v_t AND id = p.created_by)) ORDER BY p.id), '[]')
                       FROM bill.payment_allocations a JOIN bill.payments p ON p.tenant_id = v_t AND p.id = a.payment_id WHERE a.tenant_id = v_t AND a.invoice_id = i.id),
        'refunds', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'number', r.number, 'day', r.day, 'method', r.method_name, 'amount', r.amount::text, 'reason', r.reason,
                             'by', (SELECT full_name FROM core.users WHERE tenant_id = v_t AND id = r.created_by)) ORDER BY r.id), '[]') FROM bill.refunds r WHERE r.tenant_id = v_t AND r.invoice_id = i.id),
        'creditNotes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'number', c.number, 'day', c.day, 'reason', c.reason, 'net', c.net::text, 'tax', c.tax::text, 'total', c.total::text,
                             'by', (SELECT full_name FROM core.users WHERE tenant_id = v_t AND id = c.created_by),
                             'items', (SELECT jsonb_agg(jsonb_build_object('name', l.name, 'total', x.total::text) ORDER BY l.position) FROM bill.credit_note_items x JOIN bill.invoice_items l ON l.tenant_id = v_t AND l.id = x.invoice_item_id
                                        WHERE x.tenant_id = v_t AND x.credit_note_id = c.id)) ORDER BY c.id), '[]') FROM bill.credit_notes c WHERE c.tenant_id = v_t AND c.invoice_id = i.id));
END $$;

-- view: draft, unpaid or all. text: a number, or a patient's name or number. before: the last id of the page before.
CREATE OR REPLACE FUNCTION app.invoice_list(p_branch uuid, p_view text, p_text text, p_before uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_like text := '%' || replace(replace(replace(btrim(p_text), '\', '\\'), '%', '\%'), '_', '\_') || '%'; v_rows jsonb;
BEGIN
    PERFORM core.assert_reads_bills();
    PERFORM core.assert_branch(p_branch);
    SELECT coalesce(jsonb_agg(core.invoice_line(i) ORDER BY i.id DESC), '[]') INTO v_rows FROM (
        SELECT x.* FROM bill.invoices x LEFT JOIN patient.patients p ON p.tenant_id = v_t AND p.id = x.patient_id
         WHERE x.tenant_id = v_t AND x.branch_id = p_branch AND (p_before IS NULL OR x.id < p_before)
           AND CASE p_view WHEN 'draft' THEN x.status = 'draft' WHEN 'unpaid' THEN x.status = 'issued' AND x.paid <> x.total - x.credited ELSE x.status = 'issued' END
           AND (v_like IS NULL OR x.number ILIKE v_like OR p.full_name ILIKE v_like OR p.mrn ILIKE v_like)
         ORDER BY x.id DESC LIMIT 51) q JOIN bill.invoices i ON i.tenant_id = v_t AND i.id = q.id;
    RETURN jsonb_build_object('rows', CASE WHEN jsonb_array_length(v_rows) > 50 THEN v_rows - 50 ELSE v_rows END, 'more', jsonb_array_length(v_rows) > 50);
END $$;

-- The first page of Billing, and the money part of Today.
CREATE OR REPLACE FUNCTION app.billing_today_get(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_day date := core.branch_today(p_branch); v_tz text := core.branch_tz(p_branch);
BEGIN
    PERFORM core.assert_reads_bills();
    PERFORM core.assert_branch(p_branch);
    RETURN jsonb_build_object('toBill', core.visits_to_bill(p_branch, NULL),
        'drafts', (SELECT count(*) FROM bill.invoices WHERE tenant_id = v_t AND branch_id = p_branch AND status = 'draft'),
        -- Who comes today and still owes something.
        'owing', (SELECT coalesce(jsonb_agg(jsonb_build_object('patient', core.patient_line(p), 'time', to_char(a.starts_at AT TIME ZONE v_tz, 'HH24:MI'), 'balance', core.patient_balance(p.id)::text) ORDER BY a.starts_at), '[]')
                    FROM (SELECT patient_id, min(starts_at) AS starts_at FROM sched.appointments WHERE tenant_id = v_t AND branch_id = p_branch AND patient_id IS NOT NULL AND status NOT IN ('cancelled', 'no_show')
                             AND starts_at >= v_day::timestamp AT TIME ZONE v_tz AND starts_at < (v_day + 1)::timestamp AT TIME ZONE v_tz GROUP BY patient_id) a
                    JOIN patient.patients p ON p.tenant_id = v_t AND p.id = a.patient_id WHERE core.patient_balance(p.id) > 0),
        'money', CASE WHEN core.has_permission('report.finance') THEN (
            SELECT jsonb_build_object('collectedToday', (
                      (SELECT coalesce(sum(amount), 0.00) FROM bill.payments WHERE tenant_id = v_t AND branch_id = p_branch AND day = v_day) - (SELECT coalesce(sum(amount), 0.00) FROM bill.refunds WHERE tenant_id = v_t AND branch_id = p_branch AND day = v_day))::text,
                    'revenueToday', (SELECT coalesce(sum(net), 0.00)::text FROM core.revenue_lines(ARRAY[p_branch], v_day, v_day)),
                    'revenueMonth', (SELECT coalesce(sum(net), 0.00)::text FROM core.revenue_lines(ARRAY[p_branch], date_trunc('month', v_day)::date, v_day)),
                    'outstanding', (SELECT coalesce(sum(core.invoice_due(i)) FILTER (WHERE core.invoice_due(i) > 0), 0.00)::text FROM bill.invoices i WHERE tenant_id = v_t AND branch_id = p_branch AND status = 'issued' AND paid <> total - credited))) END);
END $$;

-- One patient's money, in every branch (BL-6).
CREATE OR REPLACE FUNCTION app.patient_billing_get(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_reads_bills();
    PERFORM core.assert_patient_open(p_patient);
    RETURN jsonb_build_object('balance', core.patient_balance(p_patient)::text, 'toBill', core.visits_to_bill(NULL, p_patient),
        'invoices', (SELECT coalesce(jsonb_agg(core.invoice_line(i) ORDER BY i.id DESC), '[]') FROM bill.invoices i WHERE i.tenant_id = v_t AND i.patient_id = p_patient AND i.status <> 'void'),
        'payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'number', p.number, 'day', p.day, 'method', p.method_name, 'amount', p.amount::text,
                               'givenBack', (SELECT coalesce(sum(r.amount), 0.00)::text FROM bill.refunds r WHERE r.tenant_id = v_t AND r.payment_id = p.id)) ORDER BY p.id DESC), '[]')
                       FROM bill.payments p WHERE p.tenant_id = v_t AND p.patient_id = p_patient));
END $$;

-- A receipt, to print.
CREATE OR REPLACE FUNCTION app.payment_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); p bill.payments%ROWTYPE;
BEGIN
    PERFORM core.assert_reads_bills();
    SELECT * INTO p FROM bill.payments WHERE tenant_id = v_t AND id = p_id;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'payment'); END IF;
    IF p.patient_id IS NOT NULL THEN PERFORM core.assert_patient_open(p.patient_id); ELSE PERFORM core.assert_branch(p.branch_id); END IF;
    RETURN jsonb_build_object('id', p.id, 'patientId', p.patient_id, 'number', p.number, 'method', p.method_name, 'reference', p.reference, 'amount', p.amount::text, 'head', p.head,
            'by', (SELECT full_name FROM core.users WHERE tenant_id = v_t AND id = p.created_by),
            'invoices', (SELECT jsonb_agg(jsonb_build_object('id', i.id, 'number', i.number, 'day', i.day, 'total', i.total::text, 'amount', a.amount::text, 'due', core.invoice_due(i)::text) ORDER BY i.number)
                           FROM bill.payment_allocations a JOIN bill.invoices i ON i.tenant_id = v_t AND i.id = a.invoice_id WHERE a.tenant_id = v_t AND a.payment_id = p.id),
            'refunds', (SELECT coalesce(jsonb_agg(jsonb_build_object('number', r.number, 'day', r.day, 'method', r.method_name, 'amount', r.amount::text, 'reason', r.reason) ORDER BY r.id), '[]') FROM bill.refunds r WHERE r.tenant_id = v_t AND r.payment_id = p.id))
        || core.local_time(p.created_at, core.branch_tz(p.branch_id));
END $$;

-- ---- Expenses (BL-9) ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.expense_record(p_key uuid, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_branch uuid := (p_data ->> 'branchId')::uuid; v_id uuid;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_feature('billing');
    PERFORM core.assert_permission('expense.manage');
    PERFORM core.assert_branch(v_branch);
    IF (p_data ->> 'day')::date > core.branch_today(v_branch) THEN RAISE EXCEPTION 'The day cannot be in the future' USING ERRCODE = 'RC422', HINT = 'day_in_future'; END IF;
    PERFORM core.payment_method((p_data ->> 'methodId')::uuid);
    INSERT INTO bill.expenses (tenant_id, branch_id, day, category, amount, method_id, note, idempotency_key, created_by)
    VALUES (v_t, v_branch, (p_data ->> 'day')::date, p_data ->> 'category', (p_data ->> 'amount')::numeric, (p_data ->> 'methodId')::uuid, nullif(btrim(p_data ->> 'note'), ''), p_key, core.current_user_id())
    ON CONFLICT (tenant_id, idempotency_key) DO NOTHING RETURNING id INTO v_id;
    IF v_id IS NULL THEN RETURN (SELECT id FROM bill.expenses WHERE tenant_id = v_t AND idempotency_key = p_key); END IF;
    PERFORM core.audit('expense.recorded', 'expense', v_id, p_data, v_branch);
    RETURN v_id;
END $$;

-- The mistake stays visible; its amount is taken back on the same day, so that month is right again.
CREATE OR REPLACE FUNCTION app.expense_reverse(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); e bill.expenses%ROWTYPE;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_feature('billing');
    PERFORM core.assert_permission('expense.manage');
    SELECT * INTO e FROM bill.expenses WHERE tenant_id = v_t AND id = p_id AND branch_id = ANY (core.my_branch_ids()) AND reverses_id IS NULL;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'expense'); END IF;
    INSERT INTO bill.expenses (tenant_id, branch_id, day, category, amount, method_id, reverses_id, idempotency_key, created_by)
    VALUES (v_t, e.branch_id, e.day, e.category, -e.amount, e.method_id, e.id, uuidv7(), core.current_user_id()) ON CONFLICT (tenant_id, reverses_id) DO NOTHING;
    IF NOT FOUND THEN PERFORM core.raise_stale(true, 'expense'); END IF;
    PERFORM core.audit('expense.reversed', 'expense', e.id, jsonb_build_object('amount', e.amount::text), e.branch_id);
END $$;

CREATE OR REPLACE FUNCTION app.expense_list(p_branch uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_feature('billing');
    PERFORM core.assert_permission('expense.manage');
    PERFORM core.assert_branch(p_branch);
    RETURN jsonb_build_object(
        'total', (SELECT coalesce(sum(amount), 0.00)::text FROM bill.expenses WHERE tenant_id = v_t AND branch_id = p_branch AND day BETWEEN p_from AND p_to),
        'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'day', e.day, 'category', e.category, 'amount', e.amount::text, 'method', m.name, 'note', e.note, 'by', u.full_name,
                            'reversed', EXISTS (SELECT 1 FROM bill.expenses r WHERE r.tenant_id = v_t AND r.reverses_id = e.id)) ORDER BY e.day DESC, e.id DESC), '[]')
                   FROM bill.expenses e JOIN bill.payment_methods m ON m.tenant_id = v_t AND m.id = e.method_id JOIN core.users u ON u.tenant_id = v_t AND u.id = e.created_by
                  WHERE e.tenant_id = v_t AND e.branch_id = p_branch AND e.day BETWEEN p_from AND p_to AND e.reverses_id IS NULL));
END $$;

COMMIT;
