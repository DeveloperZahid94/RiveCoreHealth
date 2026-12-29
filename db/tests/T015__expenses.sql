-- =============================================================================
-- Expenses (docs 1.7, EX-1 to EX-8): isolation (T-6) first, then bills, payments, receipts, budgets and what repeats. Rolls back.
-- =============================================================================
BEGIN;
INSERT INTO core.platform_admins (id, email, full_name, role, status) VALUES ('00000000-0000-7000-8000-00000000015a', 'root@t015.test', 'Rita Root', 'super_admin', 'active');
CREATE FUNCTION sys.t_fails(p_sql text, VARIADIC p_hints text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE h text;
BEGIN
    BEGIN EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS h = PG_EXCEPTION_HINT;
        IF h IS NULL OR h <> ALL (p_hints) THEN RAISE EXCEPTION 'FAIL: % gave % (%), expected %', p_sql, h, SQLERRM, p_hints; END IF;
        RETURN;
    END;
    RAISE EXCEPTION 'FAIL: % was accepted, expected %', p_sql, p_hints;
END $$;
CREATE FUNCTION sys.t_ok(p boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF p IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', p_what; END IF; END $$;
CREATE FUNCTION sys.t_is(p_got text, p_want text, p_what text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL: %: got %, expected %', p_what, p_got, p_want; END IF; END $$;
CREATE FUNCTION sys.t_as(p_tenant uuid, p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('app.tenant_id', coalesce(p_tenant::text, ''), true), set_config('app.user_id', coalesce(p_user::text, ''), true), set_config('app.platform_admin_id', '', true) $$;
CREATE FUNCTION sys.t_owner(p_tenant uuid) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$ UPDATE core.users SET status = 'active' WHERE tenant_id = p_tenant AND email LIKE 'owner%' RETURNING id $$;
CREATE FUNCTION sys.t_feature(p_tenant uuid, p_code text, p_on boolean) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
    INSERT INTO core.tenant_features (tenant_id, feature_code, enabled) VALUES (p_tenant, p_code, p_on) ON CONFLICT (tenant_id, feature_code) DO UPDATE SET enabled = p_on $$;
CREATE FUNCTION sys.t_direct(p_sql text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE r text; BEGIN EXECUTE p_sql INTO r; RETURN r; END $$;
CREATE FUNCTION sys.t_file() RETURNS uuid LANGUAGE plpgsql AS $$ DECLARE f uuid := uuidv7(); BEGIN PERFORM app.media_allowed(); PERFORM app.media_register(f, 'image/jpeg', 100, sha256(f::text::bytea)); RETURN f; END $$;
GRANT EXECUTE ON FUNCTION sys.t_direct(text), sys.t_owner(uuid), sys.t_feature(uuid, text, boolean) TO rivecore_app;

SET LOCAL ROLE rivecore_app;
DO $$
DECLARE
    base jsonb := '{"planCode":"multi_branch","currency":"USD","theme":"teal","trialDays":14,"branchName":"Main","timezone":"UTC","ownerName":"Olive Owner","categories":["dental"]}';
    a uuid; b uuid; ao uuid; bo uuid; ab uuid; bb uuid; m uuid; bm uuid; e uuid; be uuid; bf uuid; bpay uuid; bp uuid; brep uuid; land uuid; pay uuid; fl uuid; k uuid; rep uuid; r jsonb; x jsonb; f text; s text; today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
    PERFORM set_config('app.platform_admin_id', '00000000-0000-7000-8000-00000000015a', true);
    a := plat.tenant_create(base || '{"name":"Alpha","slug":"t015-alpha","ownerEmail":"owner@t015a.test"}', sha256('15a')) ->> 'id';
    b := plat.tenant_create(base || '{"name":"Beta","slug":"t015-beta","ownerEmail":"owner@t015b.test"}', sha256('15b')) ->> 'id';
    ao := sys.t_owner(a); bo := sys.t_owner(b);

    -- ---- One of everything in B, then A tries it with B's ids --------------------------------------------------------------------------------
    PERFORM sys.t_as(b, bo);
    bb := app.branch_list() -> 0 ->> 'id'; bm := app.expense_options_get() #>> '{methods,0,id}';
    bp := app.payee_save(NULL, NULL, '{"name":"Beta Landlord"}');
    be := app.expense_record(gen_random_uuid(), jsonb_build_object('branchId', bb, 'day', today, 'category', 'rent', 'payeeId', bp, 'amount', '500', 'methodId', bm, 'fileIds', jsonb_build_array(sys.t_file())));
    r := app.expense_get(be); bf := r #>> '{receipts,0,id}'; bpay := r #>> '{payments,0,id}';
    brep := app.expense_repeat_save(NULL, NULL, jsonb_build_object('branchId', bb, 'category', 'rent', 'amount', '500', 'everyMonths', 1, 'nextOn', today));
    PERFORM sys.t_as(a, ao);
    ab := app.branch_list() -> 0 ->> 'id'; m := app.expense_options_get() #>> '{methods,0,id}';
    x := jsonb_build_object('branchId', ab, 'day', today, 'category', 'rent', 'amount', '100');
    e := app.expense_record(gen_random_uuid(), x);
    FOREACH f IN ARRAY ARRAY[
        format('app.expense_get(%L)', be), format('app.expense_pay(%L, gen_random_uuid(), %L)', be, jsonb_build_object('day', today, 'amount', '1', 'methodId', m)), format('app.expense_pay(%L, gen_random_uuid(), %L)', e, jsonb_build_object('day', today, 'amount', '1', 'methodId', bm)),
        format('app.expense_payment_reverse(%L)', bpay), format('app.expense_reverse(%L, NULL)', be), format('app.expense_file_add(%L, sys.t_file())', be), format('app.expense_file_get(%L)', bf), format('app.expense_file_remove(%L)', bf),
        format('app.expense_list(%L, %L, %L, ''{}'')', bb, today, today), format('app.payee_save(%L, 1, ''{"name":"Mine"}'')', bp), format('app.expense_repeat_list(%L)', bb), format('app.expense_repeat_save(%L, 1, %L)', brep, x || jsonb_build_object('everyMonths', 1, 'nextOn', today)),
        format('app.expense_record(gen_random_uuid(), %L)', x || jsonb_build_object('payeeId', bp)), format('app.report_expenses(%L, %L, %L)', bb, today, today), 'app.expense_category_save(''nothing'', 1, ''{"name":"X"}'')'] LOOP
        PERFORM sys.t_fails('SELECT ' || f, 'not_found');
    END LOOP;
    PERFORM sys.t_ok(app.expense_options_get()::text NOT LIKE '%Beta%', 'payees stay in their clinic');
    FOREACH s IN ARRAY ARRAY[b::text, ''] LOOP
        PERFORM set_config('app.tenant_id', s, true);
        FOREACH f IN ARRAY ARRAY['app.expense_options_get()', format('app.expense_record(gen_random_uuid(), %L)', x), format('app.expense_get(%L)', be), format('app.expense_pay(%L, gen_random_uuid(), ''{}'')', be), format('app.expense_payment_reverse(%L)', bpay), format('app.expense_reverse(%L, NULL)', be),
            format('app.expense_file_add(%L, %L)', be, be), format('app.expense_file_get(%L)', bf), format('app.expense_file_remove(%L)', bf), format('app.expense_list(%L, %L, %L, ''{}'')', bb, today, today), 'app.expense_category_save(''rent'', 1, ''{"name":"X"}'')', 'app.payee_save(NULL, NULL, ''{"name":"X"}'')',
            format('app.expense_repeat_list(%L)', bb), format('app.expense_repeat_save(%L, 1, %L)', brep, x), format('app.report_expenses(NULL, %L, %L)', today, today)] LOOP
            PERFORM sys.t_fails('SELECT ' || f, 'session_ended', 'permission_denied', 'unauthenticated', 'no_tenant', 'tenant_context_missing');
        END LOOP;
    END LOOP;
    PERFORM sys.t_as(a, ao);

    -- ---- A bill, paid in parts --------------------------------------------------------------------------------------------------------------------
    land := app.payee_save(NULL, NULL, '{"name":"City Homes"}');
    PERFORM sys.t_fails('SELECT app.payee_save(NULL, NULL, ''{"name":"city homes"}'')', 'duplicate');
    e := app.expense_record(gen_random_uuid(), x || jsonb_build_object('payeeId', land, 'amount', '300', 'day', today - 9, 'dueOn', today - 1, 'reference', 'R-77', 'methodId', m, 'paidNow', '100'));
    r := app.expense_get(e);
    PERFORM sys.t_is(concat_ws(' ', r ->> 'status', r ->> 'paid', r ->> 'due', r ->> 'payee'), 'overdue 100.00 200.00 City Homes', 'the rest is overdue');
    PERFORM sys.t_fails(format('SELECT app.expense_pay(%L, gen_random_uuid(), %L)', e, jsonb_build_object('day', today, 'amount', '200.01', 'methodId', m)), 'too_much');
    PERFORM sys.t_fails(format('SELECT app.expense_pay(%L, gen_random_uuid(), %L)', e, jsonb_build_object('day', today + 1, 'amount', '1', 'methodId', m)), 'day_in_future');
    k := gen_random_uuid();
    PERFORM app.expense_pay(e, k, jsonb_build_object('day', today, 'amount', '200', 'methodId', m));
    PERFORM app.expense_pay(e, k, jsonb_build_object('day', today, 'amount', '200', 'methodId', m));
    r := app.expense_get(e); pay := r #>> '{payments,1,id}';
    PERFORM sys.t_ok(r ->> 'status' = 'paid' AND jsonb_array_length(r -> 'payments') = 2, 'one payment per key: ' || r::text);
    PERFORM app.expense_payment_reverse(pay);
    PERFORM sys.t_fails(format('SELECT app.expense_payment_reverse(%L)', pay), 'version_conflict');
    PERFORM sys.t_is(app.expense_get(e) ->> 'due', '200.00', 'open again');
    r := app.expense_list(ab, today, today, '{"status":"open"}');
    PERFORM sys.t_is(concat_ws(' ', r ->> 'open', r ->> 'openCount', r ->> 'overdue', jsonb_array_length(r -> 'rows')), '300.00 2 200.00 2', 'what is to pay, whatever its day');
    PERFORM sys.t_is(app.expense_list(ab, today - 30, today, '{"text":"r-77"}') ->> 'count', '1', 'found by the number on the bill');
    PERFORM sys.t_ok(app.expense_list(ab, today - 30, today, '{"text":"r-77","offset":25}') @> '{"rows":[],"count":1}', 'the next page is empty, the sums stay');
    PERFORM app.expense_reverse(e, 'Twice');
    PERFORM sys.t_fails(format('SELECT app.expense_pay(%L, gen_random_uuid(), %L)', e, jsonb_build_object('day', today, 'amount', '1', 'methodId', m)), 'version_conflict');
    r := app.expense_get(e);
    PERFORM sys.t_is(concat_ws(' ', r ->> 'status', r ->> 'paid', r ->> 'due', r #>> '{reversal,reason}'), 'reversed 0.00 0.00 Twice', 'and its payments are back');

    -- ---- Receipts -----------------------------------------------------------------------------------------------------------------------------------
    e := app.expense_record(gen_random_uuid(), x || jsonb_build_object('methodId', m, 'fileIds', jsonb_build_array(sys.t_file())));
    fl := app.expense_get(e) #>> '{receipts,0,id}';
    PERFORM sys.t_is(app.expense_file_get(fl) ->> 'mime', 'image/jpeg', 'a receipt');
    PERFORM app.expense_file_add(e, sys.t_file()); PERFORM app.expense_file_remove(fl);
    PERFORM sys.t_fails(format('SELECT app.expense_file_get(%L)', fl), 'not_found');
    PERFORM sys.t_is(jsonb_array_length(app.expense_get(e) -> 'receipts')::text, '1', 'one is left');

    -- ---- Categories, budgets, report ------------------------------------------------------------------------------------------------------------------
    PERFORM sys.t_fails('SELECT app.expense_category_save(NULL, NULL, ''{"name":"rent"}'')', 'duplicate');
    PERFORM sys.t_fails('SELECT app.expense_category_save(''salaries'', 1, ''{"name":"Salaries","archived":true}'')', 'in_use');
    PERFORM app.expense_category_save('rent', 1, '{"name":"Rent and parking","budget":"150"}');
    PERFORM app.expense_category_save(NULL, NULL, '{"name":"Laundry"}');
    r := app.report_expenses(NULL, today, today);
    PERFORM sys.t_is(concat_ws(' ', r ->> 'total', r ->> 'paid', r ->> 'open', r #>> '{byCategory,0,name}', r #>> '{byCategory,0,budget}', jsonb_array_length(r -> 'byMonth')), '200.00 100.00 100.00 Rent and parking 150.00 1', 'the report');
    PERFORM sys.t_is(app.report_export('expenses', NULL, today, today) ->> 'total', '200.00', 'and as a file');

    -- ---- What repeats: once a day, never twice, the 31st in a short month ----------------------------------------------------------------------------------
    PERFORM sys.t_fails(format('SELECT app.expense_repeat_save(NULL, NULL, %L)', x || jsonb_build_object('everyMonths', 1, 'nextOn', today - 1)), 'day_in_past');
    rep := app.expense_repeat_save(NULL, NULL, x || jsonb_build_object('everyMonths', 1, 'nextOn', today, 'note', 'Every month'));
    PERFORM sys.t_direct('UPDATE bill.expense_repeats SET month_day = 31, next_on = ''2026-02-28'' WHERE id = ''' || rep || ''' RETURNING id');
END $$;
RESET ROLE;
SELECT sys.t_ok(sys.expenses_repeat() >= 1, 'bills were written');
SELECT sys.t_is((SELECT next_on::text FROM bill.expense_repeats WHERE note = 'Every month'), '2026-03-31', 'the last day of the month');
SELECT sys.t_is((SELECT string_agg(source || ' ' || day || ' ' || due_on, ',') FROM bill.expenses WHERE note = 'Every month'), 'repeat 2026-02-28 2026-02-28', 'one bill, still to pay');
-- Switched off by the Super Admin: nothing is written, and the days that go by are not made up for.
SELECT sys.t_feature(tenant_id, 'expenses', false) FROM bill.expense_repeats WHERE note = 'Every month';
SELECT sys.expenses_repeat();
SELECT sys.t_ok((SELECT next_on > current_date - 1 FROM bill.expense_repeats WHERE note = 'Every month') AND (SELECT count(*) = 1 FROM bill.expenses WHERE note = 'Every month'), 'and goes on from today');
SET LOCAL ROLE rivecore_app;
DO $$
BEGIN
    PERFORM sys.t_as((SELECT sys.t_direct('SELECT id FROM core.tenants WHERE slug = ''t015-alpha'''))::uuid, (SELECT sys.t_direct('SELECT id FROM core.users WHERE email = ''owner@t015a.test'''))::uuid);
    PERFORM sys.t_fails('SELECT app.expense_options_get()', 'feature_disabled', 'feature_not_enabled');
    RAISE NOTICE 'ALL CHECKS PASSED';
END $$;
ROLLBACK;
