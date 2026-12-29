-- =============================================================================
-- Invoices, payments, credit notes, refunds, expenses, financial reports: each function with
-- another clinic's ids and with a forged context (T-6), then the money rules F-1 to F-8.
-- Rolls back.
-- =============================================================================
BEGIN;
INSERT INTO core.platform_admins (id, email, full_name, role, status) VALUES ('00000000-0000-7000-8000-0000000000f8', 'root@t008.test', 'Root', 'super_admin', 'active');
CREATE FUNCTION sys.t_fails(p_sql text, p_hint text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE h text;
BEGIN
    BEGIN EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS h = PG_EXCEPTION_HINT;
        IF h IS DISTINCT FROM p_hint THEN RAISE EXCEPTION 'FAIL: % gave % (%), expected %', p_sql, h, SQLERRM, p_hint; END IF;
        RETURN;
    END;
    RAISE EXCEPTION 'FAIL: % was accepted, expected %', p_sql, p_hint;
END $$;
CREATE FUNCTION sys.t_h(p text) RETURNS bytea LANGUAGE sql AS $$ SELECT sha256(p::bytea) $$;
CREATE FUNCTION sys.t_ok(p boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', p_what; END IF; END $$;
CREATE FUNCTION sys.t_as(p_tenant uuid, p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('app.tenant_id', p_tenant::text, true), set_config('app.user_id', p_user::text, true) $$;
CREATE FUNCTION sys.t_join(p_user uuid) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ UPDATE core.users SET status = 'active' WHERE id = p_user $$;
CREATE FUNCTION sys.t_reads(p_patient uuid, p_purpose text) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$ SELECT count(*) FROM core.access_log WHERE patient_id = p_patient AND purpose = p_purpose $$;
CREATE FUNCTION sys.t_audits(p_id uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$ SELECT string_agg(action, ' ' ORDER BY id) FROM core.audit_log WHERE entity_id = p_id $$;
CREATE FUNCTION sys.t_feature(p_tenant uuid, p_on boolean) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
    INSERT INTO core.tenant_features (tenant_id, feature_code, enabled) VALUES (p_tenant, 'billing', p_on) ON CONFLICT (tenant_id, feature_code) DO UPDATE SET enabled = p_on $$;
CREATE FUNCTION sys.t_direct(p_sql text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN EXECUTE p_sql; END $$;
-- What is stored on the invoice is the sum of what is behind it.
CREATE FUNCTION sys.t_adds_up() RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$
    SELECT count(*) FROM bill.invoices i WHERE i.paid <> coalesce((SELECT sum(amount) FROM bill.payment_allocations WHERE invoice_id = i.id), 0) - coalesce((SELECT sum(amount) FROM bill.refunds WHERE invoice_id = i.id), 0)
        OR i.credited <> coalesce((SELECT sum(total) FROM bill.credit_notes WHERE invoice_id = i.id), 0) OR (i.net, i.tax, i.total) IS DISTINCT FROM (SELECT (coalesce(sum(net), 0), coalesce(sum(tax), 0), coalesce(sum(total), 0)) FROM bill.invoice_items WHERE invoice_id = i.id) $$;

SET LOCAL ROLE rivecore_app;
DO $$
DECLARE
    base jsonb := '{"categories":["general_practice"],"planCode":"multi_branch","currency":"USD","theme":"teal","trialDays":14,"branchName":"Main","timezone":"UTC","ownerName":"Owner"}';
    prac jsonb := '{"title":"Dr","registrationNo":"R1","portalVisible":true,"active":true,"specialties":[],"services":null}';
    pat jsonb := '{"fullName":"Maria Lopez","sex":"female","birthDate":"1990-05-01","phone":"+1 555 010 2030","email":null}';
    line jsonb := '{"name":"Dressing","quantity":"1","unitPrice":"100","discount":"0"}';
    a uuid; b uuid; ao uuid; bo uuid; ab uuid; ab2 uuid; bb uuid; doc uuid; desk uuid; cash uuid; acc uuid; mgr uuid; r jsonb; x jsonb; s text; f text; v int; k uuid; today date := (now() AT TIME ZONE 'UTC')::date;
    bp uuid; b_visit uuid; b_inv uuid; b_pay uuid; b_exp uuid; b_svc uuid; b_tax uuid; b_method uuid; b_prac uuid; b_item uuid;
    p1 uuid; p2 uuid; visit uuid; inv uuid; inv2 uuid; pay uuid; svc uuid; svc2 uuid; tax uuid; method uuid; card uuid; d_prac uuid; item uuid; ex uuid;
BEGIN
    PERFORM set_config('app.platform_admin_id', '00000000-0000-7000-8000-0000000000f8', true);
    a := plat.tenant_create(base || '{"name":"Alpha","slug":"t008-alpha","ownerEmail":"a@t008.test"}', sys.t_h('8a')) ->> 'id';
    b := plat.tenant_create(base || '{"name":"Beta","slug":"t008-beta","ownerEmail":"b@t008.test"}', sys.t_h('8b')) ->> 'id';
    ao := plat.tenant_get(a) -> 'owners' -> 0 ->> 'id'; bo := plat.tenant_get(b) -> 'owners' -> 0 ->> 'id';
    PERFORM sys.t_join(ao), sys.t_join(bo);
    PERFORM set_config('app.platform_admin_id', '', true);

    -- ---- Clinic B: the target, with one of everything.
    PERFORM sys.t_as(b, bo);
    bb := app.branch_list() -> 0 ->> 'id';
    doc := app.staff_save(NULL, NULL, jsonb_build_object('fullName', 'Bea Doc', 'email', 'doc@b.t008.test', 'roles', '["doctor"]'::jsonb, 'branchIds', jsonb_build_array(bb)), sys.t_h('8bd')) ->> 'id';
    PERFORM sys.t_join(doc);
    b_prac := app.practitioner_save(doc, NULL, prac) ->> 'id'; b_svc := app.service_list() -> 0 ->> 'id'; b_tax := app.tax_rate_save(NULL, NULL, '{"name":"VAT","rate":"20"}') ->> 'id';
    b_method := app.billing_options_get() #>> '{methods,0,id}';
    bp := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', bb)) ->> 'id';
    PERFORM sys.t_as(b, doc);
    b_visit := app.encounter_start(jsonb_build_object('patientId', bp, 'branchId', bb));
    PERFORM sys.t_as(b, bo);
    b_inv := app.invoice_save(NULL, NULL, gen_random_uuid(), jsonb_build_object('branchId', bb, 'patientId', bp, 'items', jsonb_build_array(line))) ->> 'id'; PERFORM app.invoice_issue(b_inv, NULL);
    b_item := app.invoice_get(b_inv) #>> '{items,0,id}';
    b_pay := app.payment_record(gen_random_uuid(), jsonb_build_object('branchId', bb, 'patientId', bp, 'methodId', b_method, 'amount', '40', 'allocations', jsonb_build_array(jsonb_build_object('invoiceId', b_inv, 'amount', '40'))));
    b_exp := app.expense_record(gen_random_uuid(), jsonb_build_object('branchId', bb, 'day', today, 'category', 'rent', 'amount', '10', 'methodId', b_method));

    -- ---- Clinic A and its people.
    PERFORM sys.t_as(a, ao);
    ab := app.branch_list() -> 0 ->> 'id';
    ab2 := app.branch_save(NULL, NULL, '{"name":"Second","timezone":"UTC","phone":null,"email":null,"address":null}') ->> 'id';
    FOR s, f IN SELECT * FROM (VALUES ('doc', '["doctor"]'), ('desk', '["receptionist"]'), ('cash', '["cashier"]'), ('acc', '["accountant"]'), ('mgr', '["branch_manager"]')) t LOOP
        r := app.staff_save(NULL, NULL, jsonb_build_object('fullName', s, 'email', s || '@a.t008.test', 'roles', f::jsonb, 'branchIds', jsonb_build_array(ab)), sys.t_h('8a' || s));
        PERFORM sys.t_join((r ->> 'id')::uuid);
        CASE s WHEN 'doc' THEN doc := r ->> 'id'; WHEN 'desk' THEN desk := r ->> 'id'; WHEN 'cash' THEN cash := r ->> 'id'; WHEN 'acc' THEN acc := r ->> 'id'; ELSE mgr := r ->> 'id'; END CASE;
    END LOOP;
    d_prac := app.practitioner_save(doc, NULL, prac) ->> 'id';
    tax := app.tax_rate_save(NULL, NULL, '{"name":"VAT","rate":"17.5"}') ->> 'id';
    r := app.service_list();
    svc := r -> 0 ->> 'id'; svc2 := r -> 1 ->> 'id';
    PERFORM app.service_save(svc, (r -> 0 ->> 'version')::int, (r -> 0) || jsonb_build_object('price', '50.00', 'taxRateId', tax));
    PERFORM app.service_save(svc2, (r -> 1 ->> 'version')::int, (r -> 1) || jsonb_build_object('price', NULL, 'taxRateId', NULL));
    p1 := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', ab)) ->> 'id';
    p2 := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', ab, 'fullName', 'Bo Noble', 'phone', '99999999')) ->> 'id';
    r := app.billing_options_get();
    method := r #>> '{methods,0,id}'; card := r #>> '{methods,1,id}';
    PERFORM sys.t_ok(r ->> 'discountLimit' = '10' AND r ->> 'taxesIncluded' = 'false' AND r #>> '{taxes,0,rate}' = '17.50', 'options: ' || r::text);

    -- ---- A visit becomes an invoice: the booked service once, and what was done (BL-1).
    PERFORM sys.t_as(a, desk);
    s := app.walk_in_create(gen_random_uuid(), jsonb_build_object('branchId', ab, 'patientId', p1, 'serviceId', svc)) ->> 'id';
    PERFORM sys.t_as(a, doc);
    visit := app.encounter_start(jsonb_build_object('ticketId', s));
    v := app.encounter_save(visit, 1, jsonb_build_object('templateId', NULL, 'answers', '{"main_complaint":"Cut"}'::jsonb, 'diagnoses', '[]'::jsonb, 'procedures', jsonb_build_array(jsonb_build_object('serviceId', svc2, 'quantity', 2))));
    PERFORM sys.t_as(a, desk);
    PERFORM sys.t_ok(app.billing_today_get(ab) -> 'toBill' = '[]', 'an open visit is not to be billed yet');
    PERFORM sys.t_fails(format('SELECT app.invoice_draft_from_encounter(%L)', visit), 'visit_open');
    PERFORM sys.t_as(a, doc);
    PERFORM app.encounter_sign(visit, v);
    PERFORM sys.t_fails(format('SELECT app.invoice_draft_from_encounter(%L)', visit), 'permission_denied');
    PERFORM sys.t_fails(format('SELECT app.patient_billing_get(%L)', p1), 'permission_denied');
    PERFORM sys.t_ok(app.patient_get(p1) -> 'balance' = 'null', 'a doctor sees no balance');
    PERFORM sys.t_as(a, desk);
    r := app.billing_today_get(ab);
    PERFORM sys.t_ok(r #>> '{toBill,0,encounterId}' = visit::text AND r -> 'money' = 'null', 'signed: to be billed. Reception sees no totals: ' || r::text);
    inv := app.invoice_draft_from_encounter(visit);
    PERFORM sys.t_ok(inv = app.invoice_draft_from_encounter(visit), 'the same draft again');
    r := app.invoice_get(inv);
    PERFORM sys.t_ok(jsonb_array_length(r -> 'items') = 2 AND r #>> '{items,0,serviceId}' = svc::text AND r #>> '{items,0,total}' = '58.75' AND r #>> '{items,1,quantity}' = '2' AND r #> '{items,1,unitPrice}' = 'null'
                     AND r ->> 'practitionerId' = d_prac::text AND r ->> 'total' = '58.75' AND r ->> 'tax' = '8.75', 'from the visit: ' || r::text);
    PERFORM sys.t_ok(app.billing_today_get(ab) -> 'toBill' = '[]' AND app.billing_today_get(ab) ->> 'drafts' = '1', 'no longer to be billed');
    PERFORM sys.t_fails(format('SELECT app.invoice_issue(%L, %s)', inv, r ->> 'version'), 'price_missing');

    -- ---- Rounding, percent and amount, and the limit (F-2, F-7, BL-2).
    x := jsonb_build_object('items', jsonb_build_array(jsonb_build_object('serviceId', svc, 'quantity', '3', 'unitPrice', '49.99', 'discount', '2.5%', 'name', 'Hacked name', 'taxRateId', NULL), jsonb_build_object('serviceId', svc2, 'quantity', '1', 'unitPrice', '0.05', 'discount', '0.01')));
    v := app.invoice_save(inv, (r ->> 'version')::int, NULL, x) ->> 'version';
    r := app.invoice_get(inv);
    -- 149.97 - 3.75 = 146.22; tax 25.5885 = 25.59
    PERFORM sys.t_ok(r #>> '{items,0,name}' <> 'Hacked name' AND r #>> '{items,0,discountAmount}' = '3.75' AND r #>> '{items,0,discount}' = '2.5%' AND r #>> '{items,0,tax}' = '25.59' AND r #>> '{items,0,total}' = '171.81' AND r ->> 'total' = '171.85'
                     AND r ->> 'reduction' = '3.79', 'rounding: ' || r::text);
    PERFORM sys.t_fails(format('SELECT app.invoice_save(%L, 1, NULL, %L)', inv, x), 'version_conflict');
    FOREACH s IN ARRAY ARRAY['{"unitPrice":"40"}', '{"discount":"10.01%"}', '{"discount":"6"}'] LOOP -- a lower price is a discount too
        PERFORM sys.t_fails(format('SELECT app.invoice_save(%L, %s, NULL, %L)', inv, v, jsonb_build_object('discountReason', 'Friend', 'items', jsonb_build_array(jsonb_build_object('serviceId', svc, 'quantity', '1', 'unitPrice', '50', 'discount', '0') || s::jsonb))), 'discount_limit');
    END LOOP;
    PERFORM sys.t_fails(format('SELECT app.invoice_save(%L, %s, NULL, %L)', inv, v, jsonb_build_object('items', jsonb_build_array(line || '{"discount":"100.01"}'))), 'discount_too_large');
    PERFORM sys.t_fails(format('SELECT app.invoice_save(%L, %s, NULL, %L)', inv, v, jsonb_build_object('items', jsonb_build_array(line || '{"quantity":"9999","unitPrice":"99999999"}'))), 'amount_too_large');
    PERFORM sys.t_as(a, mgr);
    x := jsonb_build_object('items', jsonb_build_array(jsonb_build_object('serviceId', svc, 'quantity', '2', 'unitPrice', '50', 'discount', '20%')));
    PERFORM sys.t_fails(format('SELECT app.invoice_save(%L, %s, NULL, %L)', inv, v, x), 'discount_reason');
    v := app.invoice_save(inv, v, NULL, x || '{"discountReason":"Family"}') ->> 'version';
    PERFORM sys.t_as(a, desk); -- what the manager allowed stays, but does not grow in amount or share
    v := app.invoice_save(inv, v, NULL, x || '{"note":"Thank you"}') ->> 'version';
    r := app.invoice_get(inv);
    PERFORM sys.t_ok(r ->> 'discountBy' = 'mgr' AND r ->> 'discountReason' = 'Family' AND r ->> 'total' = '94.00', 'allowed by the manager: ' || r::text);
    PERFORM sys.t_fails(format('SELECT app.invoice_save(%L, %s, NULL, %L)', inv, v, jsonb_set(x, '{items,0,discount}', '"21%"')), 'discount_limit');
    PERFORM sys.t_fails(format('SELECT app.invoice_save(%L, %s, NULL, %L)', inv, v, jsonb_set(jsonb_set(x, '{items,0,discount}', '"20"'), '{items,0,quantity}', '"1"')), 'discount_limit');

    -- ---- Issued: numbered, locked (BL-3, F-3).
    PERFORM sys.t_ok(app.invoice_issue(inv, v) = 'INV-00001', 'the first number');
    r := app.invoice_get(inv);
    PERFORM sys.t_ok(r ->> 'status' = 'issued' AND r ->> 'day' = today::text AND r #>> '{head,patient}' = 'Maria Lopez' AND r ->> 'due' = '94.00' AND r #>> '{taxes,0,amount}' = '14.00', 'issued: ' || r::text);
    PERFORM sys.t_fails(format('SELECT app.invoice_save(%L, %s, NULL, %L)', inv, r ->> 'version', x), 'invoice_locked');
    PERFORM sys.t_fails(format('SELECT app.invoice_issue(%L, %s)', inv, r ->> 'version'), 'invoice_locked');
    PERFORM sys.t_fails(format('SELECT app.invoice_void(%L, %s)', inv, r ->> 'version'), 'invoice_locked');
    FOREACH s IN ARRAY ARRAY[format('UPDATE bill.invoices SET total = 1, net = 1, tax = 0 WHERE id = %L', inv), format('UPDATE bill.invoices SET status = ''draft'' WHERE id = %L', inv), format('DELETE FROM bill.invoices WHERE id = %L', inv), format('UPDATE bill.invoice_items SET net = 0 WHERE invoice_id = %L', inv),
        format('DELETE FROM bill.invoice_items WHERE invoice_id = %L', inv), format('INSERT INTO bill.invoice_items (tenant_id, invoice_id, position, source, name, quantity, net, tax, total) VALUES (%L, %L, 9, ''manual'', ''x'', 1, 0, 0, 0)', a, inv)]
    LOOP PERFORM sys.t_fails(format('SELECT sys.t_direct(%L)', s), 'invoice_locked'); END LOOP;

    -- ---- Payments: in parts, over several invoices, once per key, never too much (BL-4).
    k := gen_random_uuid();
    r := app.invoice_save(NULL, NULL, k, jsonb_build_object('branchId', ab, 'patientId', p1, 'practitionerId', d_prac, 'items', jsonb_build_array(line)));
    inv2 := r ->> 'id';
    PERFORM sys.t_ok(app.invoice_save(NULL, NULL, k, jsonb_build_object('branchId', ab, 'patientId', p1, 'items', '[]'::jsonb)) = r, 'one invoice per key');
    x := jsonb_build_object('branchId', ab, 'patientId', p1, 'methodId', method, 'amount', '94', 'allocations', jsonb_build_array(jsonb_build_object('invoiceId', inv, 'amount', '30'), jsonb_build_object('invoiceId', inv2, 'amount', '64')));
    PERFORM sys.t_fails(format('SELECT app.payment_record(gen_random_uuid(), %L)', x), 'invoice_not_issued');
    PERFORM sys.t_ok(app.invoice_issue(inv2, (r ->> 'version')::int) = 'INV-00002', 'no gap after a failure');
    PERFORM sys.t_ok(app.patient_get(p1) ->> 'balance' = '194.00' AND app.patient_billing_get(p1) ->> 'balance' = '194.00', 'the balance');
    PERFORM sys.t_fails(format('SELECT app.payment_record(gen_random_uuid(), %L)', x || '{"amount":"95"}'), 'payment_mismatch');
    PERFORM sys.t_fails(format('SELECT app.payment_record(gen_random_uuid(), %L)', x || jsonb_build_object('amount', '94', 'allocations', jsonb_build_array(jsonb_build_object('invoiceId', inv, 'amount', '104'), jsonb_build_object('invoiceId', inv2, 'amount', '-10')))), 'payment_mismatch');
    PERFORM sys.t_fails(format('SELECT app.payment_record(gen_random_uuid(), %L)', x || jsonb_build_object('amount', '94.01', 'allocations', jsonb_build_array(jsonb_build_object('invoiceId', inv, 'amount', '94.01')))), 'payment_too_much');
    PERFORM sys.t_fails(format('SELECT app.payment_record(gen_random_uuid(), %L)', x || jsonb_build_object('patientId', p2)), 'not_found');
    PERFORM sys.t_as(a, cash);
    k := gen_random_uuid();
    pay := app.payment_record(k, x);
    PERFORM sys.t_ok(pay = app.payment_record(k, x), 'one payment per key');
    r := app.invoice_get(inv);
    PERFORM sys.t_ok(r ->> 'status' = 'partly_paid' AND r ->> 'due' = '64.00' AND r #>> '{payments,0,number}' = 'RCT-00001' AND app.patient_get(p1) ->> 'balance' = '100.00', 'partly paid: ' || r::text);
    r := app.payment_get(pay);
    PERFORM sys.t_ok(jsonb_array_length(r -> 'invoices') = 2 AND r ->> 'amount' = '94.00' AND r ->> 'by' = 'cash', 'the receipt: ' || r::text);
    PERFORM sys.t_fails(format('SELECT sys.t_direct(%L)', format('UPDATE bill.payments SET amount = 1 WHERE id = %L', pay)), 'payment_locked');
    PERFORM sys.t_fails(format('SELECT sys.t_direct(%L)', format('DELETE FROM bill.payments WHERE id = %L', pay)), 'payment_locked');
    PERFORM sys.t_as(a, ao);
    PERFORM app.payment_record(gen_random_uuid(), x || jsonb_build_object('methodId', card, 'amount', '64', 'allocations', jsonb_build_array(jsonb_build_object('invoiceId', inv, 'amount', '64'))));
    PERFORM sys.t_ok(app.invoice_get(inv) ->> 'status' = 'paid', 'paid');

    -- ---- Credit notes and refunds (BL-5, F-4).
    item := app.invoice_get(inv) #>> '{items,0,id}';
    PERFORM sys.t_fails(format('SELECT app.refund_record(%L, gen_random_uuid(), %L)', pay, jsonb_build_object('invoiceId', inv, 'kind', 'refund', 'amount', '10', 'methodId', method, 'branchId', ab, 'reason', 'x')), 'refund_needs_credit');
    x := jsonb_build_object('reason', 'Not done', 'items', jsonb_build_array(jsonb_build_object('itemId', item, 'amount', '33.33')));
    PERFORM sys.t_as(a, mgr);
    PERFORM sys.t_fails(format('SELECT app.credit_note_issue(%L, gen_random_uuid(), %L)', inv, x), 'permission_denied');
    PERFORM sys.t_fails(format('SELECT app.refund_record(%L, gen_random_uuid(), %L)', pay, jsonb_build_object('invoiceId', inv, 'kind', 'correction', 'amount', '10', 'reason', 'x')), 'permission_denied');
    PERFORM sys.t_as(a, ao);
    k := gen_random_uuid();
    s := app.credit_note_issue(inv, k, x);
    PERFORM sys.t_ok(s = app.credit_note_issue(inv, k, x)::text, 'one credit note per key');
    PERFORM sys.t_fails(format('SELECT app.credit_note_issue(%L, gen_random_uuid(), %L)', inv, jsonb_set(x, '{items,0,amount}', '"60.68"')), 'credit_too_much');
    PERFORM sys.t_fails(format('SELECT app.credit_note_issue(%L, gen_random_uuid(), %L)', inv, jsonb_set(x, '{items,0,itemId}', to_jsonb(b_item))), 'credit_too_much');
    PERFORM sys.t_fails(format('SELECT app.credit_note_issue(%L, gen_random_uuid(), ''{"reason":" ","items":[]}'')', inv), 'invalid_input');
    r := app.invoice_get(inv);
    PERFORM sys.t_ok(r #>> '{creditNotes,0,number}' = 'CN-00001' AND r #>> '{creditNotes,0,tax}' = '4.96' AND r ->> 'due' = '-33.33' AND r ->> 'status' = 'paid', 'credited: ' || r::text);
    x := jsonb_build_object('invoiceId', inv, 'kind', 'refund', 'amount', '33.33', 'methodId', card, 'branchId', ab, 'reason', 'Not done');
    PERFORM sys.t_fails(format('SELECT app.refund_record(%L, gen_random_uuid(), %L)', pay, x), 'refund_too_much'); -- that payment only brought 30
    PERFORM sys.t_fails(format('SELECT app.refund_record(%L, gen_random_uuid(), %L)', r #>> '{payments,1,id}', x || '{"amount":"33.34"}'), 'refund_too_much');
    k := gen_random_uuid();
    s := app.refund_record((r #>> '{payments,1,id}')::uuid, k, x);
    PERFORM sys.t_ok(s = app.refund_record((r #>> '{payments,1,id}')::uuid, k, x)::text, 'one refund per key');
    r := app.invoice_get(inv);
    PERFORM sys.t_ok(r ->> 'due' = '0.00' AND r #>> '{refunds,0,number}' = 'RCT-00003' AND r #>> '{payments,1,left}' = '30.67', 'given back: ' || r::text);
    -- The rest of the line takes the rest of its tax: 14.00 in all.
    PERFORM app.credit_note_issue(inv, gen_random_uuid(), jsonb_build_object('reason', 'All', 'items', jsonb_build_array(jsonb_build_object('itemId', item, 'amount', '60.67'))));
    r := app.invoice_get(inv);
    PERFORM sys.t_ok(r #>> '{creditNotes,1,tax}' = '9.04' AND r ->> 'status' = 'credited' AND r ->> 'due' = '-60.67', 'credited in full: ' || r::text);
    PERFORM sys.t_ok(app.patient_billing_get(p1) #>> '{toBill,0,encounterId}' = visit::text, 'and the visit can be billed again');
    PERFORM app.refund_record(pay, gen_random_uuid(), jsonb_build_object('invoiceId', inv2, 'kind', 'correction', 'amount', '64', 'reason', 'Typed for the wrong patient'));
    r := app.invoice_get(inv2);
    PERFORM sys.t_ok(r ->> 'due' = '100.00' AND r ->> 'status' = 'issued' AND r #>> '{refunds,0,method}' = 'Cash', 'a payment entered by mistake: open again: ' || r::text);
    PERFORM sys.t_fails(format('SELECT app.refund_record(%L, gen_random_uuid(), %L)', pay, jsonb_build_object('invoiceId', inv2, 'kind', 'correction', 'amount', '1', 'reason', 'x')), 'refund_too_much');
    PERFORM sys.t_ok(sys.t_adds_up() = 0, 'every invoice is the sum of what is behind it');

    -- ---- Taxes in the price; a draft thrown away.
    r := app.settings_get();
    PERFORM app.settings_update((r ->> 'version')::int, 'billing', '{"discountLimit":0,"taxesIncluded":true,"invoiceNote":"Pay within 14 days"}');
    r := app.invoice_save(NULL, NULL, gen_random_uuid(), jsonb_build_object('branchId', ab, 'patientId', p2, 'items', jsonb_build_array(line || jsonb_build_object('taxRateId', tax))));
    x := app.invoice_get((r ->> 'id')::uuid);
    PERFORM sys.t_ok(x ->> 'net' = '85.11' AND x ->> 'tax' = '14.89' AND x ->> 'total' = '100.00', 'taxes included: ' || x::text);
    PERFORM app.invoice_void((r ->> 'id')::uuid, (r ->> 'version')::int);
    PERFORM sys.t_fails(format('SELECT app.invoice_get(%L)', r ->> 'id'), 'not_found');
    r := app.invoice_save(NULL, NULL, gen_random_uuid(), jsonb_build_object('branchId', ab, 'patientId', p2, 'items', '[]'::jsonb));
    PERFORM sys.t_fails(format('SELECT app.invoice_issue(%L, NULL)', r ->> 'id'), 'invoice_empty');
    PERFORM app.invoice_save((r ->> 'id')::uuid, NULL, NULL, jsonb_build_object('items', jsonb_build_array(line)));
    PERFORM sys.t_ok(app.invoice_issue((r ->> 'id')::uuid, NULL) = 'INV-00003', 'no gap after a draft that was thrown away');
    PERFORM sys.t_ok(app.invoice_get((r ->> 'id')::uuid) #>> '{head,note}' LIKE 'Pay%', 'the note of the clinic');

    -- ---- Lists.
    PERFORM sys.t_ok(jsonb_array_length(app.invoice_list(ab, 'unpaid', NULL, NULL) -> 'rows') = 3 AND jsonb_array_length(app.invoice_list(ab, 'all', 'lopez', NULL) -> 'rows') = 2 AND app.invoice_list(ab, 'all', 'INV-00002', NULL) #>> '{rows,0,id}' = inv2::text
                     AND app.invoice_list(ab, 'all', '%', NULL) -> 'rows' = '[]' AND jsonb_array_length(app.invoice_list(ab, 'all', NULL, inv2) -> 'rows') = 1 AND app.invoice_list(ab, 'draft', NULL, NULL) -> 'rows' = '[]', 'lists');

    -- ---- Expenses (BL-9): reversed, not edited.
    PERFORM sys.t_as(a, acc);
    k := gen_random_uuid();
    x := jsonb_build_object('branchId', ab, 'day', today, 'category', 'rent', 'amount', '40.50', 'methodId', method, 'note', 'January');
    ex := app.expense_record(k, x);
    PERFORM sys.t_ok(ex = app.expense_record(k, x), 'one expense per key');
    PERFORM sys.t_fails(format('SELECT app.expense_record(gen_random_uuid(), %L)', x || jsonb_build_object('day', today + 1)), 'day_in_future');
    PERFORM app.expense_reverse(app.expense_record(gen_random_uuid(), x || '{"amount":"999"}'), 'A typing mistake');
    PERFORM app.expense_reverse(ex, NULL);
    PERFORM sys.t_fails(format('SELECT app.expense_reverse(%L, NULL)', ex), 'version_conflict');
    PERFORM app.expense_record(gen_random_uuid(), x);
    r := app.expense_list(ab, today, today, '{}');
    PERFORM sys.t_ok(r ->> 'total' = '40.50' AND jsonb_array_length(r -> 'rows') = 3, 'expenses: ' || r::text);
    PERFORM sys.t_as(a, desk);
    PERFORM sys.t_fails(format('SELECT app.expense_list(%L, %L, %L, ''{}'')', ab, today, today), 'permission_denied');

    -- ---- Reports. Revenue: 80 - 80 credited + 100 + 100, less tax; collected 94 + 64 - 33.33 - 64.
    PERFORM sys.t_as(a, acc);
    r := app.report_revenue(NULL, today, today);
    PERFORM sys.t_ok(r ->> 'revenue' = '200.00' AND r ->> 'tax' = '0.00' AND r ->> 'discounts' = '20.00' AND r ->> 'credits' = '80.00' AND r ->> 'refunds' = '33.33' AND r ->> 'invoices' = '3' AND jsonb_array_length(r -> 'byBranch') = 1, 'revenue: ' || r::text);
    r := app.report_collections(ab, today, today);
    PERFORM sys.t_ok(r ->> 'net' = '60.67' AND r ->> 'onlyMine' = 'false' AND jsonb_array_length(r -> 'rows') = 3, 'collections: ' || r::text);
    r := app.report_outstanding(NULL);
    PERFORM sys.t_ok(r ->> 'owed' = '200.00' AND r ->> 'owedToPatients' = '60.67' AND r #>> '{rows,0,total}' = '100.00' AND r #>> '{rows,1,total}' = '39.33', 'outstanding: ' || r::text);
    r := app.report_profit(NULL, today, today);
    PERFORM sys.t_ok(r ->> 'profit' = '159.50' AND r #>> '{byCategory,0,amount}' = '40.50' AND jsonb_array_length(r -> 'months') = 1, 'profit: ' || r::text);
    r := app.billing_today_get(ab) -> 'money';
    PERFORM sys.t_ok(r ->> 'collectedToday' = '60.67' AND r ->> 'revenueToday' = '200.00' AND r ->> 'outstanding' = '200.00', 'today: ' || r::text);
    PERFORM sys.t_ok(app.report_export('revenue', NULL, today, today) ->> 'revenue' = '200.00', 'an export');
    PERFORM sys.t_fails(format('SELECT app.report_export(''nothing'', NULL, %L, %L)', today, today), 'invalid_input');
    PERFORM sys.t_as(a, cash);
    r := app.report_collections(NULL, today, today);
    PERFORM sys.t_ok(r ->> 'net' = '94.00' AND r ->> 'onlyMine' = 'true', 'a cashier sees their own: ' || r::text);
    FOREACH s IN ARRAY ARRAY['app.report_revenue', 'app.report_profit'] LOOP PERFORM sys.t_fails(format('SELECT %s(NULL, %L, %L)', s, today, today), 'permission_denied'); END LOOP;
    PERFORM sys.t_fails(format('SELECT app.report_export(''profit'', NULL, %L, %L)', today, today), 'permission_denied');
    -- "branch": a manager of one branch does not see the other.
    PERFORM sys.t_as(a, mgr);
    PERFORM sys.t_fails(format('SELECT app.report_revenue(%L, %L, %L)', ab2, today, today), 'not_found');

    -- ---- With B's ids: not found, every time. As the owner, who may do all of it.
    PERFORM sys.t_as(a, ao);
    k := gen_random_uuid();
    r := app.invoice_save(NULL, NULL, k, jsonb_build_object('branchId', ab, 'patientId', p2, 'items', jsonb_build_array(line)));
    item := r ->> 'id'; v := r ->> 'version';
    FOREACH s IN ARRAY ARRAY[
        format('app.invoice_draft_from_encounter(%L)', b_visit), format('app.invoice_get(%L)', b_inv), format('app.invoice_save(%L, 1, NULL, ''{"items":[]}'')', b_inv), format('app.invoice_void(%L, 1)', b_inv), format('app.invoice_issue(%L, 1)', b_inv),
        format('app.invoice_save(NULL, NULL, gen_random_uuid(), %L)', jsonb_build_object('branchId', bb, 'patientId', p1, 'items', '[]'::jsonb)), format('app.invoice_save(NULL, NULL, gen_random_uuid(), %L)', jsonb_build_object('branchId', ab, 'patientId', bp, 'items', '[]'::jsonb)),
        format('app.invoice_save(%L, %s, NULL, %L)', item, v, jsonb_build_object('items', jsonb_build_array(line || jsonb_build_object('serviceId', b_svc)))), format('app.invoice_save(%L, %s, NULL, %L)', item, v, jsonb_build_object('items', jsonb_build_array(line || jsonb_build_object('taxRateId', b_tax)))),
        format('app.invoice_save(%L, %s, NULL, %L)', item, v, jsonb_build_object('practitionerId', b_prac, 'items', '[]'::jsonb)),
        format('app.payment_record(gen_random_uuid(), %L)', jsonb_build_object('branchId', ab, 'patientId', p1, 'methodId', method, 'amount', '1', 'allocations', jsonb_build_array(jsonb_build_object('invoiceId', b_inv, 'amount', '1')))),
        format('app.payment_record(gen_random_uuid(), %L)', jsonb_build_object('branchId', ab, 'patientId', p1, 'methodId', b_method, 'amount', '1', 'allocations', jsonb_build_array(jsonb_build_object('invoiceId', inv2, 'amount', '1')))),
        format('app.payment_record(gen_random_uuid(), %L)', jsonb_build_object('branchId', bb, 'patientId', bp, 'methodId', b_method, 'amount', '1', 'allocations', '[]'::jsonb)),
        format('app.credit_note_issue(%L, gen_random_uuid(), ''{"reason":"x","items":[]}'')', b_inv), format('app.refund_record(%L, gen_random_uuid(), %L)', b_pay, jsonb_build_object('invoiceId', b_inv, 'kind', 'correction', 'amount', '1', 'reason', 'x')),
        format('app.refund_record(%L, gen_random_uuid(), %L)', b_pay, jsonb_build_object('invoiceId', inv2, 'kind', 'correction', 'amount', '1', 'reason', 'x')), format('app.payment_get(%L)', b_pay), format('app.patient_billing_get(%L)', bp), format('app.invoice_list(%L, ''all'', NULL, NULL)', bb),
        format('app.billing_today_get(%L)', bb), format('app.expense_record(gen_random_uuid(), %L)', jsonb_build_object('branchId', bb, 'day', today, 'category', 'rent', 'amount', '1', 'methodId', method)),
        format('app.expense_record(gen_random_uuid(), %L)', jsonb_build_object('branchId', ab, 'day', today, 'category', 'rent', 'amount', '1', 'methodId', b_method)), format('app.expense_reverse(%L, NULL)', b_exp), format('app.expense_list(%L, %L, %L, ''{}'')', bb, today, today),
        format('app.report_revenue(%L, %L, %L)', bb, today, today), format('app.report_collections(%L, %L, %L)', bb, today, today), format('app.report_outstanding(%L)', bb), format('app.report_profit(%L, %L, %L)', bb, today, today), format('app.report_export(''revenue'', %L, %L, %L)', bb, today, today)]
    LOOP PERFORM sys.t_fails('SELECT ' || s, 'not_found'); END LOOP;
    -- A's owner in B's clinic, then nobody at all.
    FOR f IN SELECT unnest(ARRAY[format('app.invoice_draft_from_encounter(%L)', b_visit), format('app.invoice_get(%L)', b_inv), format('app.invoice_save(%L, NULL, NULL, ''{"items":[]}'')', b_inv), format('app.invoice_issue(%L, NULL)', b_inv), format('app.invoice_void(%L, NULL)', b_inv),
        format('app.payment_record(gen_random_uuid(), %L)', jsonb_build_object('branchId', bb, 'patientId', bp)), format('app.credit_note_issue(%L, gen_random_uuid(), ''{}'')', b_inv), format('app.refund_record(%L, gen_random_uuid(), %L)', b_pay, jsonb_build_object('invoiceId', b_inv)),
        format('app.payment_get(%L)', b_pay), format('app.patient_billing_get(%L)', bp), format('app.invoice_list(%L, ''all'', NULL, NULL)', bb), format('app.billing_today_get(%L)', bb), 'app.billing_options_get()', format('app.expense_reverse(%L, NULL)', b_exp),
        format('app.expense_record(gen_random_uuid(), %L)', jsonb_build_object('branchId', bb)), format('app.expense_list(%L, %L, %L, ''{}'')', bb, today, today), format('app.report_revenue(NULL, %L, %L)', today, today), format('app.report_collections(NULL, %L, %L)', today, today), 'app.report_outstanding(NULL)',
        format('app.report_profit(NULL, %L, %L)', today, today), format('app.report_export(''revenue'', NULL, %L, %L)', today, today)])
    LOOP
        FOR s IN SELECT unnest(ARRAY[b::text, '']) LOOP
            PERFORM set_config('app.tenant_id', s, true);
            BEGIN EXECUTE 'SELECT ' || f; RAISE EXCEPTION 'FAIL: % answered in a forged context', f;
            EXCEPTION WHEN SQLSTATE 'RC401' OR SQLSTATE 'RC403' THEN NULL; END;
        END LOOP;
    END LOOP;

    -- ---- A merge takes the money along and gives it back, with what was paid since.
    PERFORM sys.t_as(a, ao);
    PERFORM app.patient_merge(p2, p1);
    PERFORM sys.t_ok(app.patient_get(p1) ->> 'balance' = '139.33', 'the balance of both: ' || (app.patient_get(p1) ->> 'balance'));
    inv := app.invoice_list(ab, 'all', 'INV-00003', NULL) #>> '{rows,0,id}';
    PERFORM app.payment_record(gen_random_uuid(), jsonb_build_object('branchId', ab, 'patientId', p1, 'methodId', method, 'amount', '25', 'allocations', jsonb_build_array(jsonb_build_object('invoiceId', inv, 'amount', '25'))));
    PERFORM app.patient_unmerge(p2);
    PERFORM sys.t_ok(app.patient_get(p1) ->> 'balance' = '39.33' AND app.patient_get(p2) ->> 'balance' = '75.00' AND jsonb_array_length(app.patient_billing_get(p2) -> 'payments') = 1, 'and back');
    PERFORM sys.t_ok(sys.t_adds_up() = 0, 'still the sum');

    -- ---- A restricted record stays closed for the desk; without the module there is nothing.
    PERFORM app.patient_restrict(p2, (app.patient_get(p2) ->> 'version')::int, true, '{}');
    PERFORM sys.t_as(a, desk);
    PERFORM sys.t_fails(format('SELECT app.invoice_get(%L)', inv), 'record_restricted');
    PERFORM sys.t_fails(format('SELECT app.patient_billing_get(%L)', p2), 'record_restricted');
    PERFORM sys.t_feature(a, false);
    PERFORM sys.t_fails(format('SELECT app.invoice_get(%L)', inv), 'feature_disabled');
    PERFORM sys.t_ok(app.patient_get(p1) -> 'balance' = 'null', 'no module, no balance');

    RAISE NOTICE 'ALL CHECKS PASSED';
END $$;
ROLLBACK;
