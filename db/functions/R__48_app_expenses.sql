-- =============================================================================
-- Expenses (docs 1.7: EX-1 to EX-8): what the clinic buys apart from its stock, who is paid, what is
-- still to pay, receipts, and what repeats every month. An expense never changes: it is reversed.
-- Owned by rivecore_exec, so bound by RLS. Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DROP FUNCTION IF EXISTS app.expense_reverse(uuid);
DROP FUNCTION IF EXISTS app.expense_list(uuid, date, date);

CREATE OR REPLACE FUNCTION core.assert_expenses(p_write boolean, p_branch uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_write THEN PERFORM core.assert_tenant_writable(); ELSE PERFORM core.assert_tenant_readable(); END IF;
    PERFORM core.assert_feature('expenses');
    PERFORM core.assert_permission('expense.manage');
    IF p_branch IS NOT NULL THEN PERFORM core.assert_branch(p_branch); END IF;
END $$;

CREATE OR REPLACE FUNCTION core.assert_spending_day(p_branch uuid, p_day date) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_day > core.branch_today(p_branch) THEN RAISE EXCEPTION 'The day cannot be in the future' USING ERRCODE = 'RC422', HINT = 'day_in_future'; END IF;
END $$;

CREATE OR REPLACE FUNCTION core.expense_paid(p_expense uuid) RETURNS numeric
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT coalesce(sum(amount), 0.00) FROM bill.expense_payments WHERE tenant_id = core.current_tenant() AND expense_id = p_expense $$;

-- An expense of a branch this person works in. A reversal is not one.
CREATE OR REPLACE FUNCTION core.expense_row(p_id uuid, p_lock boolean DEFAULT false) RETURNS bill.expenses
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e bill.expenses%ROWTYPE;
BEGIN
    SELECT * INTO e FROM bill.expenses WHERE tenant_id = core.current_tenant() AND id = p_id AND branch_id = ANY (core.my_branch_ids()) AND reverses_id IS NULL;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'expense'); END IF;
    -- The row itself never changes, so one lock for each expense keeps two payments apart.
    IF p_lock THEN PERFORM pg_advisory_xact_lock(hashtextextended('expense:' || p_id, 0)); END IF;
    RETURN e;
END $$;

CREATE OR REPLACE FUNCTION core.expense_is_reversed(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT EXISTS (SELECT 1 FROM bill.expenses WHERE tenant_id = core.current_tenant() AND reverses_id = p_id) $$;

CREATE OR REPLACE FUNCTION core.expense_pay(e bill.expenses, p_key uuid, p_day date, p_amount numeric, p_method uuid, p_note text) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.payment_method(p_method);
    PERFORM core.assert_spending_day(e.branch_id, p_day);
    IF core.expense_is_reversed(e.id) THEN PERFORM core.raise_stale(true, 'expense'); END IF;
    IF p_amount > e.amount - core.expense_paid(e.id) THEN
        RAISE EXCEPTION 'That is more than what is still to pay (%)', e.amount - core.expense_paid(e.id) USING ERRCODE = 'RC422', HINT = 'too_much';
    END IF;
    INSERT INTO bill.expense_payments (tenant_id, expense_id, day, amount, method_id, note, idempotency_key, created_by)
    VALUES (e.tenant_id, e.id, p_day, p_amount, p_method, nullif(btrim(p_note), ''), p_key, core.current_user_id());
END $$;

-- What has been spent on salaries comes from the payroll through here too.
CREATE OR REPLACE FUNCTION core.expense_add(p_key uuid, p_branch uuid, p_day date, p_category text, p_amount numeric, p_note text, p_source text) RETURNS bill.expenses
LANGUAGE sql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
    INSERT INTO bill.expenses (tenant_id, branch_id, day, category, amount, note, source, idempotency_key, created_by)
    VALUES (core.current_tenant(), p_branch, p_day, p_category, p_amount, p_note, p_source, p_key, core.current_user_id()) RETURNING *
$$;

CREATE OR REPLACE FUNCTION core.expense_undo(e bill.expenses, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    INSERT INTO bill.expenses (tenant_id, branch_id, day, category, payee_id, amount, reverses_id, source, reason, idempotency_key, created_by)
    VALUES (e.tenant_id, e.branch_id, e.day, e.category, e.payee_id, -e.amount, e.id, e.source, p_reason, uuidv7(), core.current_user_id()) ON CONFLICT (tenant_id, reverses_id) DO NOTHING;
    IF NOT FOUND THEN PERFORM core.raise_stale(true, 'expense'); END IF;
    INSERT INTO bill.expense_payments (tenant_id, expense_id, day, amount, method_id, reverses_id, idempotency_key, created_by)
    SELECT p.tenant_id, p.expense_id, p.day, -p.amount, p.method_id, p.id, uuidv7(), core.current_user_id() FROM bill.expense_payments p
     WHERE p.tenant_id = e.tenant_id AND p.expense_id = e.id AND p.reverses_id IS NULL AND NOT EXISTS (SELECT 1 FROM bill.expense_payments r WHERE r.tenant_id = p.tenant_id AND r.reverses_id = p.id);
END $$;

CREATE OR REPLACE FUNCTION core.expense_check(p_category text, p_payee uuid) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM bill.expense_categories WHERE tenant_id = core.current_tenant() AND code = p_category AND archived_at IS NULL) THEN PERFORM core.raise_stale(false, 'category'); END IF;
    IF p_payee IS NOT NULL AND NOT EXISTS (SELECT 1 FROM bill.payees WHERE tenant_id = core.current_tenant() AND id = p_payee AND archived_at IS NULL) THEN PERFORM core.raise_stale(false, 'payee'); END IF;
END $$;

CREATE OR REPLACE FUNCTION core.expense_line(e bill.expenses) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', e.id, 'day', e.day, 'category', c.name, 'payee', p.name, 'amount', e.amount::text, 'paid', x.paid::text, 'due', (CASE WHEN r.id IS NULL THEN e.amount - x.paid ELSE 0.00 END)::text,
        'dueOn', e.due_on, 'note', e.note, 'reference', e.reference, 'source', e.source, 'by', u.full_name, 'files', (SELECT count(*) FROM bill.expense_files f WHERE f.tenant_id = e.tenant_id AND f.expense_id = e.id AND f.file_id IS NOT NULL),
        'status', CASE WHEN r.id IS NOT NULL THEN 'reversed' WHEN x.paid >= e.amount THEN 'paid' WHEN e.due_on < core.branch_today(e.branch_id) THEN 'overdue' WHEN x.paid > 0 THEN 'partly_paid' ELSE 'open' END)
      FROM bill.expense_categories c JOIN core.users u ON u.tenant_id = e.tenant_id AND u.id = e.created_by CROSS JOIN LATERAL (SELECT core.expense_paid(e.id) AS paid) x
      LEFT JOIN bill.payees p ON p.tenant_id = e.tenant_id AND p.id = e.payee_id LEFT JOIN bill.expenses r ON r.tenant_id = e.tenant_id AND r.reverses_id = e.id
     WHERE c.tenant_id = e.tenant_id AND c.code = e.category
$$;

SET LOCAL ROLE rivecore_exec;

-- For the forms: categories, who is paid, and how.
CREATE OR REPLACE FUNCTION app.expense_options_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_expenses(false);
    RETURN jsonb_build_object(
        'categories', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', code, 'name', name, 'budget', budget::text, 'version', version) ORDER BY code = 'other', lower(name)), '[]') FROM bill.expense_categories WHERE tenant_id = v_t AND archived_at IS NULL),
        'payees', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'phone', p.phone, 'email', p.email, 'note', p.note, 'version', p.version, 'due', coalesce(d.due, 0.00)::text) ORDER BY lower(p.name)), '[]')
                     FROM bill.payees p
                     LEFT JOIN (SELECT e.payee_id, sum(e.amount - core.expense_paid(e.id)) AS due FROM bill.expenses e
                                 WHERE e.tenant_id = v_t AND e.payee_id IS NOT NULL AND e.reverses_id IS NULL AND e.branch_id = ANY (core.my_branch_ids()) AND NOT core.expense_is_reversed(e.id) GROUP BY 1) d ON d.payee_id = p.id
                    WHERE p.tenant_id = v_t AND p.archived_at IS NULL),
        'methods', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) ORDER BY id), '[]') FROM bill.payment_methods WHERE tenant_id = v_t AND archived_at IS NULL));
END $$;

-- p_data.methodId: paid at once. Without it, or with a smaller "paidNow", the rest is still to pay.
CREATE OR REPLACE FUNCTION app.expense_record(p_key uuid, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_branch uuid := (p_data ->> 'branchId')::uuid; e bill.expenses%ROWTYPE; v_file uuid;
BEGIN
    PERFORM core.assert_expenses(true, v_branch);
    PERFORM core.assert_spending_day(v_branch, (p_data ->> 'day')::date);
    PERFORM core.expense_check(p_data ->> 'category', (p_data ->> 'payeeId')::uuid);
    INSERT INTO bill.expenses (tenant_id, branch_id, day, category, payee_id, amount, due_on, reference, note, idempotency_key, created_by)
    VALUES (v_t, v_branch, (p_data ->> 'day')::date, p_data ->> 'category', (p_data ->> 'payeeId')::uuid, (p_data ->> 'amount')::numeric, (p_data ->> 'dueOn')::date, nullif(btrim(p_data ->> 'reference'), ''), nullif(btrim(p_data ->> 'note'), ''), p_key, core.current_user_id())
    ON CONFLICT (tenant_id, idempotency_key) DO NOTHING RETURNING * INTO e;
    IF e.id IS NULL THEN RETURN (SELECT id FROM bill.expenses WHERE tenant_id = v_t AND idempotency_key = p_key); END IF;
    IF p_data ->> 'methodId' IS NOT NULL THEN
        PERFORM core.expense_pay(e, p_key, e.day, coalesce((p_data ->> 'paidNow')::numeric, e.amount), (p_data ->> 'methodId')::uuid, NULL);
    END IF;
    FOR v_file IN SELECT x::uuid FROM jsonb_array_elements_text(coalesce(p_data -> 'fileIds', '[]')) x LOOP
        PERFORM core.file_use(v_file, 'receipt');
        INSERT INTO bill.expense_files (tenant_id, expense_id, file_id, created_by) VALUES (v_t, e.id, v_file, core.current_user_id());
    END LOOP;
    PERFORM core.audit('expense.recorded', 'expense', e.id, p_data - 'fileIds', v_branch);
    PERFORM core.emit('expense.changed', '{}', v_branch);
    RETURN e.id;
END $$;

CREATE OR REPLACE FUNCTION app.expense_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); e bill.expenses%ROWTYPE;
BEGIN
    PERFORM core.assert_expenses(false);
    e := core.expense_row(p_id);
    RETURN core.expense_line(e) || jsonb_build_object('branch', (SELECT name FROM core.branches WHERE id = e.branch_id), 'categoryCode', e.category, 'payeeId', e.payee_id, 'at', core.local_time(e.created_at, core.branch_tz(e.branch_id)),
        'reversal', (SELECT jsonb_build_object('by', u.full_name, 'reason', r.reason) || core.local_time(r.created_at, core.branch_tz(e.branch_id)) FROM bill.expenses r JOIN core.users u ON u.id = r.created_by WHERE r.tenant_id = v_t AND r.reverses_id = e.id),
        'payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'day', p.day, 'amount', p.amount::text, 'method', m.name, 'note', p.note, 'by', u.full_name,
                                  'reversed', EXISTS (SELECT 1 FROM bill.expense_payments r WHERE r.tenant_id = v_t AND r.reverses_id = p.id)) ORDER BY p.day, p.id), '[]')
                       FROM bill.expense_payments p JOIN bill.payment_methods m ON m.tenant_id = v_t AND m.id = p.method_id JOIN core.users u ON u.tenant_id = v_t AND u.id = p.created_by WHERE p.tenant_id = v_t AND p.expense_id = e.id AND p.reverses_id IS NULL),
        'receipts', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'mime', m.mime) ORDER BY f.id), '[]') FROM bill.expense_files f JOIN core.media_files m ON m.tenant_id = v_t AND m.id = f.file_id WHERE f.tenant_id = v_t AND f.expense_id = e.id));
END $$;

CREATE OR REPLACE FUNCTION app.expense_pay(p_id uuid, p_key uuid, p_data jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e bill.expenses%ROWTYPE;
BEGIN
    PERFORM core.assert_expenses(true);
    e := core.expense_row(p_id, true);
    IF EXISTS (SELECT 1 FROM bill.expense_payments WHERE tenant_id = e.tenant_id AND idempotency_key = p_key) THEN RETURN; END IF;
    PERFORM core.expense_pay(e, p_key, (p_data ->> 'day')::date, (p_data ->> 'amount')::numeric, (p_data ->> 'methodId')::uuid, p_data ->> 'note');
    PERFORM core.audit('expense.paid', 'expense', e.id, p_data, e.branch_id);
    PERFORM core.emit('expense.changed', '{}', e.branch_id);
END $$;

-- A payment that was written down by mistake. The expense is open again.
CREATE OR REPLACE FUNCTION app.expense_payment_reverse(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p bill.expense_payments%ROWTYPE; e bill.expenses%ROWTYPE;
BEGIN
    PERFORM core.assert_expenses(true);
    SELECT * INTO p FROM bill.expense_payments WHERE tenant_id = core.current_tenant() AND id = p_id AND reverses_id IS NULL;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'payment'); END IF;
    e := core.expense_row(p.expense_id, true);
    IF e.source = 'payroll' THEN RAISE EXCEPTION 'This belongs to the payroll. Change it there.' USING ERRCODE = 'RC422', HINT = 'from_payroll'; END IF;
    INSERT INTO bill.expense_payments (tenant_id, expense_id, day, amount, method_id, reverses_id, idempotency_key, created_by)
    VALUES (p.tenant_id, p.expense_id, p.day, -p.amount, p.method_id, p.id, uuidv7(), core.current_user_id()) ON CONFLICT (tenant_id, reverses_id) DO NOTHING;
    IF NOT FOUND THEN PERFORM core.raise_stale(true, 'payment'); END IF;
    PERFORM core.audit('expense.payment_reversed', 'expense', e.id, jsonb_build_object('amount', p.amount::text), e.branch_id);
    PERFORM core.emit('expense.changed', '{}', e.branch_id);
END $$;

-- The mistake stays visible; its amount is taken back on the same day, so that month is right again.
CREATE OR REPLACE FUNCTION app.expense_reverse(p_id uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e bill.expenses%ROWTYPE;
BEGIN
    PERFORM core.assert_expenses(true);
    e := core.expense_row(p_id, true);
    IF e.source = 'payroll' THEN RAISE EXCEPTION 'This belongs to the payroll. Change it there.' USING ERRCODE = 'RC422', HINT = 'from_payroll'; END IF;
    PERFORM core.expense_undo(e, nullif(btrim(p_reason), ''));
    PERFORM core.audit('expense.reversed', 'expense', e.id, jsonb_build_object('amount', e.amount::text, 'reason', p_reason), e.branch_id);
    PERFORM core.emit('expense.changed', '{}', e.branch_id);
END $$;

CREATE OR REPLACE FUNCTION app.expense_file_add(p_id uuid, p_file uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e bill.expenses%ROWTYPE; v_id uuid;
BEGIN
    PERFORM core.assert_expenses(true);
    e := core.expense_row(p_id);
    PERFORM core.file_use(p_file, 'receipt');
    INSERT INTO bill.expense_files (tenant_id, expense_id, file_id, created_by) VALUES (e.tenant_id, e.id, p_file, core.current_user_id()) RETURNING id INTO v_id;
    PERFORM core.audit('expense.receipt_added', 'expense', e.id, '{}', e.branch_id);
    RETURN v_id;
END $$;

-- Opens the file (p_remove false) or takes it away; the nightly job deletes the bytes.
CREATE OR REPLACE FUNCTION app.expense_file_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v jsonb;
BEGIN
    PERFORM core.assert_expenses(false);
    SELECT jsonb_build_object('id', m.id, 'mime', m.mime) INTO v FROM bill.expense_files f JOIN bill.expenses e ON e.tenant_id = f.tenant_id AND e.id = f.expense_id JOIN core.media_files m ON m.tenant_id = f.tenant_id AND m.id = f.file_id
     WHERE f.tenant_id = core.current_tenant() AND f.id = p_id AND e.branch_id = ANY (core.my_branch_ids());
    IF v IS NULL THEN PERFORM core.raise_stale(false, 'receipt'); END IF;
    RETURN v;
END $$;
CREATE OR REPLACE FUNCTION app.expense_file_remove(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE f bill.expense_files%ROWTYPE; e bill.expenses%ROWTYPE;
BEGIN
    PERFORM core.assert_expenses(true);
    SELECT * INTO f FROM bill.expense_files WHERE tenant_id = core.current_tenant() AND id = p_id AND file_id IS NOT NULL FOR UPDATE;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'receipt'); END IF;
    e := core.expense_row(f.expense_id);
    UPDATE bill.expense_files SET file_id = NULL, removed_at = now() WHERE tenant_id = f.tenant_id AND id = p_id;
    UPDATE core.media_files SET used_as = NULL WHERE tenant_id = f.tenant_id AND id = f.file_id;
    PERFORM core.audit('expense.receipt_removed', 'expense', e.id, '{}', e.branch_id);
END $$;

-- p_filter: status (all, open), category, payeeId, text, offset. One page of 25; the sums are about all of them.
-- "open" is everything still to pay, whatever its day.
CREATE OR REPLACE FUNCTION app.expense_list(p_branch uuid, p_from date, p_to date, p_filter jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_open boolean := coalesce(p_filter ->> 'status' = 'open', false); v_text text := nullif(btrim(p_filter ->> 'text'), '');
BEGIN
    PERFORM core.assert_expenses(false, p_branch);
    RETURN (
        WITH all_open AS MATERIALIZED (SELECT e.id, e.amount - core.expense_paid(e.id) AS due, coalesce(e.due_on < core.branch_today(p_branch), false) AS late FROM bill.expenses e
                                        WHERE e.tenant_id = v_t AND e.branch_id = p_branch AND e.reverses_id IS NULL AND NOT core.expense_is_reversed(e.id) AND e.amount > core.expense_paid(e.id)),
        found AS MATERIALIZED (SELECT e AS row, core.expense_is_reversed(e.id) AS undone FROM bill.expenses e LEFT JOIN bill.payees p ON p.tenant_id = v_t AND p.id = e.payee_id
                   WHERE e.tenant_id = v_t AND e.branch_id = p_branch AND e.reverses_id IS NULL
                     AND CASE WHEN v_open THEN e.id IN (SELECT id FROM all_open) ELSE e.day BETWEEN p_from AND p_to END
                     AND (p_filter ->> 'category' IS NULL OR e.category = p_filter ->> 'category') AND (p_filter ->> 'payeeId' IS NULL OR e.payee_id = (p_filter ->> 'payeeId')::uuid)
                     AND (v_text IS NULL OR strpos(lower(concat_ws(' ', e.note, e.reference, p.name)), lower(v_text)) > 0)),
        shown AS (SELECT row FROM found ORDER BY CASE WHEN v_open THEN (row).due_on END NULLS LAST, (row).day DESC, (row).id DESC LIMIT 25 OFFSET coalesce((p_filter ->> 'offset')::int, 0))
        SELECT jsonb_build_object('total', (SELECT coalesce(sum((row).amount) FILTER (WHERE NOT undone), 0.00)::text FROM found), 'count', (SELECT count(*) FROM found),
            'open', (SELECT coalesce(sum(due), 0.00)::text FROM all_open), 'openCount', (SELECT count(*) FROM all_open), 'overdue', (SELECT coalesce(sum(due) FILTER (WHERE late), 0.00)::text FROM all_open),
            'rows', (SELECT coalesce(jsonb_agg(core.expense_line(row) ORDER BY CASE WHEN v_open THEN (row).due_on END NULLS LAST, (row).day DESC, (row).id DESC), '[]') FROM shown)));
END $$;

-- p_code NULL: a new one. "salaries" is needed by the payroll and stays.
CREATE OR REPLACE FUNCTION app.expense_category_save(p_code text, p_version int, p_data jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_code text := p_code;
BEGIN
    PERFORM core.assert_expenses(true);
    PERFORM core.assert_permission('branch.all');
    IF p_code IS NULL THEN
        v_code := 'c_' || replace(uuidv7()::text, '-', '');
        INSERT INTO bill.expense_categories (tenant_id, code, name, budget) VALUES (core.current_tenant(), v_code, btrim(p_data ->> 'name'), (p_data ->> 'budget')::numeric);
    ELSE
        IF p_code = 'salaries' AND coalesce((p_data ->> 'archived')::boolean, false) THEN RAISE EXCEPTION 'The payroll needs this category' USING ERRCODE = 'RC422', HINT = 'in_use'; END IF;
        UPDATE bill.expense_categories SET name = btrim(p_data ->> 'name'), budget = (p_data ->> 'budget')::numeric, archived_at = CASE WHEN (p_data ->> 'archived')::boolean THEN now() END
         WHERE tenant_id = core.current_tenant() AND code = p_code AND version = p_version AND archived_at IS NULL;
        IF NOT FOUND THEN PERFORM core.raise_stale(EXISTS (SELECT 1 FROM bill.expense_categories WHERE tenant_id = core.current_tenant() AND code = p_code), 'category'); END IF;
    END IF;
    PERFORM core.audit('expense.category_saved', 'expense_category', NULL, p_data || jsonb_build_object('code', v_code));
    RETURN v_code;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'A category with this name already exists' USING ERRCODE = 'RC409', HINT = 'duplicate';
END $$;

CREATE OR REPLACE FUNCTION app.payee_save(p_id uuid, p_version int, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_id uuid := p_id; v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_expenses(true);
    IF p_id IS NULL THEN
        INSERT INTO bill.payees (tenant_id, name, phone, email, note, created_by) VALUES (v_t, btrim(p_data ->> 'name'), p_data ->> 'phone', p_data ->> 'email', p_data ->> 'note', core.current_user_id()) RETURNING id INTO v_id;
    ELSE
        UPDATE bill.payees SET name = btrim(p_data ->> 'name'), phone = p_data ->> 'phone', email = p_data ->> 'email', note = p_data ->> 'note', archived_at = CASE WHEN (p_data ->> 'archived')::boolean THEN now() END
         WHERE tenant_id = v_t AND id = p_id AND version = p_version AND archived_at IS NULL;
        IF NOT FOUND THEN PERFORM core.raise_stale(EXISTS (SELECT 1 FROM bill.payees WHERE tenant_id = v_t AND id = p_id), 'payee'); END IF;
    END IF;
    PERFORM core.audit('expense.payee_saved', 'payee', v_id, p_data);
    RETURN v_id;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Somebody with this name is in the list already' USING ERRCODE = 'RC409', HINT = 'duplicate';
END $$;

-- ---- What repeats ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.expense_repeat_list(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_expenses(false, p_branch);
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'category', c.name, 'categoryCode', r.category, 'payee', p.name, 'payeeId', r.payee_id, 'amount', r.amount::text, 'note', r.note, 'everyMonths', r.every_months, 'nextOn', r.next_on, 'version', r.version) ORDER BY r.next_on, r.id), '[]')
              FROM bill.expense_repeats r JOIN bill.expense_categories c ON c.tenant_id = r.tenant_id AND c.code = r.category LEFT JOIN bill.payees p ON p.tenant_id = r.tenant_id AND p.id = r.payee_id
             WHERE r.tenant_id = core.current_tenant() AND r.branch_id = p_branch AND r.archived_at IS NULL);
END $$;

-- p_id NULL: a new one. A change counts from the next bill on.
CREATE OR REPLACE FUNCTION app.expense_repeat_save(p_id uuid, p_version int, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_id uuid := p_id; v_t uuid := core.current_tenant(); v_branch uuid := (p_data ->> 'branchId')::uuid; v_next date := (p_data ->> 'nextOn')::date;
BEGIN
    PERFORM core.assert_expenses(true, v_branch);
    IF p_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM bill.expense_repeats WHERE tenant_id = v_t AND id = p_id AND branch_id = v_branch) THEN PERFORM core.raise_stale(false, 'entry'); END IF;
    IF NOT coalesce((p_data ->> 'archived')::boolean, false) THEN
        PERFORM core.expense_check(p_data ->> 'category', (p_data ->> 'payeeId')::uuid);
        IF v_next < core.branch_today(v_branch) THEN RAISE EXCEPTION 'The next day is over already' USING ERRCODE = 'RC422', HINT = 'day_in_past'; END IF;
    END IF;
    IF p_id IS NULL THEN
        INSERT INTO bill.expense_repeats (tenant_id, branch_id, category, payee_id, amount, note, every_months, month_day, next_on, created_by)
        VALUES (v_t, v_branch, p_data ->> 'category', (p_data ->> 'payeeId')::uuid, (p_data ->> 'amount')::numeric, p_data ->> 'note', (p_data ->> 'everyMonths')::int, extract(day FROM v_next), v_next, core.current_user_id()) RETURNING id INTO v_id;
    ELSE
        UPDATE bill.expense_repeats SET category = p_data ->> 'category', payee_id = (p_data ->> 'payeeId')::uuid, amount = (p_data ->> 'amount')::numeric, note = p_data ->> 'note', every_months = (p_data ->> 'everyMonths')::int,
               month_day = CASE WHEN next_on = v_next THEN month_day ELSE extract(day FROM v_next) END, next_on = v_next, archived_at = CASE WHEN (p_data ->> 'archived')::boolean THEN now() END
         WHERE tenant_id = v_t AND id = p_id AND version = p_version AND archived_at IS NULL;
        IF NOT FOUND THEN PERFORM core.raise_stale(true, 'entry'); END IF;
    END IF;
    PERFORM core.audit('expense.repeat_saved', 'expense_repeat', v_id, p_data, v_branch);
    RETURN v_id;
END $$;

-- ---- Report ------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.report_expenses(p_branch uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_b uuid[]; v_months int := (extract(year FROM age(date_trunc('month', p_to), date_trunc('month', p_from))) * 12 + extract(month FROM age(date_trunc('month', p_to), date_trunc('month', p_from))))::int + 1;
BEGIN
    PERFORM core.assert_expenses(false);
    IF p_from > p_to OR p_to - p_from > 1100 THEN RAISE EXCEPTION 'Choose at most three years' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
    v_b := core.report_branches(p_branch);
    RETURN (
        WITH x AS MATERIALIZED (SELECT e.day, e.category, e.payee_id, e.branch_id, e.amount FROM bill.expenses e WHERE e.tenant_id = v_t AND e.branch_id = ANY (v_b) AND e.day BETWEEN p_from AND p_to),
        pays AS (SELECT p.method_id, sum(p.amount) AS amount FROM bill.expense_payments p JOIN bill.expenses e ON e.tenant_id = v_t AND e.id = p.expense_id WHERE p.tenant_id = v_t AND e.branch_id = ANY (v_b) AND p.day BETWEEN p_from AND p_to GROUP BY 1)
        SELECT jsonb_build_object('total', (SELECT coalesce(sum(amount), 0.00)::text FROM x), 'paid', (SELECT coalesce(sum(amount), 0.00)::text FROM pays), 'months', v_months,
            'open', (SELECT coalesce(sum(e.amount - core.expense_paid(e.id)), 0.00)::text FROM bill.expenses e WHERE e.tenant_id = v_t AND e.branch_id = ANY (v_b) AND e.reverses_id IS NULL AND NOT core.expense_is_reversed(e.id)),
            'byMonth', (SELECT jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'), 'amount', coalesce((SELECT sum(amount) FROM x WHERE date_trunc('month', x.day) = m), 0.00)::text) ORDER BY m) FROM generate_series(date_trunc('month', p_from::timestamp), p_to::timestamp, interval '1 month') m),
            -- The budget is for the whole clinic, so it is only compared with all branches together.
            'byCategory', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', c.name, 'amount', y.amount::text, 'budget', CASE WHEN p_branch IS NULL AND core.has_permission('branch.all') THEN (c.budget * v_months)::text END) ORDER BY y.amount DESC, c.name), '[]')
                             FROM (SELECT category, sum(amount) AS amount FROM x GROUP BY 1) y JOIN bill.expense_categories c ON c.tenant_id = v_t AND c.code = y.category WHERE y.amount <> 0),
            'byPayee', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', p.name, 'amount', y.amount::text) ORDER BY y.amount DESC, p.name), '[]') FROM (SELECT payee_id, sum(amount) AS amount FROM x WHERE payee_id IS NOT NULL GROUP BY 1) y JOIN bill.payees p ON p.tenant_id = v_t AND p.id = y.payee_id WHERE y.amount <> 0),
            'byMethod', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', m.name, 'amount', y.amount::text) ORDER BY y.amount DESC, m.name), '[]') FROM pays y JOIN bill.payment_methods m ON m.tenant_id = v_t AND m.id = y.method_id WHERE y.amount <> 0),
            'byBranch', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', b.name, 'amount', y.amount::text) ORDER BY y.amount DESC, b.name), '[]') FROM (SELECT branch_id, sum(amount) AS amount FROM x GROUP BY 1) y JOIN core.branches b ON b.id = y.branch_id WHERE y.amount <> 0)));
END $$;
RESET ROLE;

-- ---- The worker: writes the bills that are due today, as still to pay. Months the clinic was closed out are not made up for.
CREATE OR REPLACE FUNCTION sys.expenses_repeat() RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE r record; v_next date; n int := 0;
BEGIN
    FOR r IN SELECT x.*, (now() AT TIME ZONE b.timezone)::date AS today, t.status NOT IN ('suspended', 'closed', 'read_only') AND core.tenant_has_feature(t.id, 'expenses') AND b.archived_at IS NULL AS works
               FROM bill.expense_repeats x JOIN core.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id JOIN core.tenants t ON t.id = x.tenant_id
              WHERE x.archived_at IS NULL AND x.next_on <= (now() AT TIME ZONE b.timezone)::date ORDER BY x.next_on, x.id LIMIT 200 FOR UPDATE OF x SKIP LOCKED LOOP
        IF r.works THEN
            INSERT INTO bill.expenses (tenant_id, branch_id, day, category, payee_id, amount, due_on, note, repeat_id, source, idempotency_key, created_by)
            VALUES (r.tenant_id, r.branch_id, r.next_on, r.category, r.payee_id, r.amount, r.next_on, r.note, r.id, 'repeat', uuidv7(), r.created_by) ON CONFLICT DO NOTHING;
            INSERT INTO core.outbox (tenant_id, branch_id, event, payload) VALUES (r.tenant_id, r.branch_id, 'expense.changed', '{}');
            n := n + 1;
        END IF;
        v_next := r.next_on;
        LOOP
            v_next := (date_trunc('month', v_next::timestamp) + make_interval(months => r.every_months))::date;
            v_next := v_next + least(r.month_day, extract(day FROM (v_next::timestamp + interval '1 month' - interval '1 day'))::int) - 1;
            EXIT WHEN r.works OR v_next > r.today;
        END LOOP;
        UPDATE bill.expense_repeats SET next_on = v_next WHERE id = r.id;
    END LOOP;
    RETURN n;
END $$;
COMMIT;
