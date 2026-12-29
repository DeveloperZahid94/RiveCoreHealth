-- =============================================================================
-- Patients and files: each function with another clinic's ids and with a forged context (T-6),
-- then the rules: what each role sees, restricted records, duplicates, merge and its undoing,
-- storage limit, access log. Rolls back.
-- =============================================================================
BEGIN;
INSERT INTO core.platform_admins (id, email, full_name, role, status) VALUES ('00000000-0000-7000-8000-0000000000e1', 'root@t005.test', 'Root', 'super_admin', 'active');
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
CREATE FUNCTION sys.t_opened(p_patient uuid, p_purpose text) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$ SELECT count(*) FROM core.access_log WHERE patient_id = p_patient AND purpose = p_purpose $$;
CREATE FUNCTION sys.t_status(p_tenant uuid, p_status text, p_mb int) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ UPDATE core.tenants SET status = p_status, max_storage_mb = p_mb WHERE id = p_tenant $$;
CREATE FUNCTION sys.t_fields(p_patient uuid) RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$ SELECT changes -> 'fields' FROM core.audit_log WHERE entity_id = p_patient AND action = 'patient.updated' ORDER BY id DESC LIMIT 1 $$;
-- An uploaded file, as the API registers it.
CREATE FUNCTION sys.t_file(p_mime text DEFAULT 'image/png') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid := gen_random_uuid(); BEGIN PERFORM app.media_register(v, p_mime, 1000, sha256('x')); RETURN v; END $$;

SET LOCAL ROLE rivecore_app;
DO $$
DECLARE
    base jsonb := '{"categories":["general_practice"],"planCode":"clinic","currency":"USD","theme":"teal","trialDays":14,"branchName":"Main","timezone":"UTC","ownerName":"Owner"}';
    a uuid; b uuid; ao uuid; bo uuid; ab uuid; bb uuid; doc uuid; desk uuid; r jsonb; s text; f text; v int;
    pat jsonb := '{"fullName":"Maria Lopez","sex":"female","birthDate":"1990-05-01","phone":"+1 555 010 2030","email":"Maria@Example.test"}';
    allergy jsonb := '{"kind":"allergy","name":"Penicillin","detail":"Rash","severity":"severe"}';
    p1 uuid; p2 uuid; p3 uuid; bp uuid; b_file uuid; b_doc uuid; b_con uuid; b_item uuid; file uuid; item uuid; letter uuid; form uuid; con uuid;
BEGIN
    PERFORM set_config('app.platform_admin_id', '00000000-0000-7000-8000-0000000000e1', true);
    a := plat.tenant_create(base || '{"name":"Alpha","slug":"t005-alpha","ownerEmail":"a@t005.test"}', sys.t_h('a')) ->> 'id';
    b := plat.tenant_create(base || '{"name":"Beta","slug":"t005-beta","ownerEmail":"b@t005.test"}', sys.t_h('b')) ->> 'id';
    ao := plat.tenant_get(a) -> 'owners' -> 0 ->> 'id'; bo := plat.tenant_get(b) -> 'owners' -> 0 ->> 'id';
    PERFORM sys.t_join(ao), sys.t_join(bo);
    PERFORM set_config('app.platform_admin_id', '', true);

    -- ---- Clinic B: the target. Its owner also treats patients.
    PERFORM sys.t_as(b, bo);
    PERFORM app.staff_save(bo, 2, '{"fullName":"Bo","roles":["owner","doctor"],"branchIds":[]}', NULL);
    bb := app.branch_list() -> 0 ->> 'id';
    bp := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', bb, 'identifiers', '[{"kind":"passport","value":"B-77"}]'::jsonb)) ->> 'id';
    b_item := app.health_item_save(bp, NULL, NULL, allergy) ->> 'id';
    b_doc := app.document_add(bp, jsonb_build_object('fileId', sys.t_file(), 'category', 'consent', 'title', 'Form', 'dated', '2026-01-01'));
    b_con := app.consent_record(bp, '{"kind":"treatment","givenOn":"2026-01-01"}');
    b_file := sys.t_file();

    -- ---- Clinic A with B's ids: not found, every time.
    PERFORM sys.t_as(a, ao);
    ab := app.branch_list() -> 0 ->> 'id';
    PERFORM app.staff_save(ao, 2, '{"fullName":"Olive","roles":["owner","doctor"],"branchIds":[]}', NULL);
    p1 := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', ab)) ->> 'id';
    FOREACH s IN ARRAY ARRAY[
        format('app.patient_get(%L)', bp), format('app.patient_save(%L, 1, %L)', bp, pat), format('app.patient_save(NULL, NULL, %L)', pat || jsonb_build_object('branchId', bb, 'duplicateOk', true)),
        format('app.patient_timeline_get(%L)', bp), format('app.patient_photo_get(%L)', bp), format('app.patient_photo_set(%L, NULL)', bp), format('app.patient_photo_set(%L, %L)', p1, b_file),
        format('app.logo_set(%L)', b_file), format('app.health_item_save(%L, NULL, NULL, %L)', bp, allergy), format('app.health_item_save(%L, %L, 1, %L)', p1, b_item, allergy),
        format('app.no_known_allergies_set(%L, true)', bp), format('app.document_list(%L)', bp), format('app.document_open(%L)', b_doc), format('app.document_archive(%L)', b_doc),
        format('app.document_add(%L, ''{}'')', bp), format('app.document_add(%L, %L)', p1, jsonb_build_object('fileId', b_file, 'category', 'other', 'title', 'x', 'dated', '2026-01-01')),
        format('app.consent_record(%L, ''{"kind":"treatment","givenOn":"2026-01-01"}'')', bp), format('app.consent_withdraw(%L)', b_con),
        format('app.consent_record(%L, %L)', p1, jsonb_build_object('kind', 'treatment', 'givenOn', '2026-01-01', 'documentId', b_doc)),
        format('app.patient_restrict(%L, 1, true, ''{}'')', bp), format('app.patient_restrict(%L, 1, true, ARRAY[%L]::uuid[])', p1, bo),
        format('app.patient_merge(%L, %L)', bp, p1), format('app.patient_merge(%L, %L)', p1, bp), format('app.patient_unmerge(%L)', bp)]
    LOOP PERFORM sys.t_fails('SELECT ' || s, 'not_found'); END LOOP;
    PERFORM sys.t_ok(jsonb_array_length((app.patient_search('', 0) -> 'rows')) = 1 AND jsonb_array_length((app.patient_search('maria', 0) -> 'rows')) = 1 AND (app.patient_search('B-77', 0) -> 'rows') = '[]', 'search stays in the clinic');
    PERFORM sys.t_ok(jsonb_array_length(app.patient_duplicates_find(pat)) = 1, 'so do duplicates');
    PERFORM sys.t_ok(app.logo_get() IS NULL, 'logo_get');

    -- ---- A's user in B's clinic, then nobody at all.
    FOR f IN SELECT unnest(ARRAY['app.patient_search('''', 0)', format('app.patient_duplicates_find(%L)', pat), format('app.patient_get(%L)', bp), format('app.document_list(%L)', bp), format('app.document_open(%L)', b_doc),
        format('app.patient_timeline_get(%L)', bp), format('app.patient_photo_get(%L)', bp), 'app.logo_get()', 'app.media_register(gen_random_uuid(), ''image/png'', 1, sha256(''x''))', 'app.media_allowed()',
        format('app.health_item_save(%L, NULL, NULL, %L)', bp, allergy), format('app.document_archive(%L)', b_doc), format('app.consent_withdraw(%L)', b_con)])
    LOOP
        FOR s IN SELECT unnest(ARRAY[b::text, '']) LOOP
            PERFORM set_config('app.tenant_id', s, true);
            BEGIN EXECUTE 'SELECT ' || f; RAISE EXCEPTION 'FAIL: % answered in a forged context', f;
            EXCEPTION WHEN SQLSTATE 'RC401' OR SQLSTATE 'RC403' THEN NULL; END;
        END LOOP;
    END LOOP;
    PERFORM sys.t_as(a, ao);

    -- ---- Registering: number, duplicates, versions, identity numbers.
    r := app.patient_get(p1);
    PERFORM sys.t_ok(r ->> 'email' = 'maria@example.test' AND r ->> 'mrn' ~ '00001$' AND r ->> 'branch' = 'Main', 'registered: ' || r::text);
    PERFORM sys.t_fails(format('SELECT app.patient_save(NULL, NULL, %L)', pat || jsonb_build_object('branchId', ab, 'phone', '0999 999')), 'possible_duplicate'); -- name and birthday
    PERFORM sys.t_fails(format('SELECT app.patient_save(NULL, NULL, %L)', pat || jsonb_build_object('branchId', ab, 'fullName', 'Son', 'phone', '(0) 555-010-2030')), 'possible_duplicate'); -- phone, written differently
    PERFORM sys.t_fails(format('SELECT app.patient_save(NULL, NULL, %L)', pat || jsonb_build_object('branchId', ab, 'birthDate', current_date + 5)), 'invalid_input');
    p2 := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', ab, 'fullName', 'M. López', 'duplicateOk', true, 'identifiers', '[{"kind":"passport","value":"X-1"}]'::jsonb)) ->> 'id';
    PERFORM sys.t_ok(app.patient_get(p2) ->> 'mrn' ~ '00002$', 'refused registrations leave no gap');
    PERFORM sys.t_fails(format('SELECT app.patient_save(%L, 1, %L)', p1, pat || '{"identifiers":[{"kind":"passport","value":"x-1"}]}'), 'identifier_taken');
    v := app.patient_save(p1, 1, pat || '{"address":"1 Main St","contacts":[{"fullName":"Ana","relation":"Mother","phone":"5","guardian":true}]}') ->> 'version';
    PERFORM sys.t_ok(sys.t_fields(p1) = '["address"]', 'the audit names fields, not values');
    PERFORM sys.t_fails(format('SELECT app.patient_save(%L, 1, %L)', p1, pat), 'version_conflict');
    PERFORM sys.t_ok(app.patient_get(p1) #>> '{contacts,0,guardian}' = 'true', 'contacts');

    -- ---- Searching.
    FOREACH s IN ARRAY ARRAY['lopez mar', 'MARIA', '0102030', (app.patient_get(p1) ->> 'mrn'), '1'] LOOP
        PERFORM sys.t_ok((app.patient_search(s, 0) -> 'rows') @> jsonb_build_array(jsonb_build_object('id', p1)), 'search ' || s);
    END LOOP;
    PERFORM sys.t_ok(app.patient_search('', 1) #>> '{rows,0,id}' = app.patient_search('', 0) #>> '{rows,1,id}' AND app.patient_search('', 1) -> 'total' = app.patient_search('', 0) -> 'total'
                     AND app.patient_search('maria', 25) = jsonb_build_object('rows', '[]'::jsonb, 'total', app.patient_search('maria', 0) -> 'total'), 'pages: the next one goes on, the number stays');
    PERFORM sys.t_ok((app.patient_search('x-1', 0) -> 'rows') #>> '{0,id}' = p2::text AND (app.patient_search('%', 0) -> 'rows') = '[]' AND (app.patient_search('lopez peter', 0) -> 'rows') = '[]', 'search: exact number, no wildcards');

    -- ---- Colleagues.
    doc := app.staff_save(NULL, NULL, jsonb_build_object('email', 'doc@t005.test', 'fullName', 'Doc', 'roles', '["doctor"]'::jsonb, 'branchIds', jsonb_build_array(ab)), sys.t_h('d')) ->> 'id';
    desk := app.staff_save(NULL, NULL, jsonb_build_object('email', 'desk@t005.test', 'fullName', 'Desk', 'roles', '["receptionist"]'::jsonb, 'branchIds', jsonb_build_array(ab)), sys.t_h('k')) ->> 'id';
    PERFORM sys.t_join(doc), sys.t_join(desk);

    -- ---- Medical background: "none" and an allergy exclude each other.
    PERFORM sys.t_as(a, doc);
    PERFORM app.no_known_allergies_set(p1, true);
    item := app.health_item_save(p1, NULL, NULL, allergy) ->> 'id';
    PERFORM sys.t_ok(app.patient_get(p1) ->> 'noKnownAllergies' = 'false', 'an allergy ends "none known"');
    PERFORM sys.t_fails(format('SELECT app.no_known_allergies_set(%L, true)', p1), 'has_allergies');
    PERFORM app.health_item_save(p1, NULL, NULL, '{"kind":"condition","name":"Diabetes"}'), app.health_item_save(p1, NULL, NULL, '{"kind":"alert","name":"Hard of hearing"}');
    PERFORM sys.t_fails(format('SELECT app.health_item_save(%L, %L, 9, %L)', p1, item, allergy), 'version_conflict');
    letter := app.document_add(p1, jsonb_build_object('fileId', sys.t_file('application/pdf'), 'category', 'lab_result', 'title', 'HbA1c', 'dated', '2026-02-01'));

    -- ---- Reception: banner, profile, administrative papers. Nothing clinical (C-10).
    PERFORM sys.t_as(a, desk);
    r := app.patient_get(p1);
    PERFORM sys.t_ok(r ->> 'clinical' = 'false' AND jsonb_array_length(r -> 'health') = 2 AND r::text !~ 'Diabetes' AND r::text ~ 'Penicillin' AND r -> 'restrictedTo' = 'null', 'reception: allergies and alerts only');
    PERFORM sys.t_ok(app.document_list(p1) = '[]' AND app.patient_timeline_get(p1)::text !~ 'HbA1c', 'no clinical documents');
    PERFORM sys.t_fails(format('SELECT app.document_open(%L)', letter), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.document_archive(%L)', letter), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.health_item_save(%L, NULL, NULL, %L)', p1, allergy), 'permission_denied');
    PERFORM sys.t_fails(format('SELECT app.health_item_save(%L, %L, 1, %L)', p1, item, allergy || '{"kind":"alert"}'), 'permission_denied'); -- the stored kind counts
    PERFORM sys.t_fails(format('SELECT app.no_known_allergies_set(%L, true)', p2), 'permission_denied');
    PERFORM sys.t_fails(format('SELECT app.patient_merge(%L, %L)', p2, p1), 'permission_denied');
    PERFORM sys.t_fails('SELECT app.logo_set(NULL)', 'permission_denied');
    PERFORM app.health_item_save(p1, NULL, NULL, '{"kind":"alert","name":"Needs a wheelchair"}');
    file := sys.t_file();
    form := app.document_add(p1, jsonb_build_object('fileId', file, 'category', 'consent', 'title', 'Signed form', 'dated', '2026-03-01'));
    PERFORM sys.t_fails(format('SELECT app.document_add(%L, %L)', p2, jsonb_build_object('fileId', file, 'category', 'other', 'title', 'Again', 'dated', '2026-03-01')), 'not_found'); -- a file is used once
    PERFORM sys.t_ok(app.document_open(form) ->> 'id' = file::text AND sys.t_opened(p1, 'document') = 1 AND sys.t_opened(p1, 'record') >= 3, 'openings are logged');
    con := app.consent_record(p1, jsonb_build_object('kind', 'treatment', 'givenOn', '2026-03-01', 'documentId', form));
    PERFORM sys.t_fails(format('SELECT app.consent_record(%L, ''{"kind":"treatment","givenOn":"2026-03-01"}'')', p1), 'duplicate');
    PERFORM sys.t_fails(format('SELECT app.consent_record(%L, %L)', p2, jsonb_build_object('kind', 'treatment', 'givenOn', '2026-03-01', 'documentId', form)), 'not_found'); -- another patient's form
    PERFORM app.consent_withdraw(con);
    PERFORM sys.t_fails(format('SELECT app.consent_withdraw(%L)', con), 'not_found');
    PERFORM sys.t_ok(app.patient_get(p1) #>> '{consents,0,withdrawnAt}' IS NOT NULL, 'withdrawn, still on record');
    PERFORM app.document_archive(form);
    PERFORM sys.t_ok(app.document_list(p1) = '[]', 'archived');
    PERFORM sys.t_fails(format('SELECT app.patient_photo_set(%L, %L)', p1, sys.t_file('application/pdf')), 'not_found'); -- not a picture
    file := sys.t_file();
    PERFORM sys.t_as(a, doc);
    PERFORM sys.t_fails(format('SELECT app.patient_photo_set(%L, %L)', p1, file), 'not_found'); -- somebody else's upload
    PERFORM sys.t_as(a, desk);
    PERFORM app.patient_photo_set(p1, file);
    PERFORM sys.t_ok(app.patient_photo_get(p1) ->> 'id' = file::text, 'photo');

    -- ---- Restricted: a name and a number to everyone but its staff and the owner (C-11).
    PERFORM sys.t_fails(format('SELECT app.patient_restrict(%L, 1, true, ''{}'')', p2), 'permission_denied');
    PERFORM sys.t_as(a, ao);
    v := app.patient_get(p2) ->> 'version';
    PERFORM app.patient_restrict(p2, v, true, ARRAY[doc]);
    PERFORM sys.t_ok(app.patient_get(p2) -> 'restrictedTo' = jsonb_build_array(doc), 'the owner sees who may');
    PERFORM sys.t_as(a, doc); v := sys.t_opened(p2, 'record');
    PERFORM app.patient_timeline_get(p2); PERFORM app.document_list(p2);
    PERFORM sys.t_ok(sys.t_opened(p2, 'record') = v + 1, 'also the parts of the page leave a trace, once');
    PERFORM app.patient_get(p2);
    PERFORM sys.t_as(a, desk);
    r := (app.patient_search('M. L', 0) -> 'rows') -> 0;
    PERFORM sys.t_ok(r ->> 'restricted' = 'true' AND r ->> 'phone' IS NULL AND r ->> 'birthDate' IS NULL AND (app.patient_search('x-1', 0) -> 'rows') = '[]', 'a restricted patient in a list: ' || r::text);
    PERFORM sys.t_ok(NOT (app.patient_search('0102030', 0) -> 'rows') @> jsonb_build_array(jsonb_build_object('id', p2)), 'not found by phone');
    PERFORM sys.t_ok(NOT app.patient_duplicates_find(pat || '{"fullName":"Nobody","birthDate":"2001-01-01"}') @> jsonb_build_array(jsonb_build_object('id', p2)), 'nor as a possible duplicate');
    FOREACH s IN ARRAY ARRAY[format('app.patient_get(%L)', p2), format('app.document_list(%L)', p2), format('app.patient_timeline_get(%L)', p2), format('app.patient_photo_get(%L)', p2),
        format('app.patient_save(%L, 1, %L)', p2, pat), format('app.document_add(%L, ''{}'')', p2)]
    LOOP PERFORM sys.t_fails('SELECT ' || s, 'record_restricted'); END LOOP;

    -- ---- Merging, and taking it back (C-8).
    PERFORM sys.t_as(a, ao);
    PERFORM sys.t_fails(format('SELECT app.patient_merge(%L, %L)', p1, p2), 'record_restricted');
    PERFORM app.patient_restrict(p2, (app.patient_get(p2) ->> 'version')::int, false, '{}');
    PERFORM app.no_known_allergies_set(p2, true);
    PERFORM app.patient_merge(p1, p2);
    r := app.patient_get(p2);
    PERFORM sys.t_ok(r ->> 'noKnownAllergies' = 'false' AND jsonb_array_length(r -> 'health') = 4 AND jsonb_array_length(app.document_list(p2)) = 1 AND jsonb_array_length(r -> 'consents') = 1, 'everything moved');
    PERFORM sys.t_ok(app.patient_get(p1) #>> '{mergedInto,id}' = p2::text, 'the old record leads to the new one');
    r := (app.patient_search(app.patient_get(p1) ->> 'mrn', 0) -> 'rows');
    PERFORM sys.t_ok(jsonb_array_length(r) = 1 AND r #>> '{0,id}' = p2::text, 'the old number finds the new record');
    PERFORM sys.t_fails(format('SELECT app.patient_save(%L, 9, %L)', p1, pat), 'patient_merged');
    p3 := app.patient_save(NULL, NULL, pat || jsonb_build_object('branchId', ab, 'fullName', 'Third', 'phone', '777 7777')) ->> 'id';
    PERFORM sys.t_fails(format('SELECT app.patient_merge(%L, %L)', p2, p3), 'merge_direction');
    PERFORM sys.t_fails(format('SELECT app.patient_merge(%L, %L)', p3, p1), 'patient_merged');
    -- Restricting the record covers the one merged into it.
    PERFORM app.patient_restrict(p2, (app.patient_get(p2) ->> 'version')::int, true, ARRAY[doc]);
    PERFORM sys.t_as(a, desk);
    PERFORM sys.t_fails(format('SELECT app.patient_get(%L)', p1), 'record_restricted');
    PERFORM sys.t_as(a, doc); PERFORM app.patient_get(p1);
    PERFORM sys.t_as(a, ao);
    PERFORM app.patient_restrict(p2, (app.patient_get(p2) ->> 'version')::int, false, '{}');
    PERFORM app.health_item_save(p2, NULL, NULL, '{"kind":"condition","name":"Asthma"}');
    PERFORM app.patient_unmerge(p1);
    PERFORM sys.t_ok(jsonb_array_length(app.patient_get(p1) -> 'health') = 4 AND jsonb_array_length(app.patient_get(p2) -> 'health') = 1 AND jsonb_array_length(app.document_list(p1)) = 1, 'what was moved went back, what came later stayed');
    PERFORM sys.t_fails(format('SELECT app.patient_unmerge(%L)', p1), 'not_found');
    PERFORM app.patient_merge(p1, p2); -- and once more

    -- ---- Logo, storage limit, read-only clinic.
    PERFORM app.logo_set(sys.t_file());
    PERFORM sys.t_ok(app.logo_get() ->> 'mime' = 'image/png', 'logo');
    PERFORM sys.t_status(a, 'active', 1);
    PERFORM sys.t_fails('SELECT app.media_register(gen_random_uuid(), ''image/png'', 1048000, sha256(''x''))', 'plan_limit');
    PERFORM sys.t_status(a, 'read_only', 1);
    PERFORM app.patient_get(p2), app.document_open(letter);
    PERFORM sys.t_fails(format('SELECT app.patient_save(%L, 1, %L)', p2, pat), 'tenant_read_only');
    RAISE NOTICE 'ALL CHECKS PASSED';
END $$;
ROLLBACK;
