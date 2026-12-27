-- =============================================================================
-- The pharmacy: prescriptions to dispense, counter sales, returns (docs 1.7, PH-1 to PH-10).
-- Handing out, its stock movement and its invoice are one transaction (I-6). Without the billing
-- module there is no invoice. Locks are taken in the order patient, prescription, stock.
-- Owned by rivecore_exec, so bound by RLS. Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on

-- ---- Internal, SECURITY INVOKER: under RLS as the calling function's owner -----------------------
BEGIN;
CREATE OR REPLACE FUNCTION core.assert_pharmacy(p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_write THEN PERFORM core.assert_tenant_writable(); ELSE PERFORM core.assert_tenant_readable(); END IF;
    PERFORM core.assert_feature('pharmacy');
    PERFORM core.assert_permission('pharmacy.dispense');
END $$;

-- What may still be handed out for a line. Nothing, once a pharmacist closed it.
CREATE OR REPLACE FUNCTION core.rx_left(i emr.prescription_items) RETURNS numeric
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE WHEN coalesce(bool_or(d.completes), false) THEN 0 ELSE greatest(i.quantity - coalesce(sum(d.quantity), 0), 0) END
      FROM inv.dispensation_items d WHERE d.tenant_id = i.tenant_id AND d.prescription_item_id = i.id
$$;

-- Exactly what the doctor wrote: the clinic's item, or any item of the medicine when only that was chosen.
CREATE OR REPLACE FUNCTION core.is_prescribed(l emr.prescription_items, i inv.items) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE WHEN l.item_id IS NOT NULL THEN l.item_id = i.id WHEN l.medicine_code IS NOT NULL THEN l.medicine_code = i.medicine_code ELSE false END IS TRUE $$;

-- Takes one asked line out of stock and writes it down, one row for each batch.
CREATE OR REPLACE FUNCTION core.hand_out(d inv.dispensations, l inv.stock_locations, i inv.items, p_batch uuid, p_quantity numeric, p_rx_line uuid, p_completes boolean, p_substitution text, p_allergies text[], p_override text) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE b record; v_line uuid;
BEGIN
    FOR b IN SELECT * FROM core.stock_pick(l, i.id, p_batch, p_quantity) LOOP
        INSERT INTO inv.dispensation_items (tenant_id, dispensation_id, position, prescription_item_id, item_id, batch_id, name, quantity, completes, substitution_reason, allergies, override_reason)
        VALUES (d.tenant_id, d.id, (SELECT count(*) + 1 FROM inv.dispensation_items x WHERE x.tenant_id = d.tenant_id AND x.dispensation_id = d.id), p_rx_line, i.id, b.batch_id, core.item_label(i), b.quantity, p_completes,
                p_substitution, nullif(p_allergies, '{}'), CASE WHEN p_allergies <> '{}' THEN p_override END) RETURNING id INTO v_line;
        PERFORM core.stock_move(l, b.batch_id, -b.quantity, CASE WHEN d.prescription_id IS NULL THEN 'sale' ELSE 'dispense' END, NULL, v_line);
    END LOOP;
END $$;

-- The invoice for what was handed out, issued at once. Prices are the batch's own or the item's.
CREATE OR REPLACE FUNCTION core.goods_invoice(d inv.dispensations) RETURNS uuid
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE i bill.invoices%ROWTYPE; v_missing text;
BEGIN
    SELECT x.name INTO v_missing FROM inv.dispensation_items x JOIN inv.batches b ON b.tenant_id = d.tenant_id AND b.id = x.batch_id JOIN inv.items m ON m.tenant_id = d.tenant_id AND m.id = x.item_id
     WHERE x.tenant_id = d.tenant_id AND x.dispensation_id = d.id AND coalesce(b.price, m.price) IS NULL LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION '% has no price yet', v_missing USING ERRCODE = 'RC422', HINT = 'price_missing'; END IF;
    INSERT INTO bill.invoices (tenant_id, branch_id, patient_id, kind, taxes_included, created_by)
    VALUES (d.tenant_id, d.branch_id, d.patient_id, 'pharmacy', core.billing_setting('taxesIncluded')::boolean, d.created_by) RETURNING * INTO i;
    INSERT INTO bill.invoice_items (tenant_id, invoice_id, position, source, dispensation_item_id, name, quantity, list_price, unit_price, tax_rate_id, tax_name, tax_rate, net, tax, total)
    SELECT d.tenant_id, i.id, x.position, 'dispensation', x.id, left(x.name, 200), x.quantity, p.price, p.price, r.id, r.name, coalesce(r.rate, 0),
           CASE WHEN i.taxes_included THEN p.base - t.tax ELSE p.base END, t.tax, CASE WHEN i.taxes_included THEN p.base ELSE p.base + t.tax END
      FROM inv.dispensation_items x JOIN inv.batches b ON b.tenant_id = d.tenant_id AND b.id = x.batch_id JOIN inv.items m ON m.tenant_id = d.tenant_id AND m.id = x.item_id
      LEFT JOIN bill.tax_rates r ON r.tenant_id = d.tenant_id AND r.id = m.tax_rate_id
      CROSS JOIN LATERAL (SELECT coalesce(b.price, m.price) AS price, round(x.quantity * coalesce(b.price, m.price), 2) AS base) p
      CROSS JOIN LATERAL (SELECT core.line_tax(p.base, coalesce(r.rate, 0), i.taxes_included) AS tax) t
     WHERE x.tenant_id = d.tenant_id AND x.dispensation_id = d.id;
    UPDATE bill.invoices v SET (gross, net, tax, total) = (SELECT sum(round(quantity * unit_price, 2)), sum(net), sum(tax), sum(total) FROM bill.invoice_items WHERE tenant_id = d.tenant_id AND invoice_id = i.id)
     WHERE v.tenant_id = d.tenant_id AND v.id = i.id RETURNING * INTO i;
    PERFORM core.invoice_give_number(i);
    UPDATE inv.dispensations SET invoice_id = i.id WHERE tenant_id = d.tenant_id AND id = d.id;
    RETURN i.id;
END $$;

SET LOCAL ROLE rivecore_exec;

-- ---- Prescriptions (PH-1 to PH-4) --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.dispense_queue_get(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_pharmacy(false);
    PERFORM core.assert_branch(p_branch);
    RETURN (SELECT coalesce(jsonb_agg(core.local_time(r.issued_at, core.branch_tz(p_branch)) || jsonb_build_object('id', r.id, 'number', r.number, 'patient', core.patient_line(p), 'practitioner', core.practitioner_name(r.practitioner_id),
                   'partly', r.status = 'partly_dispensed', 'validUntil', r.valid_until, 'medicines', (SELECT count(*) FROM emr.prescription_items i WHERE i.tenant_id = v_t AND i.prescription_id = r.id AND core.rx_left(i) > 0)) ORDER BY r.issued_at DESC), '[]')
              FROM (SELECT * FROM emr.prescriptions WHERE tenant_id = v_t AND branch_id = p_branch AND status IN ('issued', 'partly_dispensed') AND valid_until >= core.branch_today(p_branch) ORDER BY issued_at DESC LIMIT 200) r
              JOIN patient.patients p ON p.tenant_id = v_t AND p.id = r.patient_id);
END $$;

-- One prescription, with what this place has for each line. Opening it is written to the access log.
CREATE OR REPLACE FUNCTION app.dispense_get(p_prescription uuid, p_location uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); r emr.prescriptions%ROWTYPE; l inv.stock_locations%ROWTYPE; v jsonb;
BEGIN
    PERFORM core.assert_pharmacy(false);
    l := core.my_location(p_location);
    SELECT * INTO r FROM emr.prescriptions WHERE tenant_id = v_t AND id = p_prescription AND status <> 'draft' AND branch_id = ANY (core.my_branch_ids());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'prescription'); END IF;
    v := app.prescription_get(r.id);
    RETURN v || jsonb_build_object(
        'lines', (SELECT jsonb_agg(jsonb_build_object('id', i.id, 'left', trim_scale(core.rx_left(i))::text,
                     'options', (SELECT coalesce(jsonb_agg(core.item_here(m, l, r.patient_id) || jsonb_build_object('prescribed', core.is_prescribed(i, m)) ORDER BY core.is_prescribed(i, m) DESC, lower(m.name), m.id), '[]')
                                   FROM inv.items m WHERE m.tenant_id = v_t AND m.archived_at IS NULL AND (m.id = i.item_id OR m.medicine_code = i.medicine_code))) ORDER BY i.position)
                    FROM emr.prescription_items i WHERE i.tenant_id = v_t AND i.prescription_id = r.id),
        'earlier', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'day', d.day, 'by', (SELECT full_name FROM core.users u WHERE u.tenant_id = v_t AND u.id = d.created_by)) ORDER BY d.id DESC), '[]') FROM inv.dispensations d WHERE d.tenant_id = v_t AND d.prescription_id = r.id));
END $$;

-- All or a part of it (PH-2). Another item than prescribed needs a reason (PH-3), and so does one that
-- touches an allergy the doctor did not answer for (C-4).
CREATE OR REPLACE FUNCTION app.prescription_dispense(p_prescription uuid, p_key uuid, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); r emr.prescriptions%ROWTYPE; l inv.stock_locations%ROWTYPE; d inv.dispensations%ROWTYPE; i inv.items%ROWTYPE; rl emr.prescription_items%ROWTYPE; x jsonb;
        v_quantity numeric; v_left numeric; v_why text; v_allergies text[]; v_override text; v_invoice uuid;
BEGIN
    PERFORM core.assert_pharmacy(true);
    l := core.my_location((p_data ->> 'locationId')::uuid);
    SELECT * INTO r FROM emr.prescriptions WHERE tenant_id = v_t AND id = p_prescription AND status <> 'draft' AND branch_id = ANY (core.my_branch_ids());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'prescription'); END IF;
    PERFORM core.assert_patient_change(r.patient_id, 'pharmacy.dispense');
    PERFORM core.stock_lock(p_data -> 'lines');
    SELECT * INTO d FROM inv.dispensations WHERE tenant_id = v_t AND idempotency_key = p_key;
    IF FOUND THEN RETURN jsonb_build_object('id', d.id, 'invoiceId', d.invoice_id); END IF;
    SELECT * INTO r FROM emr.prescriptions WHERE tenant_id = v_t AND id = r.id FOR UPDATE;
    IF r.status NOT IN ('issued', 'partly_dispensed') THEN RAISE EXCEPTION 'This prescription is no longer open' USING ERRCODE = 'RC409', HINT = 'status_changed'; END IF;
    IF r.valid_until < core.branch_today(r.branch_id) THEN RAISE EXCEPTION 'This prescription has expired. Ask the doctor for a new one.' USING ERRCODE = 'RC422', HINT = 'prescription_expired'; END IF;

    INSERT INTO inv.dispensations (tenant_id, branch_id, location_id, patient_id, prescription_id, day, head, idempotency_key, created_by)
    VALUES (v_t, l.branch_id, l.id, r.patient_id, r.id, core.branch_today(l.branch_id), core.bill_head(l.branch_id, r.patient_id), p_key, core.current_user_id()) RETURNING * INTO d;
    FOR x IN SELECT e FROM jsonb_array_elements(p_data -> 'lines') e ORDER BY e ->> 'itemId', e ->> 'prescriptionItemId' LOOP
        SELECT * INTO rl FROM emr.prescription_items WHERE tenant_id = v_t AND prescription_id = r.id AND id = (x ->> 'prescriptionItemId')::uuid;
        IF NOT FOUND THEN PERFORM core.raise_stale(false, 'medicine'); END IF;
        SELECT * INTO i FROM inv.items WHERE tenant_id = v_t AND id = (x ->> 'itemId')::uuid AND archived_at IS NULL AND kind = 'medicine';
        IF NOT FOUND THEN PERFORM core.raise_stale(false, 'medicine'); END IF;
        v_quantity := (x ->> 'quantity')::numeric; v_left := core.rx_left(rl);
        -- A pack that cannot be split may go over what was prescribed; a controlled medicine never.
        IF v_left = 0 OR v_quantity > (CASE WHEN i.controlled THEN v_left ELSE ceil(v_left / i.pack_size) * i.pack_size END) THEN
            RAISE EXCEPTION 'Only % of % is left on this prescription', trim_scale(v_left), rl.name USING ERRCODE = 'RC422', HINT = 'dispense_too_much';
        END IF;
        v_why := NULL;
        IF NOT core.is_prescribed(rl, i) THEN
            v_why := nullif(btrim(x ->> 'substitutionReason'), '');
            IF v_why IS NULL THEN RAISE EXCEPTION '% is not what was prescribed. Say why.', core.item_label(i) USING ERRCODE = 'RC422', HINT = 'substitution_reason'; END IF;
        END IF;
        v_allergies := ARRAY(SELECT unnest(core.allergy_matches(r.patient_id, i.medicine_code, core.item_label(i))) EXCEPT SELECT unnest(coalesce(rl.allergies, '{}')) ORDER BY 1);
        v_override := nullif(btrim(x ->> 'overrideReason'), '');
        IF v_allergies <> '{}' AND v_override IS NULL THEN RAISE EXCEPTION '% matches a recorded allergy. Ask the doctor, and say why it is given all the same.', core.item_label(i) USING ERRCODE = 'RC422', HINT = 'allergy_unacknowledged'; END IF;
        PERFORM core.hand_out(d, l, i, (x ->> 'batchId')::uuid, v_quantity, rl.id, coalesce((x ->> 'complete')::boolean, false), v_why, v_allergies, v_override);
    END LOOP;
    IF core.has_feature('billing') THEN v_invoice := core.goods_invoice(d); END IF;
    UPDATE emr.prescriptions SET status = CASE WHEN EXISTS (SELECT 1 FROM emr.prescription_items z WHERE z.tenant_id = v_t AND z.prescription_id = r.id AND core.rx_left(z) > 0) THEN 'partly_dispensed' ELSE 'dispensed' END WHERE tenant_id = v_t AND id = r.id;
    PERFORM core.audit('prescription.dispensed', 'prescription', r.id, jsonb_build_object('patient', r.patient_id, 'dispensation', d.id, 'invoice', v_invoice), l.branch_id);
    PERFORM core.emit('prescription.dispensed', jsonb_build_object('id', r.id), l.branch_id);
    PERFORM core.emit('stock.changed', jsonb_build_object('id', d.id), l.branch_id);
    IF v_invoice IS NOT NULL THEN PERFORM core.emit('billing.changed', jsonb_build_object('id', v_invoice), l.branch_id); END IF;
    RETURN jsonb_build_object('id', d.id, 'invoiceId', v_invoice);
END $$;

-- ---- At the counter (PH-5 to PH-7) ------------------------------------------------------------------------
-- Without a patient it is paid at once. With one, the invoice can stay open.
CREATE OR REPLACE FUNCTION app.counter_sale_create(p_key uuid, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); l inv.stock_locations%ROWTYPE; d inv.dispensations%ROWTYPE; i inv.items%ROWTYPE; x jsonb; v_patient uuid := (p_data ->> 'patientId')::uuid; v_allergies text[]; v_override text; v_invoice uuid; v_total numeric; v_payment uuid;
BEGIN
    PERFORM core.assert_pharmacy(true);
    l := core.my_location((p_data ->> 'locationId')::uuid);
    IF v_patient IS NOT NULL THEN PERFORM core.assert_patient_change(v_patient, 'pharmacy.dispense'); END IF;
    PERFORM core.stock_lock(p_data -> 'lines');
    SELECT * INTO d FROM inv.dispensations WHERE tenant_id = v_t AND idempotency_key = p_key;
    IF FOUND THEN RETURN jsonb_build_object('id', d.id, 'invoiceId', d.invoice_id, 'paymentId', (SELECT payment_id FROM bill.payment_allocations WHERE tenant_id = v_t AND invoice_id = d.invoice_id ORDER BY payment_id LIMIT 1)); END IF;
    INSERT INTO inv.dispensations (tenant_id, branch_id, location_id, patient_id, day, head, idempotency_key, created_by)
    VALUES (v_t, l.branch_id, l.id, v_patient, core.branch_today(l.branch_id), core.bill_head(l.branch_id, v_patient), p_key, core.current_user_id()) RETURNING * INTO d;
    FOR x IN SELECT e FROM jsonb_array_elements(p_data -> 'lines') e ORDER BY e ->> 'itemId' LOOP
        SELECT * INTO i FROM inv.items WHERE tenant_id = v_t AND id = (x ->> 'itemId')::uuid AND archived_at IS NULL;
        IF NOT FOUND THEN PERFORM core.raise_stale(false, 'item'); END IF;
        IF i.prescription_only OR i.controlled THEN RAISE EXCEPTION '% needs a prescription', core.item_label(i) USING ERRCODE = 'RC422', HINT = 'rx_required'; END IF;
        v_allergies := CASE WHEN v_patient IS NULL OR i.kind <> 'medicine' THEN '{}' ELSE core.allergy_matches(v_patient, i.medicine_code, core.item_label(i)) END;
        v_override := nullif(btrim(x ->> 'overrideReason'), '');
        IF v_allergies <> '{}' AND v_override IS NULL THEN RAISE EXCEPTION '% matches a recorded allergy. Say why it is sold all the same.', core.item_label(i) USING ERRCODE = 'RC422', HINT = 'allergy_unacknowledged'; END IF;
        PERFORM core.hand_out(d, l, i, (x ->> 'batchId')::uuid, (x ->> 'quantity')::numeric, NULL, false, NULL, v_allergies, v_override);
    END LOOP;
    IF core.has_feature('billing') THEN
        v_invoice := core.goods_invoice(d);
        SELECT total INTO v_total FROM bill.invoices WHERE tenant_id = v_t AND id = v_invoice;
        IF v_total > 0 AND p_data -> 'payment' ->> 'methodId' IS NOT NULL THEN
            v_payment := app.payment_record(p_key, jsonb_build_object('branchId', l.branch_id, 'patientId', v_patient, 'amount', v_total, 'methodId', p_data -> 'payment' ->> 'methodId', 'reference', p_data -> 'payment' ->> 'reference',
                'allocations', jsonb_build_array(jsonb_build_object('invoiceId', v_invoice, 'amount', v_total))));
        ELSIF v_total > 0 AND v_patient IS NULL THEN
            RAISE EXCEPTION 'Without a patient the sale is paid at once' USING ERRCODE = 'RC422', HINT = 'payment_required';
        END IF;
    END IF;
    PERFORM core.audit('counter_sale.recorded', 'dispensation', d.id, jsonb_build_object('invoice', v_invoice), l.branch_id);
    PERFORM core.emit('stock.changed', jsonb_build_object('id', d.id), l.branch_id);
    RETURN jsonb_build_object('id', d.id, 'invoiceId', v_invoice, 'paymentId', v_payment);
END $$;

-- ---- What came back (PH-8) ------------------------------------------------------------------------------------
-- Unopened and in date: it goes back into stock, and a credit note takes it off the invoice. Giving
-- money back stays with those who may (F-7).
CREATE OR REPLACE FUNCTION app.patient_return_post(p_dispensation uuid, p_key uuid, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); d inv.dispensations%ROWTYPE; l inv.stock_locations%ROWTYPE; v_inv bill.invoices%ROWTYPE; v_id uuid; v_credit uuid; v_items jsonb; x record; v_reason text := nullif(btrim(p_data ->> 'reason'), '');
BEGIN
    PERFORM core.assert_pharmacy(true);
    SELECT * INTO d FROM inv.dispensations WHERE tenant_id = v_t AND id = p_dispensation AND branch_id = ANY (core.my_branch_ids());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'sale'); END IF;
    IF d.patient_id IS NOT NULL THEN PERFORM core.assert_patient_change(d.patient_id, 'pharmacy.dispense'); END IF;
    PERFORM 1 FROM inv.dispensations WHERE tenant_id = v_t AND id = d.id FOR UPDATE; -- two returns of the same thing
    PERFORM core.stock_lock((SELECT jsonb_agg(DISTINCT jsonb_build_object('itemId', item_id)) FROM inv.dispensation_items WHERE tenant_id = v_t AND dispensation_id = d.id));
    SELECT id INTO v_id FROM inv.stock_documents WHERE tenant_id = v_t AND idempotency_key = p_key;
    IF FOUND THEN RETURN v_id; END IF;
    IF v_reason IS NULL THEN RAISE EXCEPTION 'Give a reason' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
    l := core.my_location(d.location_id);
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_data -> 'lines') e LEFT JOIN inv.dispensation_items i ON i.tenant_id = v_t AND i.dispensation_id = d.id AND i.id = (e ->> 'id')::uuid
                WHERE i.id IS NULL OR (e ->> 'quantity')::numeric > i.quantity - coalesce((SELECT sum(g.quantity) FROM inv.stock_ledger g WHERE g.tenant_id = v_t AND g.dispensation_item_id = i.id AND g.kind = 'patient_return'), 0)) THEN
        RAISE EXCEPTION 'More than was handed out cannot come back' USING ERRCODE = 'RC422', HINT = 'return_too_much';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_data -> 'lines') e JOIN inv.dispensation_items i ON i.tenant_id = v_t AND i.id = (e ->> 'id')::uuid JOIN inv.batches b ON b.tenant_id = v_t AND b.id = i.batch_id WHERE b.expires_on < core.branch_today(d.branch_id)) THEN
        RAISE EXCEPTION 'An expired batch cannot go back into stock' USING ERRCODE = 'RC422', HINT = 'batch_expired';
    END IF;
    IF d.invoice_id IS NOT NULL THEN
        SELECT * INTO v_inv FROM bill.invoices WHERE tenant_id = v_t AND id = d.invoice_id FOR UPDATE;
        -- The share of the line; the last piece takes what is left of it.
        SELECT jsonb_agg(jsonb_build_object('itemId', q.id, 'amount', q.amount)) INTO v_items FROM (
            SELECT b.id, least(b.total - c.credited, CASE WHEN r.quantity + g.returned >= b.quantity THEN b.total - c.credited ELSE round(b.total * r.quantity / b.quantity, 2) END) AS amount
              FROM (SELECT (e ->> 'id')::uuid AS id, sum((e ->> 'quantity')::numeric) AS quantity FROM jsonb_array_elements(p_data -> 'lines') e GROUP BY 1) r
              JOIN bill.invoice_items b ON b.tenant_id = v_t AND b.dispensation_item_id = r.id
              CROSS JOIN LATERAL (SELECT coalesce(sum(quantity), 0) AS returned FROM inv.stock_ledger WHERE tenant_id = v_t AND dispensation_item_id = r.id AND kind = 'patient_return') g
              CROSS JOIN LATERAL (SELECT coalesce(sum(total), 0) AS credited FROM bill.credit_note_items WHERE tenant_id = v_t AND invoice_item_id = b.id) c) q WHERE q.amount > 0;
        IF v_items IS NOT NULL THEN v_credit := core.credit_write(v_inv, p_key, v_reason, v_items); END IF;
    END IF;
    INSERT INTO inv.stock_documents (tenant_id, branch_id, kind, location_id, dispensation_id, credit_note_id, note, day, idempotency_key, created_by)
    VALUES (v_t, d.branch_id, 'patient_return', l.id, d.id, v_credit, v_reason, core.branch_today(d.branch_id), p_key, core.current_user_id()) RETURNING id INTO v_id;
    FOR x IN SELECT i.id, i.batch_id, sum((e ->> 'quantity')::numeric) AS quantity FROM jsonb_array_elements(p_data -> 'lines') e JOIN inv.dispensation_items i ON i.tenant_id = v_t AND i.id = (e ->> 'id')::uuid GROUP BY i.id, i.batch_id ORDER BY i.batch_id LOOP
        PERFORM core.stock_move(l, x.batch_id, x.quantity, 'patient_return', v_id, x.id);
    END LOOP;
    PERFORM core.audit('stock.returned_by_patient', 'dispensation', d.id, jsonb_build_object('patient', d.patient_id, 'reason', v_reason, 'creditNote', v_credit), d.branch_id);
    PERFORM core.emit('stock.changed', jsonb_build_object('id', v_id), d.branch_id);
    RETURN v_id;
END $$;

-- ---- Reading ------------------------------------------------------------------------------------------------------
-- For the label, the return, and looking back.
CREATE OR REPLACE FUNCTION app.dispensation_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); d inv.dispensations%ROWTYPE;
BEGIN
    PERFORM core.assert_pharmacy(false);
    SELECT * INTO d FROM inv.dispensations WHERE tenant_id = v_t AND id = p_id AND branch_id = ANY (core.my_branch_ids());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'sale'); END IF;
    IF d.patient_id IS NOT NULL THEN PERFORM core.assert_patient_open(d.patient_id); END IF;
    RETURN core.local_time(d.created_at, core.branch_tz(d.branch_id)) || jsonb_build_object('id', d.id, 'head', d.head, 'patientId', d.patient_id, 'invoiceId', d.invoice_id,
        'invoice', (SELECT number FROM bill.invoices WHERE tenant_id = v_t AND id = d.invoice_id), 'prescriptionId', d.prescription_id, 'prescription', (SELECT number FROM emr.prescriptions WHERE tenant_id = v_t AND id = d.prescription_id),
        'by', (SELECT full_name FROM core.users WHERE tenant_id = v_t AND id = d.created_by),
        'items', (SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'unit', i.unit, 'quantity', trim_scale(x.quantity)::text, 'batch', b.number, 'expiresOn', b.expires_on, 'substitutionReason', x.substitution_reason,
                              'returned', trim_scale(coalesce((SELECT sum(g.quantity) FROM inv.stock_ledger g WHERE g.tenant_id = v_t AND g.dispensation_item_id = x.id AND g.kind = 'patient_return'), 0))::text,
                              'dose', p.dose, 'route', p.route, 'frequency', p.frequency, 'durationDays', p.duration_days, 'instructions', p.instructions) ORDER BY x.position)
                    FROM inv.dispensation_items x JOIN inv.items i ON i.tenant_id = v_t AND i.id = x.item_id JOIN inv.batches b ON b.tenant_id = v_t AND b.id = x.batch_id
                    LEFT JOIN emr.prescription_items p ON p.tenant_id = v_t AND p.id = x.prescription_item_id WHERE x.tenant_id = v_t AND x.dispensation_id = d.id));
END $$;

-- text: an invoice or prescription number, or a patient's name or number.
CREATE OR REPLACE FUNCTION app.dispensation_list(p_branch uuid, p_text text, p_before uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_like text := '%' || replace(replace(replace(nullif(btrim(p_text), ''), '\', '\\'), '%', '\%'), '_', '\_') || '%'; v_rows jsonb;
BEGIN
    PERFORM core.assert_pharmacy(false);
    PERFORM core.assert_branch(p_branch);
    SELECT coalesce(jsonb_agg(core.local_time(q.created_at, core.branch_tz(p_branch)) || jsonb_build_object('id', q.id, 'patient', CASE WHEN p.id IS NOT NULL THEN core.patient_line(p) END, 'invoice', q.invoice, 'prescription', q.rx,
                   'by', (SELECT full_name FROM core.users u WHERE u.tenant_id = v_t AND u.id = q.created_by),
                   'items', (SELECT string_agg(DISTINCT x.name, ', ') FROM inv.dispensation_items x WHERE x.tenant_id = v_t AND x.dispensation_id = q.id)) ORDER BY q.id DESC), '[]') INTO v_rows
      FROM (SELECT d.*, i.number AS invoice, r.number AS rx FROM inv.dispensations d LEFT JOIN bill.invoices i ON i.tenant_id = v_t AND i.id = d.invoice_id LEFT JOIN emr.prescriptions r ON r.tenant_id = v_t AND r.id = d.prescription_id
              LEFT JOIN patient.patients p ON p.tenant_id = v_t AND p.id = d.patient_id
             WHERE d.tenant_id = v_t AND d.branch_id = p_branch AND (p_before IS NULL OR d.id < p_before) AND (v_like IS NULL OR i.number ILIKE v_like OR r.number ILIKE v_like OR p.full_name ILIKE v_like OR p.mrn ILIKE v_like)
             ORDER BY d.id DESC LIMIT 51) q LEFT JOIN patient.patients p ON p.tenant_id = v_t AND p.id = q.patient_id;
    RETURN jsonb_build_object('rows', CASE WHEN jsonb_array_length(v_rows) > 50 THEN v_rows - 50 ELSE v_rows END, 'more', jsonb_array_length(v_rows) > 50);
END $$;

COMMIT;
