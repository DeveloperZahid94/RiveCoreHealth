-- =============================================================================
-- Visits, vitals, templates, prescriptions: each function with another clinic's ids and with a
-- forged context (T-6), then the rules: who may read (C-10), one writer (C-13), signed is locked
-- (C-1), allergies need a reason (C-4), access is logged (C-5), templates keep versions (C-6),
-- restricted records (C-11), back-dating (C-12), merging (C-8). Rolls back.
-- =============================================================================
BEGIN;
INSERT INTO core.platform_admins (id, email, full_name, role, status) VALUES ('00000000-0000-7000-8000-0000000000f7', 'root@t007.test', 'Root', 'super_admin', 'active');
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
    INSERT INTO core.tenant_features (tenant_id, feature_code, enabled) VALUES (p_tenant, 'emr', p_on) ON CONFLICT (tenant_id, feature_code) DO UPDATE SET enabled = p_on $$;
CREATE FUNCTION sys.t_expire(p_id uuid) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
    ALTER TABLE emr.prescriptions DISABLE TRIGGER prescriptions_locked; UPDATE emr.prescriptions SET valid_until = current_date - 2 WHERE id = p_id; ALTER TABLE emr.prescriptions ENABLE TRIGGER prescriptions_locked $$;
-- What the owner of the functions could do if a function forgot a check.
CREATE FUNCTION sys.t_direct(p_sql text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN EXECUTE p_sql; END $$;

SET LOCAL ROLE rivecore_app;
DO $$
DECLARE
    base jsonb := '{"categories":["general_practice"],"planCode":"clinic","currency":"USD","theme":"teal","trialDays":14,"branchName":"Main","timezone":"UTC","ownerName":"Owner"}';
    prac jsonb := '{"title":"Dr","registrationNo":"R1","portalVisible":true,"active":true,"specialties":[],"services":null}';
    pat jsonb := '{"fullName":"Maria Lopez","sex":"female","birthDate":"1990-05-01","phone":"+1 555 010 2030","email":null}';
    empty jsonb := '{"templateId":null,"answers":{},"diagnoses":[],"procedures":[]}';
    amox jsonb := '{"medicineCode":"amoxicillin-500-mg-capsule","dose":"1 capsule","route":"oral","frequency":"three_daily","durationDays":7,"quantity":"21","instructions":"After food"}';
    para jsonb := '{"name":"Something new 10 mg","dose":"1 tablet","route":"oral","frequency":"as_needed","durationDays":null,"quantity":"10"}';
    a uuid; b uuid; ao uuid; bo uuid; ab uuid; bb uuid; doc uuid; doc2 uuid; nurse uuid; desk uuid; pharm uuid; mgr uuid; r jsonb; x jsonb; s text; f text; v int; n bigint;
    bp uuid; b_visit uuid; b_rx uuid; b_vitals uuid; b_item uuid; b_fav uuid; b_tpl uuid; b_prac uuid; b_svc uuid; b_ticket uuid;
    p1 uuid; p2 uuid; p3 uuid; visit uuid; visit2 uuid; rx uuid; ticket uuid; tpl uuid; svc uuid; item uuid; vit uuid; file uuid := gen_random_uuid(); d_prac uuid; today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
    PERFORM set_config('app.platform_admin_id', '00000000-0000-7000-8000-0000000000f7', true);
    a := plat.tenant_create(base || '{"name":"Alpha","slug":"t007-alpha","ownerEmail":"a@t007.test"}', sys.t_h('7a')) ->> 'id';
    b := plat.tenant_create(base || '{"name":"Beta","slug":"t007-beta","ownerEmail":"b@t007.test"}', sys.t_h('7b')) ->> 'id';
    ao := plat.tenant_get(a) -> 'owners' -> 0 ->> 'id'; bo := plat.tenant_get(b) -> 'owners' -> 0 ->> 'id';
    PERFORM sys.t_join(ao), sys.t_join(bo);
    PERFORM set_config('app.platform_admin_id', '', true);

    -- ---- Clinic B: the target. Its doctor writes one of everything.
    PERFORM sys.t_as(b, bo);
    bb := app.branch_list() -> 0 ->> 'id';
    doc := app.staff_save(NULL, NULL, jsonb_build_object('fullName', 'Bea Doc', 'email', 'doc@b.t007.test', 'roles', '["doctor","pharmacist"]'::jsonb, 'branchIds', jsonb_build_array(bb)), sys.t_h('7bd')) ->> 'id';
    PERFORM sys.t_join(doc);
    b_prac := app.practitioner_save(doc, NULL, prac) ->> 'id'; b_svc := app.service_list() -> 0 ->> 'id'; b_tpl := app.template_list() -> 0 ->> 'id';
    bp := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', bb)) ->> 'id';
    PERFORM sys.t_as(b, doc);
    b_ticket := app.walk_in_create(gen_random_uuid(), jsonb_build_object('branchId', bb, 'patientId', bp)) ->> 'id';
    b_visit := app.encounter_start(jsonb_build_object('ticketId', b_ticket)); b_vitals := app.vitals_save(bp, bb, '{"pulse":70}');
    b_item := app.item_save(NULL, NULL, '{"kind":"medicine","name":"Beta pill","prescriptionOnly":true}') ->> 'id'; b_fav := app.rx_favourite_save(para);
    r := app.prescription_save(b_visit, NULL, jsonb_build_object('items', jsonb_build_array(para))); b_rx := app.prescription_issue((r ->> 'id')::uuid, (r ->> 'version')::int) ->> 'id';

    -- ---- Clinic A and its people.
    PERFORM sys.t_as(a, ao);
    ab := app.branch_list() -> 0 ->> 'id';
    FOR s, f IN SELECT * FROM (VALUES ('doc', '["doctor"]'), ('doc2', '["doctor"]'), ('nurse', '["nurse"]'), ('desk', '["receptionist"]'), ('pharm', '["pharmacist"]'), ('mgr', '["branch_manager"]')) t LOOP
        r := app.staff_save(NULL, NULL, jsonb_build_object('fullName', s, 'email', s || '@a.t007.test', 'roles', f::jsonb, 'branchIds', jsonb_build_array(ab)), sys.t_h('7a' || s));
        PERFORM sys.t_join((r ->> 'id')::uuid);
        CASE s WHEN 'doc' THEN doc := r ->> 'id'; WHEN 'doc2' THEN doc2 := r ->> 'id'; WHEN 'nurse' THEN nurse := r ->> 'id'; WHEN 'desk' THEN desk := r ->> 'id'; WHEN 'pharm' THEN pharm := r ->> 'id'; ELSE mgr := r ->> 'id'; END CASE;
    END LOOP;
    d_prac := app.practitioner_save(doc, NULL, prac) ->> 'id'; PERFORM app.practitioner_save(doc2, NULL, prac);
    svc := app.service_list() -> 0 ->> 'id';
    p1 := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', ab)) ->> 'id';
    p2 := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', ab, 'fullName', 'Bo Noble', 'phone', '99999999')) ->> 'id';
    p3 := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', ab, 'fullName', 'Cy Third', 'phone', '88888888')) ->> 'id';
    r := app.template_list();
    PERFORM sys.t_ok(jsonb_array_length(r) = 2 AND r #>> '{0,name}' = 'General visit' AND r #>> '{0,definition,sections,0,fields,0,key}' = 'main_complaint', 'templates of the pack');
    tpl := r #>> '{0,id}';

    -- ---- With B's ids: not found, every time. As the doctor, who may do these things.
    PERFORM sys.t_as(a, doc);
    visit := app.encounter_start(jsonb_build_object('patientId', p1, 'branchId', ab));
    FOREACH s IN ARRAY ARRAY[
        format('app.encounter_start(%L)', jsonb_build_object('ticketId', b_ticket)), format('app.encounter_start(%L)', jsonb_build_object('patientId', bp, 'branchId', ab)), format('app.encounter_start(%L)', jsonb_build_object('patientId', p1, 'branchId', bb)),
        format('app.encounter_get(%L)', b_visit), format('app.encounter_save(%L, 1, %L)', b_visit, empty), format('app.encounter_save(%L, 1, %L)', visit, empty || jsonb_build_object('templateId', b_tpl)),
        format('app.encounter_save(%L, 1, %L)', visit, empty || jsonb_build_object('procedures', jsonb_build_array(jsonb_build_object('serviceId', b_svc)))), format('app.encounter_take_over(%L)', b_visit),
        format('app.encounter_discard(%L)', b_visit), format('app.encounter_sign(%L, 1)', b_visit), format('app.addendum_add(%L, ''x'')', b_visit), format('app.letter_add(%L, ''{"kind":"referral","body":"x"}'')', b_visit),
        format('app.patient_visits_get(%L)', bp), format('app.my_work_get(%L)', bb), format('app.vitals_save(%L, %L, ''{"pulse":70}'')', bp, ab), format('app.vitals_save(%L, %L, ''{"pulse":70}'')', p1, bb), format('app.vitals_void(%L)', b_vitals), format('app.preparation_get(%L)', b_ticket), format('app.preparation_save(%L, ''{}'')', b_ticket),
        format('app.prescription_save(%L, NULL, ''{"items":[]}'')', b_visit), format('app.prescription_save(%L, NULL, %L)', visit, jsonb_build_object('items', jsonb_build_array(para || jsonb_build_object('itemId', b_item)))),
        format('app.allergy_check(%L, NULL, ''x'')', bp), format('app.prescription_issue(%L, 1)', b_rx), format('app.prescription_cancel(%L, ''x'')', b_rx), format('app.prescription_get(%L)', b_rx), format('app.rx_favourite_remove(%L)', b_fav),
        format('app.rx_favourite_save(%L)', para || jsonb_build_object('itemId', b_item)), format('app.prescription_report_get(%L, %L, %L, NULL)', today, today, bb)]
    LOOP PERFORM sys.t_fails('SELECT ' || s, 'not_found'); END LOOP;
    PERFORM sys.t_ok(app.signature_get(b_prac) IS NULL, 'another clinic''s signature');
    PERFORM sys.t_as(a, ao);
    PERFORM sys.t_fails(format('SELECT app.template_save(%L, 1, ''{"name":"x","definition":{"sections":[]}}'')', b_tpl), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.item_save(%L, 1, ''{"kind":"medicine","name":"x","prescriptionOnly":true}'')', b_item), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.prescription_report_get(%L, %L, NULL, %L)', today, today, b_prac), 'not_found');
    PERFORM sys.t_ok(app.item_list('', 0) -> 'rows' = '[]', 'B''s items are not listed');
    -- A's user in B's clinic, then nobody at all.
    PERFORM sys.t_as(a, doc);
    FOR f IN SELECT unnest(ARRAY[format('app.encounter_start(%L)', jsonb_build_object('patientId', bp, 'branchId', bb)), format('app.encounter_get(%L)', b_visit), format('app.encounter_save(%L, 1, %L)', b_visit, empty), format('app.encounter_sign(%L, 1)', b_visit),
        format('app.patient_visits_get(%L)', bp), format('app.my_work_get(%L)', bb), format('app.vitals_save(%L, %L, ''{"pulse":70}'')', bp, bb), format('app.preparation_get(%L)', b_ticket), format('app.preparation_save(%L, ''{}'')', b_ticket), format('app.prescription_get(%L)', b_rx), 'app.template_list()', 'app.item_list('''', 0)', 'app.rx_favourite_list()', format('app.allergy_check(%L, NULL, ''x'')', bp),
        'app.icd10_search(''head'')', 'app.medicine_search(''amox'')', 'app.my_signature_set(NULL)', format('app.signature_get(%L)', b_prac), format('app.prescription_report_get(%L, %L, NULL, NULL)', today, today)])
    LOOP
        FOR s IN SELECT unnest(ARRAY[b::text, '']) LOOP
            PERFORM set_config('app.tenant_id', s, true);
            BEGIN EXECUTE 'SELECT ' || f; RAISE EXCEPTION 'FAIL: % answered in a forged context', f;
            EXCEPTION WHEN SQLSTATE 'RC401' OR SQLSTATE 'RC403' THEN NULL; END;
        END LOOP;
    END LOOP;

    -- ---- C-10: reception, pharmacy and the manager do not get notes.
    FOREACH file IN ARRAY ARRAY[desk, pharm, mgr] LOOP
        PERFORM sys.t_as(a, file);
        PERFORM sys.t_fails(format('SELECT app.encounter_get(%L)', visit), 'permission_denied');
        PERFORM sys.t_fails(format('SELECT app.patient_visits_get(%L)', p1), 'permission_denied');
        PERFORM sys.t_fails(format('SELECT app.encounter_start(%L)', jsonb_build_object('patientId', p1, 'branchId', ab)), 'permission_denied');
    END LOOP;
    PERFORM sys.t_as(a, desk);
    PERFORM sys.t_ok(NOT app.patient_timeline_get(p1) @> '[{"kind":"visit"}]', 'the desk''s timeline has no visits');
    PERFORM sys.t_as(a, nurse);
    PERFORM sys.t_ok(app.encounter_get(visit) @> '{"writing": false, "mine": false}', 'a nurse reads and does not write');
    PERFORM sys.t_fails(format('SELECT app.encounter_save(%L, 1, %L)', visit, empty), 'permission_denied');
    PERFORM sys.t_fails(format('SELECT app.prescription_save(%L, NULL, ''{"items":[]}'')', visit), 'permission_denied');
    PERFORM sys.t_as(a, ao);
    PERFORM sys.t_ok(app.encounter_get(visit) @> '{"status": "open", "mine": false}', 'the owner reads, without being a practitioner');
    PERFORM sys.t_fails(format('SELECT app.encounter_save(%L, 1, %L)', visit, empty), 'permission_denied');

    -- ---- From the queue: the nurse measures first, the doctor starts, the ticket follows.
    PERFORM sys.t_as(a, desk);
    ticket := app.walk_in_create(gen_random_uuid(), jsonb_build_object('branchId', ab, 'patientId', p2)) ->> 'id';
    PERFORM sys.t_as(a, nurse);
    vit := app.vitals_save(p2, ab, '{"systolic":120,"diastolic":80,"weightKg":70.5,"temperatureC":36.6}');
    PERFORM sys.t_fails(format('SELECT app.vitals_save(%L, %L, ''{"pulse":900}'')', p2, ab), 'invalid_input');
    PERFORM sys.t_fails(format('SELECT app.vitals_save(%L, %L, ''{}'')', p2, ab), 'invalid_input');
    PERFORM sys.t_fails(format('SELECT app.vitals_save(%L, %L, ''{"systolic":80,"diastolic":120}'')', p2, ab), 'invalid_input');
    PERFORM sys.t_ok(app.queue_get(ab) #>> '{tickets,0,measured}' = 'true' AND app.queue_get(ab) #> '{tickets,0,visitId}' = 'null', 'the queue shows that the nurse has measured');
    PERFORM sys.t_as(a, doc);
    visit2 := app.encounter_start(jsonb_build_object('patientId', p2, 'branchId', ab)); -- from the record: finds the ticket
    PERFORM sys.t_ok(visit2 = app.encounter_start(jsonb_build_object('ticketId', ticket)), 'the same visit twice');
    r := app.queue_get(ab) #> '{tickets,0}';
    PERFORM sys.t_ok(r ->> 'status' = 'in_consultation' AND r ->> 'visitId' = visit2::text AND r ->> 'practitionerId' = d_prac::text, 'the ticket follows: ' || r::text);
    r := app.encounter_get(visit2);
    PERFORM sys.t_ok(r #>> '{vitals,0,systolic}' = '120' AND r #>> '{template,id}' = tpl::text AND (r ->> 'writing')::boolean, 'with the vitals and the first template');
    r := app.my_work_get(ab);
    PERFORM sys.t_ok(jsonb_array_length(r -> 'queue') = 1 AND jsonb_array_length(r -> 'unsigned') = 2, 'my work: ' || r::text);

    -- ---- Drafts: versions, one writer, taking over.
    v := app.encounter_save(visit2, 1, jsonb_build_object('templateId', tpl, 'answers', '{"main_complaint":"  ","findings":"Clear"}'::jsonb, 'diagnoses', '[{"name":"Acute pharyngitis","icd10":"J02"},{"name":"Tired"}]'::jsonb,
        'procedures', jsonb_build_array(jsonb_build_object('serviceId', svc, 'quantity', 2))));
    PERFORM sys.t_fails(format('SELECT app.encounter_save(%L, 1, %L)', visit2, empty), 'version_conflict');
    PERFORM sys.t_fails(format('SELECT app.encounter_save(%L, %s, %L)', visit2, v, empty || '{"diagnoses":[{"name":"x","icd10":"NOPE"}]}'), 'invalid_input');
    r := app.encounter_get(visit2);
    PERFORM sys.t_ok(r #>> '{diagnoses,0,icd10}' = 'J02' AND r #>> '{diagnoses,1,name}' = 'Tired' AND r #>> '{procedures,0,quantity}' = '2' AND r #>> '{answers,findings}' = 'Clear', 'the draft is kept: ' || r::text);
    PERFORM sys.t_fails(format('SELECT app.encounter_sign(%L, %s)', visit2, v), 'required_missing');
    PERFORM sys.t_fails(format('SELECT app.encounter_discard(%L)', visit2), 'visit_not_empty');
    PERFORM sys.t_as(a, doc2);
    PERFORM sys.t_fails(format('SELECT app.encounter_save(%L, %s, %L)', visit2, v, empty), 'visit_taken_over');
    PERFORM sys.t_fails(format('SELECT app.encounter_sign(%L, %s)', visit2, v), 'visit_taken_over');
    PERFORM app.encounter_take_over(visit2);
    PERFORM sys.t_as(a, doc);
    PERFORM sys.t_fails(format('SELECT app.encounter_save(%L, %s, %L)', visit2, v, empty), 'visit_taken_over');
    PERFORM app.encounter_take_over(visit2);
    PERFORM sys.t_ok(sys.t_audits(visit2) = 'visit.started visit.taken_over visit.taken_over', 'taking over is logged: ' || sys.t_audits(visit2));

    -- ---- C-4: allergies. By name, by group, by another medicine of the group, and free text.
    PERFORM app.health_item_save(p2, NULL, NULL, '{"kind":"allergy","name":"Penicillin","severity":"severe"}');
    r := app.prescription_save(visit2, NULL, jsonb_build_object('note', 'Call if worse', 'items', jsonb_build_array(amox, para)));
    rx := r ->> 'id';
    PERFORM sys.t_ok(r #>> '{items,0,name}' = 'Amoxicillin 500 mg capsule' AND r #>> '{items,0,allergies,0}' = 'Penicillin' AND r #> '{items,1,allergies}' = '[]' AND r #>> '{items,1,checked}' = 'false' AND r #>> '{items,0,quantity}' = '21', 'the warning: ' || r::text);
    PERFORM sys.t_fails(format('SELECT app.prescription_save(%L, NULL, ''{"items":[]}'')', visit2), 'version_conflict');
    PERFORM sys.t_ok(app.allergy_check(p2, NULL, 'Amoxicillin syrup') = '{"allergies":["Penicillin"],"checked":true}', 'the check while choosing');
    PERFORM sys.t_fails(format('SELECT app.prescription_issue(%L, %s)', rx, r ->> 'version'), 'allergy_unacknowledged');
    PERFORM sys.t_fails(format('SELECT app.prescription_get(%L)', rx), 'not_found'); -- a draft is nobody else's yet
    v := app.encounter_get(visit2) ->> 'version';
    v := app.encounter_save(visit2, v, jsonb_build_object('templateId', tpl, 'answers', '{"main_complaint":"Sore throat"}'::jsonb, 'diagnoses', '[{"name":"Acute pharyngitis","icd10":"J02"}]'::jsonb, 'procedures', '[]'::jsonb));
    PERFORM sys.t_fails(format('SELECT app.encounter_sign(%L, %s)', visit2, v), 'prescription_draft');
    r := app.prescription_save(visit2, (r ->> 'version')::int, jsonb_build_object('items', jsonb_build_array(amox || '{"overrideReason":"Tolerated it in 2024"}', para || '{"overrideReason":"not needed"}')));
    PERFORM sys.t_fails(format('SELECT app.prescription_issue(%L, 99)', rx), 'version_conflict');
    r := app.prescription_issue(rx, (r ->> 'version')::int);
    PERFORM sys.t_ok(r ->> 'number' = 'RX-00001' AND r ->> 'status' = 'issued' AND r ->> 'validUntil' = (today + 30)::text AND r #>> '{items,0,overrideReason}' LIKE 'Tolerated%' AND r #> '{items,1,overrideReason}' = 'null', 'issued: ' || r::text);
    PERFORM sys.t_fails(format('SELECT app.prescription_issue(%L, %s)', rx, r ->> 'version'), 'version_conflict');
    FOR s, f IN SELECT * FROM (VALUES ('Allergic to amoxicillin', 'cefalexin-500-mg-capsule'), ('NSAIDs', 'ibuprofen-400-mg-tablet'), ('Aspirin', 'ibuprofen-400-mg-tablet'), ('sulfa drugs', 'sulfamethoxazole-trimethoprim-800-mg-160-mg-tablet'), ('Ibuprofen', 'ibuprofen-400-mg-tablet')) t LOOP
        x := app.health_item_save(p3, NULL, NULL, jsonb_build_object('kind', 'allergy', 'name', s));
        visit := app.encounter_start(jsonb_build_object('patientId', p3, 'branchId', ab));
        r := app.prescription_save(visit, (SELECT (p ->> 'version')::int FROM jsonb_array_elements(app.encounter_get(visit) -> 'prescriptions') p), jsonb_build_object('items', jsonb_build_array(amox || jsonb_build_object('medicineCode', f))));
        PERFORM sys.t_ok(r #> '{items,0,allergies}' = jsonb_build_array(s), s || ' and ' || f || ': ' || (r #>> '{items,0,allergies}'));
        PERFORM app.health_item_save(p3, (x ->> 'id')::uuid, 1, jsonb_build_object('name', s, 'ended', true));
    END LOOP;
    r := app.prescription_save(visit, (r ->> 'version')::int, jsonb_build_object('items', jsonb_build_array(amox)));
    PERFORM sys.t_ok(r #> '{items,0,allergies}' = '[]', 'an ended allergy does not warn');
    PERFORM app.health_item_save(p3, NULL, NULL, '{"kind":"allergy","name":"Latex"}');
    PERFORM app.prescription_save(visit, (r ->> 'version')::int, jsonb_build_object('items', jsonb_build_array(amox || '{"medicineCode":null,"name":"AMOXICILLIN syrup"}')));
    r := app.encounter_get(visit) #> '{prescriptions,0}';
    PERFORM sys.t_ok(r #> '{items,0,allergies}' = '[]' AND r #>> '{items,0,checked}' = 'true', 'latex is no medicine; a typed name is recognised');
    PERFORM app.prescription_save(visit, (r ->> 'version')::int, '{"items":[]}');
    PERFORM sys.t_fails(format('SELECT app.prescription_issue(%L, %s)', r ->> 'id', (r ->> 'version')::int + 1), 'prescription_empty');

    -- ---- C-1: signed is locked, for every function and for the owner of the functions.
    v := app.encounter_get(visit2) ->> 'version';
    PERFORM app.encounter_sign(visit2, v);
    PERFORM sys.t_ok(app.queue_get(ab) #>> '{tickets,0,status}' = 'done', 'the ticket is finished');
    FOREACH s IN ARRAY ARRAY[format('app.encounter_save(%L, %s, %L)', visit2, v + 1, empty), format('app.encounter_sign(%L, %s)', visit2, v + 1), format('app.encounter_discard(%L)', visit2), format('app.vitals_void(%L)', vit)]
    LOOP PERFORM sys.t_fails('SELECT ' || s, 'encounter_signed'); END LOOP;
    PERFORM sys.t_fails(format('SELECT app.encounter_take_over(%L)', visit2), 'not_found');
    FOREACH s IN ARRAY ARRAY[format('UPDATE emr.encounters SET answers = ''{}'' WHERE id = %L', visit2), format('UPDATE emr.encounters SET status = ''open'', signed_at = NULL, signed_by = NULL WHERE id = %L', visit2), format('DELETE FROM emr.encounters WHERE id = %L', visit2),
        format('DELETE FROM emr.diagnoses WHERE encounter_id = %L', visit2), format('UPDATE emr.diagnoses SET name = ''x'' WHERE encounter_id = %L', visit2), format('INSERT INTO emr.diagnoses (tenant_id, encounter_id, position, name) VALUES (%L, %L, 9, ''x'')', a, visit2)]
    LOOP PERFORM sys.t_fails(format('SELECT sys.t_direct(%L)', s), 'encounter_signed'); END LOOP;
    FOREACH s IN ARRAY ARRAY[format('UPDATE emr.prescriptions SET note = ''x'' WHERE id = %L', rx), format('DELETE FROM emr.prescription_items WHERE prescription_id = %L', rx), format('UPDATE emr.prescription_items SET quantity = 99 WHERE prescription_id = %L', rx)]
    LOOP PERFORM sys.t_fails(format('SELECT sys.t_direct(%L)', s), 'prescription_issued'); END LOOP;
    PERFORM app.addendum_add(visit2, 'Swab was negative');
    PERFORM app.letter_add(visit2, jsonb_build_object('kind', 'certificate', 'body', 'Unfit for work', 'firstDay', today, 'lastDay', today + 2));
    r := app.encounter_get(visit2);
    PERFORM sys.t_ok(r #>> '{addenda,0,body}' = 'Swab was negative' AND r #>> '{addenda,0,by}' = 'doc' AND r #>> '{letters,0,head,registrationNo}' = 'R1' AND r ->> 'status' = 'signed' AND r ->> 'writing' = 'false', 'the addendum has its author');
    PERFORM sys.t_fails(format('SELECT app.addendum_add(%L, ''x'')', visit), 'not_signed');
    PERFORM sys.t_ok(app.patient_timeline_get(p2) @> '[{"kind":"visit","title":"Acute pharyngitis"},{"kind":"prescription","title":"RX-00001"}]', 'both are in the timeline');

    -- ---- The pharmacist reads the prescription, not the note. Every opening is logged.
    PERFORM sys.t_as(a, pharm);
    n := sys.t_reads(p2, 'prescription');
    r := app.prescription_get(rx);
    PERFORM sys.t_ok(r #>> '{patient,allergies,0}' = 'Penicillin' AND r #>> '{head,practitioner}' = 'Dr doc' AND sys.t_reads(p2, 'prescription') = n + 1, 'the prescription as a document');
    PERFORM sys.t_ok(app.signature_get(d_prac) IS NULL, 'no signature yet');
    PERFORM sys.t_fails('SELECT app.my_signature_set(NULL)', 'permission_denied');
    PERFORM sys.t_as(a, doc);
    file := gen_random_uuid();
    PERFORM app.media_register(file, 'image/png', 100, sys.t_h('sig'));
    PERFORM app.my_signature_set(file);
    PERFORM sys.t_ok(app.signature_get(NULL) ->> 'id' = file::text AND (app.prescription_get(rx) #>> '{head,hasSignature}')::boolean, 'the signature');
    n := sys.t_reads(p2, 'visit');
    PERFORM app.encounter_get(visit2), app.patient_visits_get(p2);
    PERFORM sys.t_ok(sys.t_reads(p2, 'visit') = n + 2, 'reading a visit is logged');

    -- ---- Cancelling and expiry.
    PERFORM sys.t_fails(format('SELECT app.prescription_cancel(%L, '' '')', rx), 'invalid_input');
    PERFORM app.prescription_cancel(rx, 'Wrong strength');
    PERFORM sys.t_fails(format('SELECT app.prescription_cancel(%L, ''again'')', rx), 'status_changed');
    r := app.prescription_save(visit2, NULL, jsonb_build_object('items', jsonb_build_array(para))); -- after signing, by the same doctor
    r := app.prescription_issue((r ->> 'id')::uuid, (r ->> 'version')::int);
    PERFORM sys.t_expire((r ->> 'id')::uuid);
    PERFORM sys.t_ok(app.prescription_get((r ->> 'id')::uuid) ->> 'status' = 'expired', 'too old to hand out');
    PERFORM sys.t_as(a, doc2);
    PERFORM sys.t_fails(format('SELECT app.prescription_save(%L, NULL, ''{"items":[]}'')', visit2), 'visit_taken_over');

    -- ---- Report: a doctor sees their own, a manager all.
    PERFORM sys.t_ok(app.prescription_report_get(today, today, NULL, d_prac) ->> 'prescriptions' = '0', 'not those of a colleague');
    PERFORM sys.t_as(a, desk);
    PERFORM sys.t_fails(format('SELECT app.prescription_report_get(%L, %L, NULL, NULL)', today, today), 'permission_denied');
    PERFORM sys.t_as(a, mgr);
    r := app.prescription_report_get(today, today, ab, NULL);
    PERFORM sys.t_ok(r ->> 'prescriptions' = '1' AND r ->> 'cancelled' = '1' AND r #>> '{byMedicine,0,quantity}' = '10' AND r #>> '{byPractitioner,0,name}' = 'Dr doc' AND r::text NOT LIKE '%Noble%', 'the report: ' || r::text);
    PERFORM sys.t_fails(format('SELECT app.prescription_report_get(%L, %L, NULL, NULL)', today - 400, today), 'invalid_input');

    -- ---- C-6: a changed template is a new version; the old visit keeps its questions.
    PERFORM sys.t_fails(format('SELECT app.template_save(%L, 1, ''{"definition":{"sections":[]}}'')', tpl), 'permission_denied'); -- a branch manager
    PERFORM sys.t_as(a, ao);
    r := app.template_save(tpl, 1, '{"name":"General visit","definition":{"sections":[{"title":"Only","fields":[{"key":"only","label":"Only","type":"long"}]}]}}');
    PERFORM sys.t_ok(app.encounter_get(visit2) #>> '{template,number}' = '1' AND app.encounter_get(visit2) #>> '{template,definition,sections,0,title}' = 'Complaint' AND app.template_list() #>> '{0,number}' = '2', 'versions');
    r := app.template_save(tpl, (r ->> 'version')::int, '{"name":"My visit","definition":{"sections":[{"title":"Only","fields":[{"key":"only","label":"Only","type":"long"}]}]}}');
    PERFORM sys.t_ok(app.template_list() #>> '{0,number}' = '2' AND app.template_list() #>> '{0,name}' = 'My visit', 'a new name is no new version');
    PERFORM sys.t_fails('SELECT app.template_save(NULL, NULL, ''{"name":"my VISIT","definition":{"sections":[]}}'')', 'duplicate');
    PERFORM sys.t_fails('SELECT app.template_save(NULL, NULL, ''{"name":"Bad","definition":{}}'')', 'invalid_input');
    PERFORM sys.t_fails(format('SELECT app.template_save(%L, 1, ''{"name":"x","definition":{"sections":[]}}'')', tpl), 'version_conflict');

    -- ---- Items: own names first, linked to the list so that the check works.
    item := app.item_save(NULL, NULL, '{"kind":"medicine","name":"Amoxil","strength":"500 mg","form":"capsule","genericName":"Amoxicillin","medicineCode":"amoxicillin-500-mg-capsule","prescriptionOnly":true}') ->> 'id';
    PERFORM sys.t_fails('SELECT app.item_save(NULL, NULL, ''{"kind":"medicine","name":"AMOXIL","strength":"500 mg","form":"capsule","prescriptionOnly":true}'')', 'duplicate');
    PERFORM sys.t_fails('SELECT app.item_save(NULL, NULL, ''{"kind":"medicine","name":"x","medicineCode":"nope","prescriptionOnly":true}'')', 'invalid_input');
    PERFORM sys.t_fails(format('SELECT app.item_save(%L, 9, ''{"kind":"medicine","name":"x","prescriptionOnly":true}'')', item), 'version_conflict');
    PERFORM sys.t_as(a, doc);
    r := app.medicine_search('amox 500');
    PERFORM sys.t_ok(r #>> '{0,itemId}' = item::text AND r #>> '{0,name}' = 'Amoxil 500 mg capsule' AND r::text NOT LIKE '%"amoxicillin-500-mg-capsule", "name": "Amoxicillin 500%', 'the clinic''s own first, once: ' || r::text);
    PERFORM sys.t_ok(app.medicine_search('a') = '[]' AND app.icd10_search('j0') #>> '{0,code}' LIKE 'J0%' AND app.icd10_search('sinus acute') #>> '{0,code}' = 'J01', 'searching');
    PERFORM sys.t_fails('SELECT app.item_list('''', 0)', 'permission_denied');
    n := jsonb_array_length(app.rx_favourite_list());
    file := app.rx_favourite_save(amox || jsonb_build_object('itemId', item, 'overrideReason', 'x'));
    PERFORM sys.t_ok(app.rx_favourite_save(amox || jsonb_build_object('itemId', item)) = file, 'a favourite once');
    r := app.rx_favourite_list();
    PERFORM sys.t_ok(jsonb_array_length(r) = n + 1 AND NOT r #> '{0,line}' ? 'overrideReason', 'without the reason');
    PERFORM app.rx_favourite_remove(file);
    PERFORM sys.t_ok(jsonb_array_length(app.rx_favourite_list()) = n, 'removed');

    -- ---- C-12: afterwards, within the clinic's limit, with both times.
    PERFORM sys.t_fails(format('SELECT app.encounter_start(%L)', jsonb_build_object('patientId', p1, 'branchId', ab, 'day', today - 4, 'time', '10:00')), 'too_late');
    PERFORM sys.t_fails(format('SELECT app.encounter_start(%L)', jsonb_build_object('patientId', p1, 'branchId', ab, 'day', today + 1, 'time', '10:00')), 'in_future');
    visit := app.encounter_start(jsonb_build_object('patientId', p1, 'branchId', ab, 'day', today - 1, 'time', '10:00'));
    r := app.encounter_get(visit);
    PERFORM sys.t_ok((r ->> 'enteredLater')::boolean AND r #>> '{visit,day}' = (today - 1)::text AND r #>> '{entered,day}' = today::text, 'both times');
    PERFORM sys.t_fails(format('SELECT app.encounter_sign(%L, 1)', visit), 'visit_empty');
    PERFORM app.encounter_discard(visit);
    PERFORM sys.t_fails(format('SELECT app.encounter_get(%L)', visit), 'not_found');

    -- ---- The desk prepares a patient: it sees what was measured today, never what was written.
    PERFORM sys.t_as(a, desk);
    p3 := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', ab, 'fullName', 'Di Fourth', 'phone', '77777777')) ->> 'id';
    ticket := app.walk_in_create(gen_random_uuid(), jsonb_build_object('branchId', ab, 'patientId', p3, 'note', 'Cough')) ->> 'id';
    PERFORM sys.t_ok(app.preparation_get(ticket) = '{"reason":"Cough","noKnownAllergies":false,"allergies":[],"vitals":[]}', 'nothing asked yet');
    PERFORM sys.t_fails(format('SELECT app.preparation_save(%L, ''{"reason":"x","vitals":{"pulse":900}}'')', ticket), 'invalid_input');
    PERFORM app.preparation_save(ticket, '{"reason":"Cough for a week","allergies":[{"name":"Latex","severity":"severe"},{"name":"latex","severity":"unknown"}],"noKnownAllergies":null,"vitals":{"systolic":130,"diastolic":85}}');
    r := app.preparation_get(ticket);
    PERFORM sys.t_ok(r ->> 'reason' = 'Cough for a week' AND jsonb_array_length(r -> 'allergies') = 1 AND r #>> '{allergies,0,severity}' = 'severe' AND r #>> '{vitals,0,systolic}' = '130' AND (r #>> '{vitals,0,mine}')::boolean, 'prepared: ' || r::text);
    PERFORM sys.t_ok((app.queue_get(ab) #> '{tickets}') @> jsonb_build_array(jsonb_build_object('id', ticket, 'measured', true, 'note', 'Cough for a week')), 'the queue says so');
    PERFORM sys.t_fails(format('SELECT app.preparation_save(%L, ''{"noKnownAllergies":true}'')', ticket), 'has_allergies');
    PERFORM sys.t_fails(format('SELECT app.patient_visits_get(%L)', p3), 'permission_denied');
    PERFORM sys.t_as(a, pharm);
    PERFORM sys.t_fails(format('SELECT app.preparation_get(%L)', ticket), 'permission_denied');
    PERFORM sys.t_fails(format('SELECT app.preparation_save(%L, ''{}'')', ticket), 'permission_denied');
    PERFORM sys.t_as(a, doc);
    PERFORM sys.t_ok(app.my_work_get(ab) -> 'later' = '[]', 'nobody else is booked');
    visit := app.encounter_start(jsonb_build_object('ticketId', ticket));
    r := app.encounter_get(visit);
    PERFORM sys.t_ok(r ->> 'reason' = 'Cough for a week' AND r #>> '{vitals,0,systolic}' = '130', 'the doctor has it in the visit');
    PERFORM app.queue_update(ticket, 'done', NULL);
    PERFORM sys.t_fails(format('SELECT app.preparation_save(%L, ''{}'')', ticket), 'status_changed');

    -- ---- Vitals: by the one who measured or a doctor.
    vit := app.vitals_save(p1, ab, '{"pulse":80}');
    PERFORM sys.t_as(a, nurse);
    PERFORM sys.t_fails(format('SELECT app.vitals_void(%L)', vit), 'permission_denied');
    PERFORM sys.t_as(a, doc);
    PERFORM app.vitals_void(vit);
    PERFORM sys.t_ok(app.patient_visits_get(p1) -> 'vitals' = '[]', 'a mistake is no longer shown');

    -- ---- C-8: a merge moves signed visits too, and gives them back.
    PERFORM sys.t_as(a, ao);
    PERFORM app.patient_merge(p2, p1);
    r := app.patient_visits_get(p1);
    PERFORM sys.t_ok(r -> 'visits' @> jsonb_build_array(jsonb_build_object('id', visit2)) AND jsonb_array_length(r -> 'vitals') = 1 AND jsonb_array_length(r -> 'prescriptions') = 2, 'moved: ' || r::text);
    PERFORM app.patient_unmerge(p2);
    r := app.patient_visits_get(p2);
    PERFORM sys.t_ok(jsonb_array_length(r -> 'visits') = 1 AND jsonb_array_length(r -> 'vitals') = 1 AND jsonb_array_length(r -> 'prescriptions') = 2 AND jsonb_array_length(app.patient_visits_get(p1) -> 'prescriptions') = 0, 'and back');

    -- ---- C-11: a restricted record, also for a colleague and by the visit's own id.
    PERFORM app.patient_restrict(p2, (app.patient_get(p2) ->> 'version')::int, true, ARRAY[doc2]);
    PERFORM sys.t_as(a, doc);
    FOREACH s IN ARRAY ARRAY[format('app.encounter_get(%L)', visit2), format('app.patient_visits_get(%L)', p2), format('app.prescription_get(%L)', rx), format('app.addendum_add(%L, ''x'')', visit2), format('app.vitals_save(%L, %L, ''{"pulse":70}'')', p2, ab)]
    LOOP PERFORM sys.t_fails('SELECT ' || s, 'record_restricted'); END LOOP;
    PERFORM sys.t_as(a, doc2);
    PERFORM sys.t_ok(app.encounter_get(visit2) ->> 'id' = visit2::text, 'a named person opens it');

    -- ---- Without the module: nothing.
    PERFORM sys.t_feature(a, false);
    PERFORM sys.t_fails(format('SELECT app.encounter_get(%L)', visit2), 'feature_disabled');
    PERFORM sys.t_fails(format('SELECT app.prescription_get(%L)', rx), 'feature_disabled');

    RAISE NOTICE 'ALL CHECKS PASSED';
END $$;
ROLLBACK;
