-- =============================================================================
-- Stock, purchasing and pharmacy: each function with another clinic's ids and with a forged
-- context (T-6), then the rules I-1 to I-10 and PH-1 to PH-10. Rolls back.
-- =============================================================================
BEGIN;
INSERT INTO core.platform_admins (id, email, full_name, role, status) VALUES ('00000000-0000-7000-8000-0000000000f9', 'root@t009.test', 'Root', 'super_admin', 'active');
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
CREATE FUNCTION sys.t_feature(p_tenant uuid, p_code text, p_on boolean) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
    INSERT INTO core.tenant_features (tenant_id, feature_code, enabled) VALUES (p_tenant, p_code, p_on) ON CONFLICT (tenant_id, feature_code) DO UPDATE SET enabled = p_on $$;
CREATE FUNCTION sys.t_direct(p_sql text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN EXECUTE p_sql; END $$;
CREATE FUNCTION sys.t_one(p_sql text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v text; BEGIN EXECUTE p_sql INTO v; RETURN v; END $$;
-- One delivery of one line.
CREATE FUNCTION sys.t_line(p_item uuid, p_quantity text, p_cost text, p_number text, p_expires date, p_more jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_build_object('itemId', p_item, 'quantity', p_quantity, 'cost', p_cost, 'number', p_number, 'expiresOn', p_expires, 'price', NULL, 'orderItemId', NULL) || p_more $$;

SET LOCAL ROLE rivecore_app;
DO $$
DECLARE
    base jsonb := '{"categories":["general_practice"],"planCode":"multi_branch","currency":"USD","theme":"teal","trialDays":14,"branchName":"Main","timezone":"UTC","ownerName":"Owner"}';
    prac jsonb := '{"title":"Dr","registrationNo":"R1","portalVisible":true,"active":true,"specialties":[],"services":null}';
    pat jsonb := '{"fullName":"Maria Lopez","sex":"female","birthDate":"1990-05-01","phone":"+1 555 010 2030","email":null}';
    amox jsonb := '{"kind":"medicine","name":"Amoxil","strength":"500 mg","form":"capsule","medicineCode":"amoxicillin-500-mg-capsule","genericName":"Amoxicillin","prescriptionOnly":true,"unit":"capsule","packSize":10,"price":"0.50","barcode":"111"}';
    a uuid; b uuid; ao uuid; bo uuid; ab uuid; ab2 uuid; bb uuid; doc uuid; desk uuid; phil uuid; ina uuid; acc uuid; r jsonb; x jsonb; s text; f text; v int; k uuid; n int; today date := (now() AT TIME ZONE 'UTC')::date;
    bp uuid; bl uuid; b_sup uuid; b_item uuid; b_order uuid; b_doc uuid; b_disp uuid; b_rx uuid; b_batch uuid;
    p1 uuid; loc uuid; shelf uuid; far uuid; sup uuid; i1 uuid; i2 uuid; i3 uuid; i4 uuid; ord uuid; oi uuid; d uuid; d2 uuid; d3 uuid; pay uuid; visit uuid; rx uuid; l1 uuid; l2 uuid; b1 uuid; b2 uuid; inv uuid; method uuid; tax uuid; tr uuid;
BEGIN
    PERFORM set_config('app.platform_admin_id', '00000000-0000-7000-8000-0000000000f9', true);
    a := plat.tenant_create(base || '{"name":"Alpha","slug":"t009-alpha","ownerEmail":"a@t009.test"}', sys.t_h('9a')) ->> 'id';
    b := plat.tenant_create(base || '{"name":"Beta","slug":"t009-beta","ownerEmail":"b@t009.test"}', sys.t_h('9b')) ->> 'id';
    ao := plat.tenant_get(a) -> 'owners' -> 0 ->> 'id'; bo := plat.tenant_get(b) -> 'owners' -> 0 ->> 'id';
    PERFORM sys.t_join(ao), sys.t_join(bo);
    PERFORM set_config('app.platform_admin_id', '', true);

    -- ---- Clinic B: the target, with one of everything. Its owner is doctor and pharmacist too.
    PERFORM sys.t_as(b, bo);
    bb := app.branch_list() -> 0 ->> 'id';
    doc := app.staff_save(NULL, NULL, jsonb_build_object('fullName', 'Bea', 'email', 'doc@b.t009.test', 'roles', '["doctor","pharmacist"]'::jsonb, 'branchIds', jsonb_build_array(bb)), sys.t_h('9bd')) ->> 'id';
    PERFORM sys.t_join(doc);
    PERFORM app.practitioner_save(doc, NULL, prac);
    bl := app.inventory_options_get() #>> '{locations,0,id}';
    b_sup := app.supplier_save(NULL, NULL, '{"name":"Beta Supply"}') ->> 'id';
    b_item := app.item_save(NULL, NULL, amox) ->> 'id';
    b_order := app.purchase_order_save(NULL, NULL, gen_random_uuid(), jsonb_build_object('branchId', bb, 'supplierId', b_sup, 'lines', jsonb_build_array(jsonb_build_object('itemId', b_item, 'quantity', '5', 'cost', '1')))) ->> 'id';
    b_doc := app.goods_receipt_post(gen_random_uuid(), jsonb_build_object('locationId', bl, 'lines', jsonb_build_array(sys.t_line(b_item, '100', '10', 'B1', today + 400))));
    bp := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', bb)) ->> 'id';
    b_batch := app.item_stock_get(b_item, bb, NULL) #>> '{batches,0,id}';
    PERFORM sys.t_as(b, doc);
    visit := app.encounter_start(jsonb_build_object('patientId', bp, 'branchId', bb));
    r := app.prescription_save(visit, NULL, jsonb_build_object('note', NULL, 'items', jsonb_build_array(jsonb_build_object('itemId', b_item, 'dose', '1', 'route', 'oral', 'frequency', 'once_daily', 'quantity', '10'))));
    b_rx := r ->> 'id'; PERFORM app.prescription_issue(b_rx, (r ->> 'version')::int);
    r := app.dispense_get(b_rx, bl);
    b_disp := app.prescription_dispense(b_rx, gen_random_uuid(), jsonb_build_object('locationId', bl, 'lines', jsonb_build_array(jsonb_build_object('prescriptionItemId', r #>> '{lines,0,id}', 'itemId', b_item, 'quantity', '5')))) ->> 'id';

    -- ---- Clinic A and its people.
    PERFORM sys.t_as(a, ao);
    ab := app.branch_list() -> 0 ->> 'id';
    ab2 := app.branch_save(NULL, NULL, '{"name":"Second","timezone":"UTC","phone":null,"email":null,"address":null}') ->> 'id';
    FOR s, f IN SELECT * FROM (VALUES ('doc', '["doctor"]'), ('desk', '["receptionist"]'), ('phil', '["pharmacist"]'), ('ina', '["inventory_manager"]'), ('acc', '["accountant"]')) t LOOP
        r := app.staff_save(NULL, NULL, jsonb_build_object('fullName', s, 'email', s || '@a.t009.test', 'roles', f::jsonb, 'branchIds', jsonb_build_array(ab)), sys.t_h('9a' || s));
        PERFORM sys.t_join((r ->> 'id')::uuid);
        CASE s WHEN 'doc' THEN doc := r ->> 'id'; WHEN 'desk' THEN desk := r ->> 'id'; WHEN 'phil' THEN phil := r ->> 'id'; WHEN 'ina' THEN ina := r ->> 'id'; ELSE acc := r ->> 'id'; END CASE;
    END LOOP;
    PERFORM app.practitioner_save(doc, NULL, prac);
    tax := app.tax_rate_save(NULL, NULL, '{"name":"VAT","rate":"10"}') ->> 'id';
    p1 := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', ab)) ->> 'id';
    method := app.billing_options_get() #>> '{methods,0,id}';

    -- ---- Places, suppliers, items (IN-1, IN-2).
    PERFORM sys.t_as(a, phil);
    r := app.inventory_options_get();
    PERFORM sys.t_ok(jsonb_array_length(r -> 'locations') = 2 AND r #>> '{locations,0,kind}' = 'pharmacy' AND r ->> 'expiryDays' = '90' AND (r #>> '{locations,1,mine}')::boolean = false, 'every branch starts with a pharmacy: ' || r::text);
    loc := r #>> '{locations,0,id}'; far := r #>> '{locations,1,id}';
    shelf := app.location_save(NULL, NULL, jsonb_build_object('branchId', ab, 'name', 'Store', 'kind', 'store')) ->> 'id';
    PERFORM sys.t_fails(format('SELECT app.location_save(NULL, NULL, %L)', jsonb_build_object('branchId', ab, 'name', 'store', 'kind', 'store')), 'duplicate');
    PERFORM sys.t_fails(format('SELECT app.location_save(NULL, NULL, %L)', jsonb_build_object('branchId', ab2, 'name', 'X', 'kind', 'store')), 'not_found');
    sup := app.supplier_save(NULL, NULL, '{"name":"Alpha Supply","phone":"1"}') ->> 'id';
    PERFORM sys.t_fails('SELECT app.supplier_save(NULL, NULL, ''{"name":"ALPHA supply"}'')', 'duplicate');
    i1 := app.item_save(NULL, NULL, amox || '{"reorderLevel":"20"}') ->> 'id';
    i2 := app.item_save(NULL, NULL, '{"kind":"medicine","name":"Paracetamol","strength":"500 mg","form":"tablet","medicineCode":"paracetamol-500-mg-tablet","prescriptionOnly":false,"unit":"tablet","packSize":20}' || jsonb_build_object('price', '0.10', 'taxRateId', tax)) ->> 'id';
    i3 := app.item_save(NULL, NULL, '{"kind":"medicine","name":"Morphine","strength":"10 mg","form":"tablet","prescriptionOnly":false,"controlled":true,"unit":"tablet","packSize":10,"price":"2"}') ->> 'id';
    i4 := app.item_save(NULL, NULL, '{"kind":"consumable","name":"Gloves","unit":"pair"}') ->> 'id';
    PERFORM sys.t_ok((SELECT e ->> 'prescriptionOnly' = 'true' AND e ->> 'controlled' = 'true' FROM jsonb_array_elements(app.item_list('', 0) -> 'rows') e WHERE e ->> 'id' = i3::text), 'controlled means prescription only');
    PERFORM sys.t_ok((SELECT array_agg(e ->> 'name') FROM jsonb_array_elements(app.item_list('', 1) -> 'rows') e) = (SELECT (array_agg(e ->> 'name'))[2:] FROM jsonb_array_elements(app.item_list('', 0) -> 'rows') e)
                     AND app.item_list('500 PARACET', 0) ->> 'total' = '1' AND app.item_list('nothing like it', 0) = '{"rows":[],"total":0}', 'items: pages and words');
    PERFORM sys.t_fails('SELECT app.item_save(NULL, NULL, ''{"kind":"retail","name":"Brush","barcode":"111"}'')', 'duplicate');
    PERFORM sys.t_fails(format('SELECT app.item_save(NULL, NULL, %L)', jsonb_build_object('kind', 'retail', 'name', 'Brush', 'taxRateId', gen_random_uuid())), 'invalid_input');

    -- ---- Ordering and receiving (IN-3 to IN-5).
    x := jsonb_build_object('branchId', ab, 'supplierId', sup, 'lines', jsonb_build_array(jsonb_build_object('itemId', i1, 'quantity', '30', 'cost', '6'), jsonb_build_object('itemId', i2, 'quantity', '100', 'cost', '3')));
    k := gen_random_uuid();
    ord := app.purchase_order_save(NULL, NULL, k, x) ->> 'id';
    PERFORM sys.t_ok(ord::text = app.purchase_order_save(NULL, NULL, k, x) ->> 'id', 'the same order again');
    PERFORM sys.t_fails(format('SELECT app.purchase_order_move(%L, 1, ''approve'')', ord), 'permission_denied'); -- the pharmacist writes, somebody else approves
    PERFORM sys.t_as(a, ina);
    PERFORM sys.t_fails(format('SELECT app.purchase_order_move(%L, 1, ''send'')', ord), 'status_changed');
    PERFORM app.purchase_order_move(ord, 1, 'approve');
    r := app.purchase_order_get(ord);
    PERFORM sys.t_ok(r ->> 'number' = 'PO-00001' AND r ->> 'status' = 'approved' AND r ->> 'approvedBy' = 'ina', 'approved: ' || r::text);
    PERFORM sys.t_fails(format('SELECT app.purchase_order_save(%L, 2, NULL, %L)', ord, x), 'order_locked');
    PERFORM app.purchase_order_move(ord, 2, 'send');
    PERFORM sys.t_as(a, phil);
    oi := r #>> '{lines,0,id}';
    x := jsonb_build_object('locationId', loc, 'orderId', ord, 'reference', 'S-1');
    PERFORM sys.t_fails(format('SELECT app.goods_receipt_post(gen_random_uuid(), %L)', x || jsonb_build_object('lines', jsonb_build_array(sys.t_line(i1, '30', '6', 'A1', today - 1)))), 'batch_expired');
    PERFORM sys.t_fails(format('SELECT app.goods_receipt_post(gen_random_uuid(), %L)', x || jsonb_build_object('lines', jsonb_build_array(sys.t_line(i1, '30', '6', NULL, today + 100)))), 'batch_missing');
    k := gen_random_uuid(); x := x || jsonb_build_object('lines', jsonb_build_array(sys.t_line(i1, '20', '4', 'LATE', today + 300, jsonb_build_object('orderItemId', oi)), sys.t_line(i1, '10', '3', 'SOON', today + 30, jsonb_build_object('orderItemId', oi, 'price', '0.60'))));
    d := app.goods_receipt_post(k, x);
    PERFORM sys.t_ok(d = app.goods_receipt_post(k, x), 'the same delivery again');
    PERFORM sys.t_ok(app.purchase_order_get(ord) ->> 'status' = 'partly_received' AND app.purchase_order_get(ord) #>> '{lines,0,received}' = '30', 'partly received');
    PERFORM sys.t_ok(app.purchase_order_list(ab, true, NULL) #>> '{rows,0,status}' = 'partly_received', 'in the open list');
    PERFORM app.goods_receipt_post(gen_random_uuid(), jsonb_build_object('locationId', loc, 'orderId', ord, 'lines', jsonb_build_array(sys.t_line(i2, '100', '3', 'P1', today + 500, jsonb_build_object('orderItemId', app.purchase_order_get(ord) #>> '{lines,1,id}')))));
    PERFORM sys.t_ok(app.purchase_order_get(ord) ->> 'status' = 'received' AND app.purchase_order_list(ab, true, NULL) -> 'rows' = '[]', 'all received');
    PERFORM sys.t_fails(format('SELECT app.goods_receipt_post(gen_random_uuid(), %L)', x), 'status_changed');
    PERFORM app.goods_receipt_post(gen_random_uuid(), jsonb_build_object('locationId', shelf, 'lines', jsonb_build_array(sys.t_line(i3, '20', '10', 'M1', today + 200), sys.t_line(i4, '50', '5', NULL, NULL)))); -- what was there already
    r := app.stock_document_get(d);
    PERFORM sys.t_ok(r ->> 'cost' = '7.00' AND r ->> 'supplier' = 'Alpha Supply' AND r ->> 'order' = 'PO-00001' AND jsonb_array_length(r -> 'lines') = 2, 'the delivery: ' || r::text);
    r := app.stock_get(ab, 'all', 'amox', 0);
    PERFORM sys.t_ok(r #>> '{rows,0,quantity}' = '30' AND r #>> '{rows,0,near}' = '10' AND r #>> '{rows,0,value}' = '7.00' AND r ->> 'value' = '25.00' AND r ->> 'low' = '0' AND r ->> 'expiring' = '1', 'on hand: ' || r::text);
    PERFORM sys.t_fails(format('SELECT app.item_save(%L, 2, %L)', i1, amox || '{"unit":"box"}'), 'item_unit_used');
    PERFORM sys.t_fails(format('SELECT app.item_save(%L, 2, %L)', i1, amox || '{"archived":true}'), 'item_in_stock');
    PERFORM sys.t_fails(format('SELECT app.location_save(%L, 1, ''{"name":"Store","kind":"store","archived":true}'')', shelf), 'location_in_use');
    r := app.item_search(loc, '111', p1);
    PERFORM sys.t_ok(jsonb_array_length(r) = 1 AND r #>> '{0,batches,0,number}' = 'SOON' AND r #>> '{0,batches,0,price}' = '0.60' AND r #>> '{0,batches,1,price}' = '0.50' AND r #>> '{0,batches,0,state}' = 'near' AND r #> '{0,allergies}' = '[]', 'scanned, first to expire first: ' || r::text);

    -- ---- Moving, using, counting (IN-6, IN-7, I-7).
    PERFORM app.transfer_send(gen_random_uuid(), jsonb_build_object('locationId', shelf, 'toLocationId', loc, 'lines', jsonb_build_array(jsonb_build_object('itemId', i3, 'quantity', '20'), jsonb_build_object('itemId', i4, 'quantity', '30'))));
    PERFORM sys.t_ok(app.item_stock_get(i3, ab, NULL) #>> '{batches,0,location}' = 'Pharmacy' AND app.item_stock_get(i3, ab, NULL) #>> '{rows,0,kind}' = 'transfer_in', 'within the branch it arrives at once');
    PERFORM sys.t_fails(format('SELECT app.transfer_send(gen_random_uuid(), %L)', jsonb_build_object('locationId', loc, 'toLocationId', shelf, 'lines', jsonb_build_array(jsonb_build_object('itemId', i4, 'quantity', '30.01')))), 'insufficient_stock');
    tr := app.transfer_send(gen_random_uuid(), jsonb_build_object('locationId', loc, 'toLocationId', far, 'lines', jsonb_build_array(jsonb_build_object('itemId', i2, 'quantity', '40'))));
    PERFORM sys.t_ok(app.stock_get(ab, 'all', 'paracet', 0) #>> '{rows,0,quantity}' = '60' AND app.report_stock(ab) ->> 'onTheWay' = '1.20', 'on its way: ' || app.report_stock(ab)::text);
    PERFORM sys.t_fails(format('SELECT app.transfer_receive(%L)', tr), 'not_found'); -- somebody of the other branch does
    PERFORM sys.t_as(a, ao);
    PERFORM sys.t_ok(app.stock_alerts_get(ab2) ->> 'incoming' = '1' AND app.stock_document_list(ab2, 'transfer', NULL) #>> '{rows,0,canReceive}' = 'true', 'announced there');
    PERFORM app.transfer_receive(tr);
    PERFORM sys.t_fails(format('SELECT app.transfer_receive(%L)', tr), 'status_changed');
    PERFORM sys.t_ok(app.stock_get(ab2, 'all', 'paracet', 0) #>> '{rows,0,quantity}' = '40' AND app.stock_document_get(tr) ->> 'receivedBy' = 'Owner', 'received');
    PERFORM sys.t_as(a, phil);
    r := app.item_stock_get(i4, ab, NULL);
    b1 := (SELECT e ->> 'id' FROM jsonb_array_elements(r -> 'batches') e WHERE e ->> 'location' = 'Pharmacy');
    PERFORM app.adjustment_post(gen_random_uuid(), jsonb_build_object('locationId', loc, 'reason', 'used', 'lines', jsonb_build_array(jsonb_build_object('batchId', b1, 'quantity', '4'))));
    x := jsonb_build_object('locationId', loc, 'reason', 'count', 'lines', jsonb_build_array(jsonb_build_object('batchId', b1, 'quantity', '27')));
    PERFORM sys.t_fails(format('SELECT app.adjustment_post(gen_random_uuid(), %L)', x), 'permission_denied'); -- a pharmacist cannot make stock fit
    PERFORM sys.t_as(a, ina);
    PERFORM app.adjustment_post(gen_random_uuid(), x);
    PERFORM sys.t_fails(format('SELECT app.adjustment_post(gen_random_uuid(), %L)', x), 'nothing_changed');
    PERFORM sys.t_ok(app.item_stock_get(i4, ab, NULL) #>> '{rows,0,quantity}' = '1' AND app.item_stock_get(i4, ab, NULL) #>> '{rows,1,quantity}' = '-4', 'counted: one more');
    PERFORM sys.t_fails(format('SELECT app.adjustment_post(gen_random_uuid(), %L)', x || jsonb_build_object('reason', 'damaged', 'lines', jsonb_build_array(jsonb_build_object('batchId', b1, 'quantity', '28')))), 'insufficient_stock');
    PERFORM sys.t_fails(format('SELECT app.supplier_return_post(gen_random_uuid(), %L)', jsonb_build_object('locationId', loc, 'supplierId', sup, 'note', ' ', 'lines', jsonb_build_array(jsonb_build_object('batchId', b1, 'quantity', '1')))), 'invalid_input');
    PERFORM app.supplier_return_post(gen_random_uuid(), jsonb_build_object('locationId', loc, 'supplierId', sup, 'note', 'Torn', 'lines', jsonb_build_array(jsonb_build_object('batchId', b1, 'quantity', '7'))));

    -- ---- A prescription: part, substitution, allergy, the rest (PH-1 to PH-4, PH-7).
    PERFORM sys.t_as(a, doc);
    visit := app.encounter_start(jsonb_build_object('patientId', p1, 'branchId', ab));
    r := app.prescription_save(visit, NULL, jsonb_build_object('note', NULL, 'items', jsonb_build_array(
        jsonb_build_object('itemId', i1, 'dose', '1 capsule', 'route', 'oral', 'frequency', 'three_daily', 'durationDays', 7, 'quantity', '21'),
        jsonb_build_object('itemId', i3, 'dose', '1 tablet', 'route', 'oral', 'frequency', 'at_night', 'durationDays', 5, 'quantity', '5'))));
    rx := r ->> 'id'; PERFORM app.prescription_issue(rx, (r ->> 'version')::int);
    PERFORM sys.t_fails(format('SELECT app.dispense_queue_get(%L)', ab), 'permission_denied');
    PERFORM sys.t_as(a, phil);
    PERFORM sys.t_ok(app.dispense_queue_get(ab) #>> '{0,medicines}' = '2' AND app.stock_alerts_get(ab) ->> 'toDispense' = '1', 'in the queue');
    r := app.dispense_get(rx, loc);
    l1 := r #>> '{lines,0,id}'; l2 := r #>> '{lines,1,id}';
    PERFORM sys.t_ok(r #>> '{lines,0,left}' = '21' AND r #>> '{lines,0,options,0,prescribed}' = 'true' AND r #>> '{lines,0,options,0,quantity}' = '30' AND r #>> '{patient,fullName}' = 'Maria Lopez', 'to dispense: ' || r::text);
    x := jsonb_build_object('locationId', loc, 'lines', jsonb_build_array(jsonb_build_object('prescriptionItemId', l1, 'itemId', i1, 'quantity', '15')));
    k := gen_random_uuid();
    r := app.prescription_dispense(rx, k, x);
    PERFORM sys.t_ok(r = app.prescription_dispense(rx, k, x), 'the same click again');
    d := r ->> 'id'; inv := r ->> 'invoiceId';
    r := app.dispensation_get(d);
    PERFORM sys.t_ok(jsonb_array_length(r -> 'items') = 2 AND r #>> '{items,0,batch}' = 'SOON' AND r #>> '{items,0,quantity}' = '10' AND r #>> '{items,1,quantity}' = '5' AND r #>> '{items,0,dose}' = '1 capsule' AND r ->> 'invoice' = 'INV-00001', 'earliest expiry first: ' || r::text);
    r := app.invoice_get(inv);
    PERFORM sys.t_ok(r ->> 'kind' = 'pharmacy' AND r ->> 'status' = 'issued' AND r ->> 'total' = '8.50' AND r #>> '{items,0,unitPrice}' = '0.60', 'each batch with its price: ' || r::text);
    PERFORM sys.t_ok(app.stock_get(ab, 'low', '', 0) #>> '{rows,0,quantity}' = '15', 'now low');
    PERFORM sys.t_ok(app.dispense_queue_get(ab) #>> '{0,partly}' = 'true' AND app.dispense_get(rx, loc) #>> '{lines,0,left}' = '6', 'partly');
    -- A pack may be more than was prescribed; a controlled medicine never.
    PERFORM sys.t_fails(format('SELECT app.prescription_dispense(%L, gen_random_uuid(), %L)', rx, jsonb_set(x, '{lines,0,quantity}', '"11"')), 'dispense_too_much');
    PERFORM sys.t_fails(format('SELECT app.prescription_dispense(%L, gen_random_uuid(), %L)', rx, jsonb_build_object('locationId', loc, 'lines', jsonb_build_array(jsonb_build_object('prescriptionItemId', l2, 'itemId', i3, 'quantity', '6')))), 'dispense_too_much');
    PERFORM sys.t_fails(format('SELECT app.prescription_dispense(%L, gen_random_uuid(), %L)', rx, jsonb_build_object('locationId', loc, 'lines', jsonb_build_array(jsonb_build_object('prescriptionItemId', l1, 'itemId', i2, 'quantity', '6')))), 'substitution_reason');
    PERFORM sys.t_as(a, doc);
    PERFORM app.health_item_save(p1, NULL, NULL, '{"kind":"allergy","name":"Paracetamol","detail":null,"severity":null}');
    PERFORM sys.t_as(a, phil);
    x := jsonb_build_object('locationId', loc, 'lines', jsonb_build_array(jsonb_build_object('prescriptionItemId', l1, 'itemId', i2, 'quantity', '2', 'complete', true, 'substitutionReason', 'Out of stock, agreed with the doctor'),
                                                                         jsonb_build_object('prescriptionItemId', l2, 'itemId', i3, 'quantity', '5')));
    PERFORM sys.t_fails(format('SELECT app.prescription_dispense(%L, gen_random_uuid(), %L)', rx, x), 'allergy_unacknowledged');
    d2 := app.prescription_dispense(rx, gen_random_uuid(), jsonb_set(x, '{lines,0,overrideReason}', '"Tolerated"')) ->> 'id';
    PERFORM sys.t_ok(app.prescription_get(rx) ->> 'status' = 'dispensed' AND app.dispense_queue_get(ab) = '[]', 'a closed line and a complete one');
    PERFORM sys.t_fails(format('SELECT app.prescription_dispense(%L, gen_random_uuid(), %L)', rx, x), 'status_changed');
    PERFORM sys.t_ok(app.invoice_get((app.dispensation_get(d2) ->> 'invoiceId')::uuid) ->> 'tax' = '0.02', 'the tax of the item');

    -- ---- At the counter (PH-5, PH-6).
    x := jsonb_build_object('locationId', loc, 'patientId', NULL, 'lines', jsonb_build_array(jsonb_build_object('itemId', i2, 'quantity', '20')));
    PERFORM sys.t_fails(format('SELECT app.counter_sale_create(gen_random_uuid(), %L)', x), 'payment_required');
    PERFORM sys.t_fails(format('SELECT app.counter_sale_create(gen_random_uuid(), %L)', jsonb_set(x, '{lines,0,itemId}', to_jsonb(i1))), 'rx_required');
    PERFORM sys.t_fails(format('SELECT app.counter_sale_create(gen_random_uuid(), %L)', jsonb_set(x, '{lines,0,itemId}', to_jsonb(i4))), 'price_missing');
    PERFORM sys.t_fails(format('SELECT app.counter_sale_create(gen_random_uuid(), %L)', x || jsonb_build_object('patientId', p1)), 'allergy_unacknowledged');
    x := x || jsonb_build_object('payment', jsonb_build_object('methodId', method)); k := gen_random_uuid();
    r := app.counter_sale_create(k, x);
    PERFORM sys.t_ok(r = app.counter_sale_create(k, x) AND r ->> 'paymentId' IS NOT NULL, 'the same sale again');
    PERFORM sys.t_ok(app.invoice_get((r ->> 'invoiceId')::uuid) ->> 'status' = 'paid' AND app.invoice_get((r ->> 'invoiceId')::uuid) -> 'patient' = 'null' AND app.invoice_get((r ->> 'invoiceId')::uuid) ->> 'total' = '2.20', 'paid at once');
    PERFORM sys.t_ok(app.payment_get((r ->> 'paymentId')::uuid) ->> 'amount' = '2.20', 'with a receipt');
    PERFORM sys.t_ok(app.dispensation_list(ab, '', NULL) #> '{rows,0,patient}' = 'null' AND jsonb_array_length(app.dispensation_list(ab, 'maria', NULL) -> 'rows') = 2, 'in the lists');
    inv := r ->> 'invoiceId';

    -- ---- Coming back (PH-8): stock and credit note, not more than was handed out.
    l1 := app.dispensation_get((r ->> 'id')::uuid) #>> '{items,0,id}'; d2 := r ->> 'id';
    x := jsonb_build_object('reason', 'Not opened', 'lines', jsonb_build_array(jsonb_build_object('id', l1, 'quantity', '7')));
    PERFORM sys.t_fails(format('SELECT app.patient_return_post(%L, gen_random_uuid(), %L)', d2, x || '{"reason":""}'), 'invalid_input');
    PERFORM sys.t_fails(format('SELECT app.patient_return_post(%L, gen_random_uuid(), %L)', d2, jsonb_set(x, '{lines,0,quantity}', '"21"')), 'return_too_much');
    k := gen_random_uuid(); PERFORM app.patient_return_post(d2, k, x);
    PERFORM app.patient_return_post(d2, k, x);
    r := app.invoice_get(inv);
    PERFORM sys.t_ok(r ->> 'credited' = '0.77' AND r ->> 'due' = '-0.77' AND app.dispensation_get(d2) #>> '{items,0,returned}' = '7', 'a share of the line: ' || r::text);
    PERFORM app.patient_return_post(d2, gen_random_uuid(), jsonb_set(x, '{lines,0,quantity}', '"13"'));
    PERFORM sys.t_ok(app.invoice_get(inv) ->> 'status' = 'credited', 'the last piece takes the rest');
    PERFORM sys.t_fails(format('SELECT app.patient_return_post(%L, gen_random_uuid(), %L)', d2, jsonb_set(x, '{lines,0,quantity}', '"1"')), 'return_too_much');
    PERFORM sys.t_fails(format('SELECT app.refund_record(%L, gen_random_uuid(), %L)', r #>> '{payments,0,id}', jsonb_build_object('invoiceId', inv, 'kind', 'refund', 'amount', '1', 'methodId', method, 'branchId', ab, 'reason', 'x')), 'permission_denied');

    -- ---- Expired: neither handed out nor put back, but written off (I-4).
    PERFORM app.goods_receipt_post(gen_random_uuid(), jsonb_build_object('locationId', loc, 'lines', jsonb_build_array(sys.t_line(i4, '3', '3', 'OLD', today, '{"price":"1"}'))));
    PERFORM sys.t_direct(format('ALTER TABLE inv.batches DISABLE TRIGGER batches_append_only; UPDATE inv.batches SET expires_on = %L WHERE number = ''OLD''; ALTER TABLE inv.batches ENABLE TRIGGER batches_append_only', today - 1));
    b2 := (SELECT e ->> 'id' FROM jsonb_array_elements(app.item_stock_get(i4, ab, NULL) -> 'batches') e WHERE e ->> 'state' = 'expired');
    PERFORM sys.t_fails(format('SELECT app.counter_sale_create(gen_random_uuid(), %L)', jsonb_build_object('locationId', loc, 'lines', jsonb_build_array(jsonb_build_object('itemId', i4, 'batchId', b2, 'quantity', '1')), 'payment', jsonb_build_object('methodId', method))), 'batch_expired');
    PERFORM sys.t_ok(app.stock_get(ab, 'expired', '', 0) #>> '{rows,0,expired}' = '3' AND app.report_expiry(ab) ->> 'expired' = '3.00', 'expired');
    PERFORM sys.t_as(a, ina);
    PERFORM app.adjustment_post(gen_random_uuid(), jsonb_build_object('locationId', loc, 'reason', 'expired', 'lines', jsonb_build_array(jsonb_build_object('batchId', b2, 'quantity', '3'))));
    PERFORM sys.t_ok(app.stock_get(ab, 'expired', '', 0) -> 'rows' = '[]', 'written off');
    PERFORM sys.t_fails(format('SELECT app.report_controlled(%L, %L, %L)', ab, today, today), 'permission_denied'); -- names of patients

    -- ---- Reports (IN-11, PH-10, RP-4, RP-7, RP-8).
    PERFORM sys.t_as(a, ao);
    r := app.report_controlled(ab, today, today);
    PERFORM sys.t_ok(jsonb_array_length(r -> 'rows') = 4 AND r #>> '{rows,3,balance}' = '15' AND r #>> '{rows,3,patient}' LIKE 'Maria Lopez (%' AND r #>> '{rows,3,prescriber}' IS NOT NULL AND r #>> '{rows,3,by}' = 'phil', 'the register: ' || r::text);
    r := app.report_movement(ab, today, today);
    PERFORM sys.t_ok((SELECT e ->> 'received' = '30' AND e ->> 'sold' = '15' AND e ->> 'closing' = '15' AND e ->> 'opening' = '0' FROM jsonb_array_elements(r -> 'rows') e WHERE e ->> 'name' LIKE 'Amoxil%'), 'movement: ' || r::text);
    r := app.report_pharmacy(ab, today, today);
    -- 8.50 + 0.20 + 10.00; capsules 3.00 + 1.00, tablets 0.06, morphine 2.50
    PERFORM sys.t_ok(r ->> 'revenue' = '18.70' AND r ->> 'cost' = '6.56' AND r ->> 'margin' = '12.14' AND r ->> 'sales' = '1' AND r ->> 'prescriptions' = '2', 'the pharmacy: ' || r::text);
    r := app.report_purchases(ab, today, today);
    PERFORM sys.t_ok(r #>> '{bySupplier,0,cost}' IS NOT NULL AND r ->> 'cost' = '27.30', 'bought: ' || r::text);
    r := app.report_profit(ab, today, today);
    PERFORM sys.t_ok(r ->> 'costOfGoods' = '9.86' AND r ->> 'revenue' = '18.70', 'what was used and written off costs too: ' || r::text);
    r := app.prescription_report_get(today, today, ab, NULL);
    PERFORM sys.t_ok(r ->> 'notCollected' = '0' AND r ->> 'substitutions' = '1', 'prescriptions: ' || r::text);
    FOREACH s IN ARRAY ARRAY['stock', 'expiry', 'movement', 'purchases', 'pharmacy', 'controlled'] LOOP PERFORM app.report_export(s, ab, today, today); END LOOP;

    -- ---- The ledger is the truth (I-1, I-9, I-10).
    PERFORM sys.t_ok(sys.stock_check() = 0, 'balances agree with the ledger');
    PERFORM sys.t_fails('SELECT sys.t_direct(''UPDATE inv.stock_ledger SET quantity = 1'')', 'append_only');
    PERFORM sys.t_fails('SELECT sys.t_direct(''DELETE FROM inv.batches'')', 'append_only');
    PERFORM sys.t_fails('SELECT sys.t_direct(''UPDATE inv.dispensations SET day = day - 1'')', 'dispensation_locked');
    PERFORM sys.t_fails(format('SELECT sys.t_direct(%L)', 'UPDATE inv.stock_documents SET note = ''x'''), 'stock_locked');

    -- ---- The morning email.
    PERFORM app.settings_update((app.settings_get() ->> 'version')::int, 'inventory', '{"expiryDays":90,"digest":true}');
    PERFORM sys.t_direct(format('UPDATE core.branches SET timezone = (SELECT name FROM pg_timezone_names WHERE (now() AT TIME ZONE name)::time BETWEEN ''07:00'' AND ''11:00'' AND name LIKE ''Etc/%%'' LIMIT 1) WHERE id = %L', ab));
    PERFORM sys.notifications_plan();
    PERFORM sys.t_ok(sys.t_one(format('SELECT count(*) FROM core.notifications WHERE tenant_id = %L AND kind = ''stock''', a)) = '2', 'the pharmacist and the inventory manager');
    PERFORM sys.notifications_plan();
    PERFORM sys.t_ok(sys.t_one(format('SELECT count(*) FROM core.notifications WHERE tenant_id = %L AND kind = ''stock''', a)) = '2', 'once a day');
    PERFORM sys.t_direct(format('UPDATE core.branches SET timezone = ''UTC'' WHERE id = %L', ab));

    -- ---- A merge takes what was handed out along, and back.
    x := pat || jsonb_build_object('branchId', ab, 'fullName', 'Maria L.', 'phone', '7777777');
    bo := app.patient_save(NULL, NULL, x) ->> 'id';
    PERFORM app.patient_merge(p1, bo);
    PERFORM sys.t_ok(sys.t_one(format('SELECT count(*) FROM inv.dispensations WHERE patient_id = %L', bo)) = '2', 'merged');
    PERFORM app.patient_unmerge(p1);
    PERFORM sys.t_ok(sys.t_one(format('SELECT count(*) FROM inv.dispensations WHERE patient_id = %L', p1)) = '2', 'and back');

    -- ---- Nobody else.
    PERFORM sys.t_as(a, desk);
    PERFORM sys.t_fails(format('SELECT app.stock_get(%L, ''all'', '''', 0)', ab), 'permission_denied');
    PERFORM sys.t_fails('SELECT app.inventory_options_get()', 'permission_denied');
    PERFORM sys.t_as(a, acc);
    PERFORM app.stock_get(ab, 'all', '', 0);
    PERFORM sys.t_fails(format('SELECT app.adjustment_post(gen_random_uuid(), %L)', x), 'permission_denied');

    -- ---- A pharmacist: customers by name, the pharmacy's own invoices, their own takings. Nothing of the desk.
    PERFORM sys.t_as(a, phil);
    PERFORM sys.t_ok(NOT (app.tenant_get() #> '{user,permissions}') ?| ARRAY['patient.view', 'billing.view', 'billing.create', 'billing.collect', 'appointment.manage', 'emr.view', 'emr.vitals'], 'no other module');
    PERFORM sys.t_ok(app.patient_search('', 0) -> 'rows' = '[]' AND app.patient_search(left(pat ->> 'fullName', 2), 0) -> 'rows' = '[]' AND app.patient_search(pat ->> 'fullName', 0) #>> '{rows,0,id}' = p1::text, 'found by name, not leafed through');
    PERFORM sys.t_fails(format('SELECT app.patient_get(%L)', p1), 'permission_denied');
    PERFORM sys.t_fails(format('SELECT app.invoice_list(%L, ''all'', NULL, NULL)', ab), 'permission_denied');
    PERFORM sys.t_fails(format('SELECT app.patient_billing_get(%L)', p1), 'permission_denied');
    PERFORM sys.t_ok((app.report_collections(ab, today, today) ->> 'onlyMine')::boolean AND app.report_collections(ab, today, today) ->> 'taken' = '2.20', 'what they took');
    PERFORM sys.t_as(a, ao);
    d3 := app.invoice_save(NULL, NULL, gen_random_uuid(), jsonb_build_object('branchId', ab, 'patientId', p1, 'items', jsonb_build_array(jsonb_build_object('name', 'Consultation', 'quantity', 1, 'unitPrice', '40', 'discount', '0')))) ->> 'id';
    PERFORM app.invoice_issue(d3, (app.invoice_get(d3) ->> 'version')::int);
    pay := app.payment_record(gen_random_uuid(), jsonb_build_object('branchId', ab, 'patientId', p1, 'methodId', method, 'amount', '1', 'allocations', jsonb_build_array(jsonb_build_object('invoiceId', d3, 'amount', '1'))));
    PERFORM sys.t_as(a, phil);
    PERFORM sys.t_fails(format('SELECT app.invoice_get(%L)', d3), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.payment_get(%L)', pay), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.payment_record(gen_random_uuid(), %L)', jsonb_build_object('branchId', ab, 'patientId', p1, 'methodId', method, 'amount', '1', 'allocations', jsonb_build_array(jsonb_build_object('invoiceId', d3, 'amount', '1')))), 'not_found');
    -- What was handed out on a prescription is paid at the pharmacy.
    PERFORM sys.t_ok(app.payment_record(gen_random_uuid(), jsonb_build_object('branchId', ab, 'patientId', p1, 'methodId', method, 'amount', '1', 'allocations', jsonb_build_array(jsonb_build_object('invoiceId', app.dispensation_get(d) ->> 'invoiceId', 'amount', '1')))) IS NOT NULL, 'their own invoice');

    -- ---- Another clinic's ids, one by one (T-6).
    PERFORM sys.t_as(a, ao);
    PERFORM app.staff_save(phil, (SELECT (e ->> 'version')::int FROM jsonb_array_elements(app.staff_list()) e WHERE e ->> 'id' = phil::text), jsonb_build_object('fullName', 'phil', 'email', 'phil@a.t009.test', 'roles', '["pharmacist","inventory_manager"]'::jsonb, 'branchIds', jsonb_build_array(ab)), sys.t_h('9zz'));
    PERFORM sys.t_as(a, phil);
    FOREACH s IN ARRAY ARRAY[
        format('app.location_save(%L, 1, ''{"name":"x","kind":"store"}'')', bl), format('app.location_save(NULL, NULL, %L)', jsonb_build_object('branchId', bb, 'name', 'x', 'kind', 'store')),
        format('app.supplier_save(%L, 1, ''{"name":"x"}'')', b_sup), format('app.item_save(%L, 1, %L)', b_item, amox), format('app.item_search(%L, ''amox'', NULL)', bl), format('app.item_search(%L, ''amox'', %L)', loc, bp),
        format('app.stock_get(%L, ''all'', '''', 0)', bb), format('app.stock_alerts_get(%L)', bb), format('app.item_stock_get(%L, %L, NULL)', b_item, ab), format('app.item_stock_get(%L, %L, NULL)', i1, bb),
        format('app.purchase_order_save(%L, 1, NULL, %L)', b_order, jsonb_build_object('supplierId', sup, 'lines', '[]'::jsonb)), format('app.purchase_order_save(NULL, NULL, gen_random_uuid(), %L)', jsonb_build_object('branchId', ab, 'supplierId', b_sup, 'lines', '[]'::jsonb)),
        format('app.purchase_order_save(NULL, NULL, gen_random_uuid(), %L)', jsonb_build_object('branchId', ab, 'supplierId', sup, 'lines', jsonb_build_array(jsonb_build_object('itemId', b_item, 'quantity', '1')))),
        format('app.purchase_order_move(%L, 1, ''approve'')', b_order), format('app.purchase_order_get(%L)', b_order), format('app.purchase_order_list(%L, true, NULL)', bb),
        format('app.goods_receipt_post(gen_random_uuid(), %L)', jsonb_build_object('locationId', bl, 'lines', '[]'::jsonb)), format('app.goods_receipt_post(gen_random_uuid(), %L)', jsonb_build_object('locationId', loc, 'orderId', b_order, 'lines', '[]'::jsonb)),
        format('app.goods_receipt_post(gen_random_uuid(), %L)', jsonb_build_object('locationId', loc, 'supplierId', b_sup, 'lines', '[]'::jsonb)), format('app.goods_receipt_post(gen_random_uuid(), %L)', jsonb_build_object('locationId', loc, 'lines', jsonb_build_array(sys.t_line(b_item, '1', '1', 'x', today)))),
        format('app.transfer_send(gen_random_uuid(), %L)', jsonb_build_object('locationId', loc, 'toLocationId', bl, 'lines', '[]'::jsonb)), format('app.transfer_send(gen_random_uuid(), %L)', jsonb_build_object('locationId', loc, 'toLocationId', shelf, 'lines', jsonb_build_array(jsonb_build_object('itemId', b_item, 'quantity', '1')))),
        format('app.transfer_receive(%L)', b_doc), format('app.adjustment_post(gen_random_uuid(), %L)', jsonb_build_object('locationId', loc, 'reason', 'used', 'lines', jsonb_build_array(jsonb_build_object('batchId', b_batch, 'quantity', '1')))),
        format('app.supplier_return_post(gen_random_uuid(), %L)', jsonb_build_object('locationId', loc, 'supplierId', b_sup, 'note', 'x', 'lines', '[]'::jsonb)), format('app.stock_document_get(%L)', b_doc), format('app.stock_document_list(%L, NULL, NULL)', bb),
        format('app.dispense_queue_get(%L)', bb), format('app.dispense_get(%L, %L)', b_rx, loc), format('app.dispense_get(%L, %L)', rx, bl), format('app.prescription_dispense(%L, gen_random_uuid(), %L)', b_rx, jsonb_build_object('locationId', loc, 'lines', '[]'::jsonb)),
        format('app.counter_sale_create(gen_random_uuid(), %L)', jsonb_build_object('locationId', loc, 'patientId', bp, 'lines', '[]'::jsonb)), format('app.counter_sale_create(gen_random_uuid(), %L)', jsonb_build_object('locationId', loc, 'lines', jsonb_build_array(jsonb_build_object('itemId', b_item, 'quantity', '1')))),
        format('app.patient_return_post(%L, gen_random_uuid(), ''{"reason":"x","lines":[]}'')', b_disp), format('app.dispensation_get(%L)', b_disp), format('app.dispensation_list(%L, '''', NULL)', bb),
        format('app.report_stock(%L)', bb), format('app.report_expiry(%L)', bb), format('app.report_movement(%L, %L, %L)', bb, today, today), format('app.report_purchases(%L, %L, %L)', bb, today, today), format('app.report_pharmacy(%L, %L, %L)', bb, today, today), format('app.report_controlled(%L, %L, %L)', bb, today, today)
    ] LOOP PERFORM sys.t_fails('SELECT ' || s, 'not_found'); END LOOP;
    PERFORM sys.t_ok(app.item_list('', 0)::text NOT LIKE '%' || b_item || '%' AND app.inventory_options_get()::text NOT LIKE '%Beta%', 'no other clinic in the lists');

    -- ---- The module, and a forged context.
    PERFORM sys.t_feature(a, 'pharmacy', false);
    PERFORM sys.t_fails(format('SELECT app.dispense_queue_get(%L)', ab), 'feature_disabled');
    PERFORM sys.t_feature(a, 'inventory', false);
    PERFORM sys.t_fails(format('SELECT app.stock_get(%L, ''all'', '''', 0)', ab), 'feature_disabled');
    PERFORM sys.t_as(b, phil);
    FOREACH s IN ARRAY ARRAY['app.inventory_options_get()', 'app.item_list('''', 0)', format('app.stock_get(%L, ''all'', '''', 0)', bb), format('app.dispense_queue_get(%L)', bb), format('app.report_stock(%L)', bb)] LOOP PERFORM sys.t_fails('SELECT ' || s, 'permission_denied'); END LOOP;
    RAISE NOTICE 'ALL CHECKS PASSED';
END $$;
ROLLBACK;
