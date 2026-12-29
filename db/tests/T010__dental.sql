-- =============================================================================
-- Tooth chart and treatment plans: each function with another clinic's ids and with a forged
-- context (T-6), then C-7 and DN-1 to DN-7. Rolls back.
-- =============================================================================
BEGIN;
INSERT INTO core.platform_admins (id, email, full_name, role, status) VALUES ('00000000-0000-7000-8000-0000000000fa', 'root@t010.test', 'Root', 'super_admin', 'active');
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
CREATE FUNCTION sys.t_file(p_tenant uuid, p_user uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid := gen_random_uuid(); BEGIN PERFORM sys.t_as(p_tenant, p_user); PERFORM app.media_register(v, 'image/png', 1000, sha256('x')); RETURN v; END $$;

SET LOCAL ROLE rivecore_app;
DO $$
DECLARE
    base jsonb := '{"categories":["dental"],"planCode":"multi_branch","currency":"USD","theme":"teal","trialDays":14,"branchName":"Main","timezone":"UTC","ownerName":"Owner"}';
    prac jsonb := '{"title":"Dr","registrationNo":"R1","portalVisible":true,"active":true,"specialties":[],"services":null}';
    pat jsonb := '{"fullName":"Maria Lopez","sex":"female","birthDate":"1990-05-01","phone":"+1 555 010 2030","email":null}';
    a uuid; b uuid; ao uuid; bo uuid; ab uuid; bb uuid; doc uuid; desk uuid; bdoc uuid; r jsonb; x jsonb; s text; f text; v int; k uuid; today date := (now() AT TIME ZONE 'UTC')::date;
    bp uuid; b_visit uuid; b_rec uuid; b_plan uuid; b_item uuid; b_fill uuid;
    p1 uuid; p2 uuid; fill uuid; crown uuid; clean uuid; pull uuid; visit uuid; visit2 uuid; plan uuid; plan2 uuid; it1 uuid; it2 uuid; rec uuid; inv uuid; file uuid; docu uuid;
BEGIN
    PERFORM set_config('app.platform_admin_id', '00000000-0000-7000-8000-0000000000fa', true);
    a := plat.tenant_create(base || '{"name":"Alpha","slug":"t010-alpha","ownerEmail":"a@t010.test"}', sys.t_h('10a')) ->> 'id';
    b := plat.tenant_create(base || '{"name":"Beta","slug":"t010-beta","ownerEmail":"b@t010.test"}', sys.t_h('10b')) ->> 'id';
    ao := plat.tenant_get(a) -> 'owners' -> 0 ->> 'id'; bo := plat.tenant_get(b) -> 'owners' -> 0 ->> 'id';
    PERFORM sys.t_join(ao), sys.t_join(bo);
    PERFORM set_config('app.platform_admin_id', '', true);

    -- ---- Clinic B: the target.
    PERFORM sys.t_as(b, bo);
    bb := app.branch_list() -> 0 ->> 'id';
    bdoc := app.staff_save(NULL, NULL, jsonb_build_object('fullName', 'Bea', 'email', 'doc@b.t010.test', 'roles', '["doctor"]'::jsonb, 'branchIds', jsonb_build_array(bb)), sys.t_h('10bd')) ->> 'id';
    PERFORM sys.t_join(bdoc); PERFORM app.practitioner_save(bdoc, NULL, prac);
    bp := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', bb)) ->> 'id';
    b_fill := (SELECT e ->> 'id' FROM jsonb_array_elements(app.service_list()) e WHERE e ->> 'name' = 'Filling');
    PERFORM sys.t_as(b, bdoc);
    b_visit := app.encounter_start(jsonb_build_object('patientId', bp, 'branchId', bb));
    PERFORM app.dental_chart_record(bp, jsonb_build_object('branchId', bb, 'teeth', '[16]'::jsonb, 'surfaces', '["O"]'::jsonb, 'code', 'caries'));
    b_rec := app.dental_chart_get(bp) #>> '{records,0,id}';
    b_plan := app.treatment_plan_save(NULL, NULL, gen_random_uuid(), jsonb_build_object('patientId', bp, 'branchId', bb, 'name', 'P', 'items', jsonb_build_array(jsonb_build_object('phase', 1, 'serviceId', b_fill, 'tooth', 16, 'surfaces', '["O"]'::jsonb, 'price', '10')))) ->> 'id';
    b_item := app.treatment_plan_get(b_plan) #>> '{items,0,id}';

    -- ---- Clinic A.
    PERFORM sys.t_as(a, ao);
    ab := app.branch_list() -> 0 ->> 'id';
    FOR s, f IN SELECT * FROM (VALUES ('doc', '["doctor"]'), ('desk', '["receptionist"]')) t LOOP
        r := app.staff_save(NULL, NULL, jsonb_build_object('fullName', s, 'email', s || '@a.t010.test', 'roles', f::jsonb, 'branchIds', jsonb_build_array(ab)), sys.t_h('10a' || s));
        PERFORM sys.t_join((r ->> 'id')::uuid);
        IF s = 'doc' THEN doc := r ->> 'id'; ELSE desk := r ->> 'id'; END IF;
    END LOOP;
    PERFORM app.practitioner_save(doc, NULL, prac);
    p1 := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', ab)) ->> 'id';
    p2 := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', ab, 'fullName', 'Maria L', 'phone', '+1 555 010 7777', 'birthDate', '1991-01-01')) ->> 'id';
    -- The pack says what a treatment leaves on the chart; prices are the clinic's.
    FOR r IN SELECT e FROM jsonb_array_elements(app.service_list()) e WHERE e ->> 'name' IN ('Filling', 'Crown', 'Extraction', 'Scaling and polishing') LOOP
        CASE r ->> 'name' WHEN 'Filling' THEN fill := r ->> 'id'; PERFORM sys.t_ok(r ->> 'chartCode' = 'filling', 'a filling shows on the chart');
                          WHEN 'Crown' THEN crown := r ->> 'id'; WHEN 'Extraction' THEN pull := r ->> 'id'; ELSE clean := r ->> 'id'; PERFORM sys.t_ok(r ->> 'chartCode' IS NULL, 'a cleaning does not'); END CASE;
        IF r ->> 'name' <> 'Extraction' THEN PERFORM app.service_save((r ->> 'id')::uuid, (r ->> 'version')::int, r || jsonb_build_object('price', CASE r ->> 'name' WHEN 'Filling' THEN '80' WHEN 'Crown' THEN '400' ELSE '50' END, 'archived', false)); END IF;
    END LOOP;
    PERFORM sys.t_ok((SELECT e ->> 'chartCode' = 'filling' AND e ->> 'price' = '80.00' FROM jsonb_array_elements(app.service_list()) e WHERE e ->> 'id' = fill::text), 'kept when the price is set');
    PERFORM sys.t_fails(format('SELECT app.service_save(NULL, NULL, %L)', '{"name":"X","category":"Y","durationMin":10,"portalBookable":false,"chartCode":"caries"}'), 'not_found');

    -- ---- The chart (DN-1, DN-2, DN-6, C-7).
    PERFORM sys.t_as(a, doc);
    visit := app.encounter_start(jsonb_build_object('patientId', p1, 'branchId', ab));
    v := app.dental_chart_record(p1, jsonb_build_object('branchId', ab, 'encounterId', visit, 'teeth', '[16,17]'::jsonb, 'surfaces', '["M","O"]'::jsonb, 'code', 'caries', 'note', 'deep'));
    PERFORM sys.t_ok(v = 2, 'two teeth at once');
    PERFORM sys.t_fails(format('SELECT app.encounter_discard(%L)', visit), 'visit_not_empty');
    PERFORM app.dental_chart_record(p1, jsonb_build_object('branchId', ab, 'teeth', '[48]'::jsonb, 'surfaces', '["O"]'::jsonb, 'code', 'missing'));
    PERFORM sys.t_fails(format('SELECT app.dental_chart_record(%L, %L)', p1, jsonb_build_object('branchId', ab, 'teeth', '[16]'::jsonb, 'surfaces', '[]'::jsonb, 'code', 'caries')), 'surfaces_missing');
    PERFORM sys.t_fails(format('SELECT app.dental_chart_record(%L, %L)', p1, jsonb_build_object('branchId', ab, 'teeth', '[19]'::jsonb, 'code', 'missing')), 'invalid_input');
    PERFORM sys.t_fails(format('SELECT app.dental_chart_record(%L, %L)', p1, jsonb_build_object('branchId', ab, 'teeth', '[56]'::jsonb, 'code', 'missing')), 'invalid_input');
    PERFORM sys.t_fails(format('SELECT app.dental_chart_record(%L, %L)', p1, jsonb_build_object('branchId', ab, 'teeth', '[16]'::jsonb, 'code', 'nonsense')), 'not_found');
    r := app.dental_chart_get(p1);
    PERFORM sys.t_ok(jsonb_array_length(r -> 'records') = 3 AND r ->> 'numbering' = 'fdi' AND jsonb_array_length(r -> 'conditions') = 16 AND r #> '{records,2,surfaces}' = '[]' AND r #>> '{records,0,status}' = 'existing', 'the chart: ' || r::text);
    rec := (SELECT e ->> 'id' FROM jsonb_array_elements(r -> 'records') e WHERE e ->> 'tooth' = '17');
    PERFORM app.dental_record_remove(rec, ab, 'Wrong tooth');
    PERFORM sys.t_fails(format('SELECT app.dental_record_remove(%L, %L, ''again'')', rec, ab), 'version_conflict');
    r := app.dental_chart_get(p1);
    PERFORM sys.t_ok(jsonb_array_length(r -> 'records') = 3 AND (SELECT e ->> 'removedOn' = today::text AND e ->> 'removedFor' = 'Wrong tooth' FROM jsonb_array_elements(r -> 'records') e WHERE e ->> 'id' = rec::text), 'taken off, not deleted');
    PERFORM sys.t_fails(format('SELECT sys.t_direct(%L)', 'UPDATE emr.dental_records SET tooth = 11 WHERE id = ' || quote_literal(rec)), 'append_only');
    PERFORM sys.t_fails(format('SELECT sys.t_direct(%L)', 'DELETE FROM emr.dental_records WHERE id = ' || quote_literal(rec)), 'append_only');
    PERFORM sys.t_ok(sys.t_one(format('SELECT count(*) FROM core.access_log WHERE tenant_id = %L AND purpose = ''dental''', a))::int >= 2, 'opening the chart is logged');

    -- ---- A plan, from draft to accepted (DN-3, DN-4).
    k := gen_random_uuid();
    x := jsonb_build_object('patientId', p1, 'branchId', ab, 'name', 'Upper right', 'note', NULL, 'items', jsonb_build_array(
        jsonb_build_object('phase', 1, 'serviceId', fill, 'tooth', 16, 'surfaces', '["O","M"]'::jsonb, 'price', '75'), jsonb_build_object('phase', 2, 'serviceId', crown, 'tooth', 17, 'price', '400'), jsonb_build_object('phase', 1, 'serviceId', clean, 'quantity', 2, 'price', '50')));
    r := app.treatment_plan_save(NULL, NULL, k, x); plan := r ->> 'id';
    PERFORM sys.t_ok(plan::text = app.treatment_plan_save(NULL, NULL, k, x) ->> 'id', 'the same plan again');
    r := app.treatment_plan_get(plan);
    PERFORM sys.t_ok(r ->> 'total' = '575.00' AND r #>> '{items,0,toothText}' = '16 MO' AND r #>> '{items,2,tooth}' = '17' AND r ->> 'status' = 'draft' AND r #>> '{head,clinic}' = 'Alpha', 'the estimate: ' || r::text);
    v := r ->> 'version';
    PERFORM sys.t_fails(format('SELECT app.treatment_plan_save(%L, %s, NULL, %L)', plan, v, jsonb_set(x, '{items,1,price}', '"200"')), 'discount_limit'); -- F-7
    PERFORM sys.t_fails(format('SELECT app.treatment_plan_save(%L, 99, NULL, %L)', plan, x), 'version_conflict');
    v := app.treatment_plan_save(plan, v, NULL, jsonb_set(x, '{items,1,price}', 'null')) ->> 'version';
    PERFORM sys.t_fails(format('SELECT app.treatment_plan_move(%L, %s, ''present'', ''{}'')', plan, v), 'price_missing');
    PERFORM sys.t_fails(format('SELECT app.treatment_plan_move(%L, %s, ''accept'', ''{}'')', plan, v), 'status_changed');
    v := app.treatment_plan_save(plan, v, NULL, x) ->> 'version';
    PERFORM app.treatment_plan_move(plan, v, 'present', '{}');
    PERFORM sys.t_fails(format('SELECT app.treatment_plan_save(%L, %s, NULL, %L)', plan, v + 1, x), 'plan_locked');
    PERFORM sys.t_fails(format('SELECT sys.t_direct(%L)', 'UPDATE emr.treatment_plan_items SET price = 1 WHERE plan_id = ' || quote_literal(plan)), 'plan_locked');
    PERFORM app.treatment_plan_move(plan, v + 1, 'reopen', '{}');
    PERFORM app.treatment_plan_move(plan, v + 2, 'present', '{}');
    PERFORM app.treatment_plan_move(plan, v + 3, 'accept', '{"by":"Maria Lopez"}');
    r := app.treatment_plan_get(plan); v := r ->> 'version'; it1 := r #>> '{items,0,id}'; it2 := r #>> '{items,2,id}';
    PERFORM sys.t_ok(r ->> 'status' = 'accepted' AND r ->> 'decidedBy' = 'Maria Lopez' AND r ->> 'decidedOn' = today::text, 'accepted: ' || r::text);
    PERFORM sys.t_ok(app.patient_get(p1)::text LIKE '%"kind": "treatment"%', 'with the consent on record');

    -- ---- Done in the visit: procedure, chart and plan with one signature (DN-5).
    x := jsonb_build_object('templateId', NULL, 'answers', '{}'::jsonb, 'diagnoses', '[]'::jsonb, 'procedures', jsonb_build_array(
        jsonb_build_object('serviceId', crown, 'planItemId', it1, 'tooth', 11, 'quantity', 3), jsonb_build_object('serviceId', fill, 'tooth', 11, 'surfaces', '["O"]'::jsonb), jsonb_build_object('serviceId', pull, 'tooth', 28)));
    v := app.encounter_save(visit, (app.encounter_get(visit) ->> 'version')::int, x);
    r := app.encounter_get(visit);
    PERFORM sys.t_ok(r #>> '{procedures,0,serviceId}' = fill::text AND r #>> '{procedures,0,toothText}' = '16 MO' AND r #>> '{procedures,0,quantity}' = '1' AND r #>> '{procedures,1,toothText}' = '11 I', 'the plan decides what its item is: ' || (r -> 'procedures')::text);
    PERFORM sys.t_ok(app.treatment_plan_get(plan) ->> 'status' = 'accepted', 'nothing is done before the signature');
    r := app.prescription_save(visit, NULL, '{"items":[{"name":"Something new 10 mg","dose":"1 tablet","route":"oral","frequency":"as_needed","durationDays":null,"quantity":"10"}]}');
    PERFORM app.prescription_issue((r ->> 'id')::uuid, (r ->> 'version')::int); k := r ->> 'id';
    PERFORM app.encounter_sign(visit, v);

    -- The prescription on paper: the teeth and the plan, without notes; the clinic decides what stands on it.
    x := app.prescription_get(k);
    PERFORM sys.t_ok(x #>> '{paper,design}' = 'classic' AND x #>> '{dental,plans,0,total}' IS NOT NULL AND x #>> '{dental,plans,0,items,0,doneOn}' = today::text AND x::text NOT LIKE '%deep%'
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(x #> '{dental,records}') e WHERE e ->> 'tooth' = '28' AND e ->> 'thisVisit' = 'true'), 'the teeth on a prescription: ' || (x -> 'dental')::text);
    PERFORM sys.t_as(a, ao);
    PERFORM app.settings_update((app.settings_get() ->> 'version')::int, 'paper', '{"design":"wave","color":"rose","teeth":false,"plan":false,"prices":false}');
    PERFORM sys.t_as(a, doc); x := app.prescription_get(k);
    PERFORM sys.t_ok(x #>> '{paper,color}' = 'rose' AND x #> '{dental,records}' = '[]' AND x #> '{dental,plans}' = '[]', 'not when the clinic does not want it');
    r := app.dental_chart_get(p1);
    PERFORM sys.t_ok((SELECT count(*) = 3 FROM jsonb_array_elements(r -> 'records') e WHERE e ->> 'status' = 'completed' AND e ->> 'encounterId' = visit::text) AND EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'records') e WHERE e ->> 'code' = 'extracted' AND e ->> 'tooth' = '28'), 'on the chart: ' || (r -> 'records')::text);
    PERFORM sys.t_ok(r #>> '{plans,0,status}' = 'in_progress' AND r #>> '{plans,0,items,0,doneOn}' = today::text, 'the plan goes on');
    PERFORM sys.t_ok(app.patient_visits_get(p1) #>> '{visits,0,procedures,0}' = 'Filling (16 MO)', 'the tooth is in the list of visits');

    -- The charge: the agreed price, the tooth in the name, and no manager for what was agreed.
    PERFORM sys.t_as(a, desk);
    PERFORM sys.t_fails(format('SELECT app.dental_chart_get(%L)', p1), 'permission_denied');
    PERFORM sys.t_fails(format('SELECT app.treatment_plan_get(%L)', plan), 'permission_denied');
    inv := app.invoice_draft_from_encounter(visit);
    r := app.invoice_get(inv);
    PERFORM sys.t_ok(r #>> '{items,0,name}' = 'Filling (16 MO)' AND r #>> '{items,0,unitPrice}' = '75.00' AND r #>> '{items,0,listPrice}' = '80.00' AND r #>> '{items,1,unitPrice}' = '80.00' AND r #>> '{items,2,unitPrice}' IS NULL, 'the invoice: ' || (r -> 'items')::text);
    r := app.invoice_save(inv, (r ->> 'version')::int, NULL, jsonb_build_object('items', jsonb_set(r -> 'items', '{2,unitPrice}', '"60"')));
    PERFORM sys.t_ok(app.invoice_get(inv) #>> '{items,0,name}' = 'Filling (16 MO)' AND app.invoice_get(inv) ->> 'total' = '215.00', 'the tooth stays when the draft is saved');
    PERFORM app.invoice_issue(inv, (r ->> 'version')::int);

    -- ---- A new version takes the place of the old one when it is accepted.
    PERFORM sys.t_as(a, doc);
    v := app.treatment_plan_get(plan) ->> 'version';
    plan2 := app.treatment_plan_move(plan, v, 'revise', '{}');
    PERFORM sys.t_fails(format('SELECT app.treatment_plan_move(%L, %s, ''revise'', ''{}'')', plan, v), 'duplicate');
    r := app.treatment_plan_get(plan2);
    PERFORM sys.t_ok(r ->> 'status' = 'draft' AND jsonb_array_length(r -> 'items') = 2 AND r #>> '{items,1,fromItemId}' = it2::text AND r ->> 'replacesId' = plan::text, 'what is not done yet: ' || r::text);
    PERFORM app.treatment_plan_move(plan2, 1, 'present', '{}');
    -- Meanwhile the crown is made under the old plan.
    visit2 := app.encounter_start(jsonb_build_object('patientId', p1, 'branchId', ab));
    x := jsonb_build_object('templateId', NULL, 'answers', '{}'::jsonb, 'diagnoses', '[]'::jsonb, 'procedures', jsonb_build_array(jsonb_build_object('serviceId', crown, 'planItemId', it2)));
    PERFORM app.encounter_sign(visit2, app.encounter_save(visit2, (app.encounter_get(visit2) ->> 'version')::int, x));
    PERFORM sys.t_fails(format('SELECT app.treatment_plan_move(%L, 2, ''accept'', ''{}'')', plan2), 'plan_outdated');
    PERFORM app.treatment_plan_move(plan2, 2, 'reopen', '{}');
    r := app.treatment_plan_get(plan2);
    v := app.treatment_plan_save(plan2, 3, NULL, r || jsonb_build_object('items', jsonb_build_array(r #> '{items,0}'))) ->> 'version';
    PERFORM app.treatment_plan_move(plan2, v, 'present', '{}');
    PERFORM app.treatment_plan_move(plan2, v + 1, 'accept', '{}');
    PERFORM sys.t_ok(app.treatment_plan_get(plan) ->> 'status' = 'replaced' AND app.treatment_plan_get(plan2) ->> 'status' = 'accepted', 'replaced');
    -- An item that is done, or whose plan ended, cannot be signed for again.
    visit2 := app.encounter_start(jsonb_build_object('patientId', p1, 'branchId', ab, 'day', today, 'time', '00:00'));
    v := app.encounter_save(visit2, (app.encounter_get(visit2) ->> 'version')::int, x);
    PERFORM sys.t_fails(format('SELECT app.encounter_sign(%L, %s)', visit2, v), 'plan_changed');
    PERFORM app.treatment_plan_move(plan2, (app.treatment_plan_get(plan2) ->> 'version')::int, 'stop', '{"reason":"Moves away"}');
    PERFORM sys.t_ok(app.treatment_plan_get(plan2) ->> 'endReason' = 'Moves away', 'stopped');
    k := app.treatment_plan_save(NULL, NULL, gen_random_uuid(), jsonb_build_object('patientId', p1, 'branchId', ab, 'name', 'Other', 'items', '[]'::jsonb)) ->> 'id';
    PERFORM sys.t_fails(format('SELECT app.treatment_plan_move(%L, 2, ''present'', ''{}'')', k), 'plan_empty');
    PERFORM app.treatment_plan_move(k, 2, 'void', '{}');
    PERFORM sys.t_fails(format('SELECT app.treatment_plan_get(%L)', k), 'not_found');

    -- ---- Images on a tooth (DN-7).
    PERFORM sys.t_as(a, ao);
    file := sys.t_file(a, ao);
    docu := app.document_add(p1, jsonb_build_object('fileId', file, 'category', 'imaging', 'title', 'X-ray', 'dated', today, 'teeth', '[17,16,16]'::jsonb, 'encounterId', visit));
    PERFORM sys.t_fails(format('SELECT app.document_add(%L, %L)', p1, jsonb_build_object('fileId', file, 'category', 'imaging', 'title', 'X', 'dated', today, 'encounterId', b_visit)), 'not_found');
    PERFORM sys.t_as(a, doc);
    PERFORM sys.t_ok(app.dental_chart_get(p1) #> '{images,0,teeth}' = '[16, 17]' AND app.encounter_get(visit) #>> '{documents,0,title}' = 'X-ray', 'the image is on the tooth and the visit');

    -- ---- Universal numbers.
    PERFORM sys.t_as(a, ao);
    PERFORM app.settings_update((app.settings_get() ->> 'version')::int, 'dental', '{"numbering":"universal"}');
    PERFORM sys.t_ok(sys.t_one('SELECT string_agg(core.tooth_label(t), '','' ORDER BY n) FROM unnest(ARRAY[18,11,21,28,38,31,41,48,55,51,61,65,75,71,81,85]) WITH ORDINALITY u (t, n)') = '1,8,9,16,17,24,25,32,A,E,F,J,K,O,P,T', 'universal numbering');

    -- ---- Merging takes the chart along, and back.
    PERFORM app.patient_merge(p1, p2);
    PERFORM sys.t_as(a, doc);
    PERFORM sys.t_ok(jsonb_array_length(app.dental_chart_get(p2) -> 'plans') = 2 AND jsonb_array_length(app.dental_chart_get(p2) -> 'records') = 7, 'merged: ' || (app.dental_chart_get(p2) -> 'records')::text);
    PERFORM sys.t_as(a, ao);
    PERFORM app.patient_unmerge(p1);
    PERFORM sys.t_as(a, doc);
    PERFORM sys.t_ok(app.dental_chart_get(p2) -> 'plans' = '[]' AND jsonb_array_length(app.dental_chart_get(p1) -> 'records') = 7, 'and back');

    -- ---- Another clinic's ids (T-6).
    v := app.encounter_get(visit2) ->> 'version';
    FOREACH s IN ARRAY ARRAY[
        format('app.dental_chart_get(%L)', bp), format('app.dental_chart_record(%L, %L)', bp, jsonb_build_object('branchId', ab, 'teeth', '[11]'::jsonb, 'code', 'missing')), format('app.dental_chart_record(%L, %L)', p1, jsonb_build_object('branchId', bb, 'teeth', '[11]'::jsonb, 'code', 'missing')),
        format('app.dental_chart_record(%L, %L)', p1, jsonb_build_object('branchId', ab, 'encounterId', b_visit, 'teeth', '[11]'::jsonb, 'code', 'missing')), format('app.dental_record_remove(%L, %L, ''x'')', b_rec, ab),
        format('app.treatment_plan_save(%L, 2, NULL, ''{"name":"x","items":[]}'')', b_plan), format('app.treatment_plan_save(NULL, NULL, gen_random_uuid(), %L)', jsonb_build_object('patientId', bp, 'branchId', ab, 'name', 'x', 'items', '[]'::jsonb)),
        format('app.treatment_plan_save(NULL, NULL, gen_random_uuid(), %L)', jsonb_build_object('patientId', p1, 'branchId', ab, 'name', 'x', 'items', jsonb_build_array(jsonb_build_object('phase', 1, 'serviceId', b_fill)))),
        format('app.treatment_plan_move(%L, 2, ''present'', ''{}'')', b_plan), format('app.treatment_plan_get(%L)', b_plan),
        format('app.encounter_save(%L, %s, %L)', visit2, v, jsonb_set(x, '{procedures,0,planItemId}', to_jsonb(b_item)))
    ] LOOP PERFORM sys.t_fails('SELECT ' || s, 'not_found'); END LOOP;

    -- ---- The module, and a forged context.
    PERFORM sys.t_feature(a, 'dental', false);
    FOREACH s IN ARRAY ARRAY[format('app.dental_chart_get(%L)', p1), format('app.treatment_plan_get(%L)', plan), format('app.encounter_save(%L, %s, %L)', visit2, v, x)] LOOP PERFORM sys.t_fails('SELECT ' || s, 'feature_disabled'); END LOOP;
    PERFORM sys.t_as(b, doc);
    FOREACH s IN ARRAY ARRAY[format('app.dental_chart_get(%L)', bp), format('app.treatment_plan_get(%L)', b_plan), format('app.dental_chart_record(%L, %L)', bp, jsonb_build_object('branchId', bb, 'teeth', '[11]'::jsonb, 'code', 'missing'))] LOOP PERFORM sys.t_fails('SELECT ' || s, 'permission_denied'); END LOOP;
    RAISE NOTICE 'ALL CHECKS PASSED';
END $$;
ROLLBACK;
