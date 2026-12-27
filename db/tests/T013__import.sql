-- =============================================================================
-- Bringing a clinic in: isolation (T-6), then the rules of docs 10.6. Rolls back.
-- =============================================================================
BEGIN;
INSERT INTO core.platform_admins (id, email, full_name, role, status) VALUES ('00000000-0000-7000-8000-00000000013a', 'root@t013.test', 'Root', 'super_admin', 'active');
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
CREATE FUNCTION sys.t_is(p_got text, p_want text, p_what text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL: %: got %, expected %', p_what, p_got, p_want; END IF; END $$;
CREATE FUNCTION sys.t_as(p_tenant uuid, p_user uuid) RETURNS void LANGUAGE sql AS $$ SELECT set_config('app.tenant_id', p_tenant::text, true), set_config('app.user_id', p_user::text, true) $$;
CREATE FUNCTION sys.t_join(p_user uuid) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ UPDATE core.users SET status = 'active' WHERE id = p_user $$;
CREATE FUNCTION sys.t_one(p_sql text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE v text; BEGIN EXECUTE p_sql INTO v; RETURN v; END $$;
CREATE FUNCTION sys.t_rows(VARIADIC p jsonb[]) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_agg(jsonb_build_object('n', n + 1, 'x', x) ORDER BY n) FROM unnest(p) WITH ORDINALITY u (x, n) $$;
-- "row:code row:code" of the problems.
CREATE FUNCTION sys.t_problems(r jsonb) RETURNS text LANGUAGE sql AS $$ SELECT coalesce(string_agg((x ->> 'row') || ':' || (x ->> 'code'), ' ' ORDER BY (x ->> 'row')::int), '') FROM jsonb_array_elements(r -> 'problems') x $$;

SET LOCAL ROLE rivecore_app;
DO $$
DECLARE
    base jsonb := '{"categories":["general_practice"],"planCode":"multi_branch","currency":"USD","theme":"teal","trialDays":14,"branchName":"Main","timezone":"UTC","ownerName":"Owner"}';
    a uuid; b uuid; ao uuid; bo uuid; ab uuid; bb uuid; desk uuid; loc uuid; b_loc uuid; r jsonb; f jsonb; k uuid := gen_random_uuid(); pats uuid; stk uuid; bal uuid; itm uuid; oth uuid; v uuid; d date := (now() AT TIME ZONE 'UTC')::date;
    maria jsonb := '{"mrn":"P-00040","fullName":"Maria Lopez","sex":"female","birthDate":"1990-05-01","phone":"+1 555 010 2030","identifiers":[{"kind":"national_id","value":"N1"}],"contacts":[{"fullName":"Jo","relation":"Son","phone":null,"guardian":false}]}';
    omar  jsonb := '{"mrn":null,"fullName":"Omar Hassan","sex":"male","birthDate":"1958-11-23","phone":"+1 555 010 2030"}';
BEGIN
    PERFORM set_config('app.platform_admin_id', '00000000-0000-7000-8000-00000000013a', true);
    a := plat.tenant_create(base || '{"name":"Alpha","slug":"t013-alpha","ownerEmail":"a@t013.test"}', sha256('a')) ->> 'id';
    b := plat.tenant_create(base || '{"name":"Beta","slug":"t013-beta","ownerEmail":"b@t013.test"}', sha256('b')) ->> 'id';
    ao := plat.tenant_get(a) -> 'owners' -> 0 ->> 'id'; bo := plat.tenant_get(b) -> 'owners' -> 0 ->> 'id';
    PERFORM sys.t_join(ao), sys.t_join(bo);
    PERFORM set_config('app.platform_admin_id', '', true);
    PERFORM sys.t_as(b, bo);
    bb := app.branch_list() -> 0 ->> 'id'; b_loc := app.inventory_options_get() #>> '{locations,0,id}';
    oth := app.import_run('patients', bb, 'b.csv', sys.t_rows(maria), false, gen_random_uuid()) ->> 'id';
    PERFORM sys.t_as(a, ao);
    ab := app.branch_list() -> 0 ->> 'id'; loc := app.inventory_options_get() #>> '{locations,0,id}';
    desk := app.staff_save(NULL, NULL, jsonb_build_object('fullName', 'Desk', 'email', 'desk@a.t013.test', 'roles', '["receptionist"]'::jsonb, 'branchIds', jsonb_build_array(ab)), sha256('desk')) ->> 'id';
    PERFORM sys.t_join(desk);

    -- ---- Isolation: another clinic's places and files; a forged clinic; people who may not.
    PERFORM sys.t_fails(format('SELECT app.import_run(%L, %L, %L, %L, false, NULL)', 'patients', bb, 'x', sys.t_rows(omar)), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.import_run(%L, %L, %L, %L, false, NULL)', 'stock', b_loc, 'x', sys.t_rows('{"item":"x","quantity":"1"}')), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.import_undo(%L)', oth), 'not_found');
    PERFORM sys.t_is(app.import_list()::text, '[]', 'files of another clinic');
    PERFORM sys.t_as(b, ao);
    PERFORM sys.t_fails('SELECT app.import_list()', 'permission_denied');
    PERFORM sys.t_fails(format('SELECT app.import_run(%L, %L, %L, %L, false, NULL)', 'patients', bb, 'x', sys.t_rows(omar)), 'permission_denied');
    PERFORM sys.t_fails(format('SELECT app.import_undo(%L)', oth), 'permission_denied');
    PERFORM sys.t_as(a, desk);
    PERFORM sys.t_fails(format('SELECT app.import_run(%L, %L, %L, %L, false, NULL)', 'patients', ab, 'x', sys.t_rows(omar)), 'permission_denied');
    PERFORM sys.t_fails('SELECT app.import_list()', 'permission_denied');
    PERFORM sys.t_as(a, ao);

    -- ---- Patients: a review leaves nothing behind, not even a used number.
    f := sys.t_rows(maria, omar, maria || '{"mrn":"P-00041"}', omar || '{"mrn":"P-00040","fullName":"Someone Else"}', omar || '{"fullName":"No Phone","phone":"1"}', omar || '{"fullName":"Bad Day","birthDate":"1990-02-31"}');
    r := app.import_run('patients', ab, 'patients.csv', f, false, NULL);
    PERFORM sys.t_is(r ->> 'ready', '2', 'ready'); PERFORM sys.t_is(r ->> 'id', NULL, 'a review is no import');
    PERFORM sys.t_is(sys.t_problems(r), '4:possible_duplicate 5:number_taken 6:invalid_input 7:invalid_input', 'problems by row');
    PERFORM sys.t_is(sys.t_one(format('SELECT count(*) FROM patient.patients WHERE tenant_id = %L', a)), '0', 'review wrote patients');
    PERFORM sys.t_is(sys.t_one(format('SELECT next_value FROM core.number_sequences WHERE kind = ''patient'' AND tenant_id = %L', a)), '1', 'review used numbers');
    PERFORM sys.t_is(sys.t_one(format('SELECT count(*) FROM core.audit_log WHERE action IN (''patient.registered'', ''import.done'') AND tenant_id = %L', a)), '0', 'review in the log');
    r := app.import_run('patients', ab, 'patients.csv', f, false, k);
    pats := r ->> 'id';
    PERFORM sys.t_is(app.import_run('patients', ab, 'patients.csv', f, false, k) ->> 'id', pats::text, 'the same click twice');
    PERFORM sys.t_is(sys.t_one(format('SELECT string_agg(mrn || '' '' || full_name, '','' ORDER BY mrn) FROM patient.patients WHERE tenant_id = %L', a)), 'P-00040 Maria Lopez,P-00042 Omar Hassan', 'own numbers are kept and the series goes on after them');
    PERFORM sys.t_is(app.import_run('patients', ab, 'again.csv', sys.t_rows(maria || '{"mrn":null}'), true, NULL) ->> 'ready', '0', 'the identity number is still taken');
    PERFORM sys.t_fails(format('SELECT app.import_run(%L, %L, %L, %L, false, %L)', 'patients', ab, 'x', sys.t_rows(maria), gen_random_uuid()), 'nothing_to_import');

    -- ---- Services, suppliers, items.
    r := app.import_run('services', NULL, 's.csv', sys.t_rows('{"name":"Imported check","category":"General","durationMin":20,"price":"50","portalBookable":false}', '{"name":"With tax","category":"General","durationMin":20,"portalBookable":false,"tax":"No such tax"}'), false, gen_random_uuid());
    PERFORM sys.t_is(sys.t_problems(r), '3:tax_unknown', 'unknown tax');
    PERFORM sys.t_is(app.import_undo((r ->> 'id')::uuid)::text, '{"kept": 0, "undone": 1}', 'service undone');
    PERFORM sys.t_is(app.import_run('suppliers', NULL, 'u.csv', sys.t_rows('{"name":"Med Supply"}', '{"name":"med supply"}'), false, gen_random_uuid()) ->> 'ready', '1', 'a supplier twice in one file');
    r := app.import_run('items', NULL, 'i.csv', sys.t_rows('{"kind":"medicine","name":"Amoxil","genericName":"Amoxicillin","strength":"500mg","form":"Capsule","unit":"capsule","barcode":"111","price":"0.50"}', '{"kind":"consumable","name":"Gauze"}', '{"kind":"consumable","name":"Gauze","strength":"big"}'), false, gen_random_uuid());
    itm := r ->> 'id';
    PERFORM sys.t_is(r ->> 'ready', '3', 'items'); PERFORM sys.t_is(sys.t_one(format('SELECT medicine_code || prescription_only FROM inv.items WHERE tenant_id = %L AND name = ''Amoxil''', a)), 'amoxicillin-500-mg-capsuletrue', 'linked to the platform''s list');

    -- ---- Opening stock: one delivery; the ledger starts clean.
    f := sys.t_rows(jsonb_build_object('item', '111', 'number', 'A1', 'expiresOn', d + 300, 'quantity', '100', 'unitCost', '0.105'), jsonb_build_object('item', 'amoxil', 'number', 'A2', 'expiresOn', d + 400, 'quantity', '50', 'unitCost', '0.2'),
                    '{"item":"Gauze","quantity":"3"}', '{"item":"Gauze","strength":"big","quantity":"3"}', '{"item":"Amoxil","quantity":"3"}', jsonb_build_object('item', '111', 'number', 'A3', 'expiresOn', d - 1, 'quantity', '5'), '{"item":"Unknown","quantity":"3"}');
    r := app.import_run('stock', loc, 'stock.csv', f, false, gen_random_uuid()); stk := r ->> 'id';
    PERFORM sys.t_is(sys.t_problems(r), '4:item_unclear 6:batch_missing 7:batch_expired 8:item_unknown', 'stock problems');
    PERFORM sys.t_is(sys.t_one(format('SELECT count(*) || ''/'' || sum(cost) FROM inv.stock_documents WHERE tenant_id = %L', a)), '1/20.50', 'one delivery');
    PERFORM sys.t_is(sys.t_one(format('SELECT string_agg(r.row_no || x.number, '','' ORDER BY r.row_no) FROM core.import_rows r JOIN inv.batches x ON x.id = r.record_id WHERE r.batch_id = %L AND x.number IS NOT NULL', stk)), '2A1,3A2', 'each row knows its batch');
    PERFORM sys.t_is(sys.t_problems(app.import_run('stock', loc, 'stock.csv', f, false, NULL)), '2:possible_duplicate 3:possible_duplicate 4:item_unclear 5:possible_duplicate 6:batch_missing 7:batch_expired 8:item_unknown', 'the same stock twice');

    -- ---- Balances: to collect, but not revenue.
    r := app.import_run('balances', ab, 'bal.csv', sys.t_rows('{"mrn":"p-00040","amount":"120.50","note":"2025"}', '{"mrn":"P-00042","amount":"30"}', '{"mrn":"P-99999","amount":"1"}', '{"mrn":"P-00042","amount":"0"}', '{"mrn":"P-00042","amount":"5"}'), false, gen_random_uuid()); bal := r ->> 'id';
    PERFORM sys.t_is(sys.t_problems(r), '4:patient_unknown 5:possible_duplicate 6:possible_duplicate', 'balance problems');
    PERFORM sys.t_is(app.report_revenue(NULL, d, d) ->> 'revenue', '0.00', 'old debts are not revenue');
    PERFORM sys.t_is(app.report_outstanding(NULL) ->> 'owed', '150.50', 'old debts are outstanding');
    PERFORM sys.t_is(app.billing_today_get(ab) #>> '{money,revenueMonth}', '0.00', 'nor revenue of the month');

    -- ---- Undo: what was used stays.
    v := sys.t_one(format('SELECT id FROM bill.invoices WHERE tenant_id = %L AND total = 30', a));
    PERFORM app.payment_record(gen_random_uuid(), jsonb_build_object('branchId', ab, 'patientId', sys.t_one(format('SELECT id FROM patient.patients WHERE mrn = ''P-00042'' AND tenant_id = %L', a)), 'amount', '10', 'allocations', jsonb_build_array(jsonb_build_object('invoiceId', v, 'amount', '10')), 'methodId', sys.t_one(format('SELECT id FROM bill.payment_methods WHERE tenant_id = %L LIMIT 1', a)), 'reference', 'x'));
    PERFORM sys.t_is(app.import_undo(bal)::text, '{"kept": 1, "undone": 1}', 'a paid balance stays');
    PERFORM sys.t_is(app.report_revenue(NULL, d, d) ->> 'revenue', '0.00', 'nor is taking it back');
    PERFORM sys.t_is(app.import_undo(pats)::text, '{"kept": 2, "undone": 0}', 'patients with invoices stay');
    PERFORM sys.t_is(sys.t_one(format('SELECT count(*) FROM patient.identifiers WHERE tenant_id = %L', a)), '1', 'and keep their numbers');
    PERFORM app.adjustment_post(gen_random_uuid(), jsonb_build_object('locationId', loc, 'reason', 'used', 'lines', jsonb_build_array(jsonb_build_object('batchId', sys.t_one(format('SELECT id FROM inv.batches WHERE tenant_id = %L AND number = ''A1''', a)), 'quantity', '1'))));
    PERFORM sys.t_is(app.import_undo(stk)::text, '{"kept": 1, "undone": 2}', 'used stock stays');
    PERFORM sys.t_is(sys.t_one(format('SELECT sum(quantity) FROM inv.stock_balances WHERE tenant_id = %L', a)), '99.00', 'the rest is counted out');
    PERFORM sys.t_is(app.import_undo(itm)::text, '{"kept": 2, "undone": 1}', 'items with a history stay');
    PERFORM sys.t_is(app.import_undo(itm)::text, '{"kept": 2, "undone": 0}', 'undo twice');
    r := app.import_run('patients', ab, 'p2.csv', sys.t_rows(maria || '{"mrn":"OLD/7","fullName":"New Person","identifiers":[]}'), false, gen_random_uuid());
    PERFORM sys.t_is(app.import_undo((r ->> 'id')::uuid)::text, '{"kept": 0, "undone": 1}', 'an unused patient goes');
    PERFORM sys.t_is(app.import_list() #>> '{0,undone}', '1', 'the list says so');

    RAISE NOTICE 'ALL CHECKS PASSED';
END $$;
RESET ROLE;
-- What no import brought cannot be deleted, whatever a function tries (D-6).
DO $$
DECLARE t uuid := (SELECT id FROM core.tenants WHERE slug = 't013-alpha'); n int;
BEGIN
    INSERT INTO inv.suppliers (tenant_id, name) VALUES (t, 'By hand');
    PERFORM set_config('app.tenant_id', t::text, true);
    SET LOCAL ROLE rivecore_exec;
    DELETE FROM inv.suppliers WHERE name = 'By hand';
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'FAIL D-6: deleted what no import brought'; END IF;
END $$;
ROLLBACK;
