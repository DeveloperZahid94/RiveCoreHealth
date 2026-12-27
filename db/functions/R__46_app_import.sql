-- =============================================================================
-- Bringing a clinic in (CS-10, docs 10.6): files with patients, services, suppliers, items,
-- opening stock and open balances. Every row goes through the same functions as the screens.
-- Reviewing is the import itself, taken back at the end, so it cannot promise what would fail.
-- Owned by rivecore_exec, so bound by RLS. Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on

-- ---- Internal ---------------------------------------------------------------------------------------
BEGIN;
CREATE OR REPLACE FUNCTION core.assert_import(p_kind text) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_clinic_settings();
    CASE p_kind
        WHEN 'patients' THEN PERFORM core.assert_permission('patient.manage');
        WHEN 'services' THEN NULL;
        WHEN 'suppliers', 'stock' THEN PERFORM core.assert_stock('inventory.manage', true);
        WHEN 'items' THEN PERFORM core.assert_items('inventory.manage', true);
        WHEN 'balances' THEN PERFORM core.assert_feature('billing'); PERFORM core.assert_permission('billing.create');
        ELSE RAISE EXCEPTION 'Choose what the file holds' USING ERRCODE = 'RC400', HINT = 'invalid_input';
    END CASE;
END $$;

CREATE OR REPLACE FUNCTION core.import_problem(p_code text) RETURNS void
LANGUAGE plpgsql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$ BEGIN RAISE EXCEPTION 'This row cannot be brought in' USING ERRCODE = 'RC422', HINT = p_code; END $$;

CREATE OR REPLACE FUNCTION core.import_tax(p_name text) RETURNS uuid
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v uuid;
BEGIN
    IF p_name IS NULL THEN RETURN NULL; END IF;
    SELECT id INTO v FROM bill.tax_rates WHERE tenant_id = core.current_tenant() AND archived_at IS NULL AND lower(name) = lower(btrim(p_name));
    IF v IS NULL THEN PERFORM core.import_problem('tax_unknown'); END IF;
    RETURN v;
END $$;

-- One row of a file; returns what it became. For stock: the line of the delivery that all rows make together.
CREATE OR REPLACE FUNCTION core.import_row(p_kind text, p_place uuid, x jsonb, p_duplicates boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_patient patient.patients%ROWTYPE; v_ids uuid[]; r jsonb; m inv.medicines%ROWTYPE;
BEGIN
    IF p_kind = 'patients' THEN
        IF EXISTS (SELECT 1 FROM patient.patients WHERE tenant_id = v_t AND mrn = x ->> 'mrn') THEN PERFORM core.import_problem('number_taken'); END IF;
        -- Families share a telephone: only the same name with the same birthday or telephone counts here.
        IF NOT p_duplicates AND EXISTS (SELECT 1 FROM patient.patients p WHERE p.tenant_id = v_t AND p.merged_into IS NULL AND lower(p.full_name) = lower(btrim(x ->> 'fullName'))
                AND (p.birth_date = (x ->> 'birthDate')::date OR right(p.phone_digits, 9) = right(regexp_replace(x ->> 'phone', '\D', '', 'g'), 9))) THEN
            PERFORM core.import_problem('possible_duplicate');
        END IF;
        RETURN app.patient_save(NULL, NULL, x || jsonb_build_object('branchId', p_place, 'duplicateOk', true)) -> 'id';
    ELSIF p_kind = 'services' THEN
        RETURN app.service_save(NULL, NULL, x || jsonb_build_object('taxRateId', core.import_tax(x ->> 'tax'))) -> 'id';
    ELSIF p_kind = 'suppliers' THEN
        RETURN app.supplier_save(NULL, NULL, x) -> 'id';
    ELSIF p_kind = 'items' THEN
        -- Linked to the platform's list where there is one clear match: that makes the allergy check reliable.
        IF x ->> 'kind' = 'medicine' THEN
            SELECT * INTO m FROM inv.medicines WHERE is_active AND lower(generic_name) = lower(coalesce(x ->> 'genericName', x ->> 'name'))
               AND lower(replace(strength, ' ', '')) = lower(replace(x ->> 'strength', ' ', '')) AND lower(form) = lower(x ->> 'form');
        END IF;
        RETURN app.item_save(NULL, NULL, x || jsonb_build_object('taxRateId', core.import_tax(x ->> 'tax'), 'medicineCode', m.code, 'genericName', coalesce(x ->> 'genericName', m.generic_name),
                                                                 'prescriptionOnly', coalesce((x ->> 'prescriptionOnly')::boolean, m.prescription_only, false))) -> 'id';
    ELSIF p_kind = 'stock' THEN
        SELECT array_agg(id) INTO v_ids FROM inv.items WHERE tenant_id = v_t AND archived_at IS NULL AND lower(barcode) = lower(x ->> 'item');
        IF v_ids IS NULL THEN
            SELECT array_agg(id) INTO v_ids FROM inv.items WHERE tenant_id = v_t AND archived_at IS NULL AND lower(name) = lower(x ->> 'item')
               AND (x ->> 'strength' IS NULL OR lower(replace(strength, ' ', '')) = lower(replace(x ->> 'strength', ' ', ''))) AND (x ->> 'form' IS NULL OR lower(form) = lower(x ->> 'form'));
        END IF;
        IF v_ids IS NULL THEN PERFORM core.import_problem('item_unknown'); ELSIF cardinality(v_ids) > 1 THEN PERFORM core.import_problem('item_unclear'); END IF;
        IF NOT p_duplicates AND EXISTS (SELECT 1 FROM inv.batches b JOIN inv.stock_balances s ON s.tenant_id = v_t AND s.batch_id = b.id AND s.location_id = p_place AND s.quantity > 0
                WHERE b.tenant_id = v_t AND b.item_id = v_ids[1] AND lower(b.number) IS NOT DISTINCT FROM lower(x ->> 'number') AND b.expires_on IS NOT DISTINCT FROM (x ->> 'expiresOn')::date) THEN
            PERFORM core.import_problem('possible_duplicate');
        END IF;
        r := x || jsonb_build_object('itemId', v_ids[1], 'cost', round((x ->> 'quantity')::numeric * coalesce((x ->> 'unitCost')::numeric, 0), 2)::text);
        PERFORM app.goods_receipt_post(gen_random_uuid(), jsonb_build_object('locationId', p_place, 'lines', jsonb_build_array(r)));
        RETURN r;
    ELSE
        SELECT * INTO v_patient FROM patient.patients WHERE tenant_id = v_t AND upper(mrn) = upper(x ->> 'mrn');
        IF NOT FOUND THEN PERFORM core.import_problem('patient_unknown'); END IF;
        IF NOT p_duplicates AND EXISTS (SELECT 1 FROM bill.invoices WHERE tenant_id = v_t AND patient_id = v_patient.id AND kind = 'opening' AND status = 'issued' AND credited < total) THEN
            PERFORM core.import_problem('possible_duplicate');
        END IF;
        r := app.invoice_save(NULL, NULL, gen_random_uuid(), jsonb_build_object('branchId', p_place, 'patientId', v_patient.id, 'items', jsonb_build_array(jsonb_build_object(
                 'name', 'Opening balance' || coalesce(': ' || (x ->> 'note'), ''), 'quantity', '1', 'unitPrice', x ->> 'amount'))));
        UPDATE bill.invoices SET kind = 'opening' WHERE tenant_id = v_t AND id = (r ->> 'id')::uuid;
        PERFORM app.invoice_issue((r ->> 'id')::uuid, (SELECT version FROM bill.invoices WHERE tenant_id = v_t AND id = (r ->> 'id')::uuid));
        RETURN r -> 'id';
    END IF;
END $$;

SET LOCAL ROLE rivecore_exec;

-- p_rows: [{"n": 2, "x": {…}}], n is the row in the file. p_key NULL: only to review, nothing stays.
-- p_duplicates: also what looks as if it is there already. Rows with a problem are left out and named.
CREATE OR REPLACE FUNCTION app.import_run(p_kind text, p_place uuid, p_file text, p_rows jsonb, p_duplicates boolean, p_key uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); e jsonb; r jsonb; v_code text; v_state text; v_n int := 0; v_problems jsonb[] := '{}'; v_rows int[] := '{}'; v_done jsonb[] := '{}'; v_batch core.import_batches%ROWTYPE; v_doc uuid; v_top bigint;
BEGIN
    PERFORM core.assert_import(p_kind);
    IF jsonb_array_length(p_rows) > 5000 THEN RAISE EXCEPTION 'At most 5000 rows in one file' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
    IF p_kind IN ('patients', 'balances') THEN PERFORM core.assert_branch(p_place); ELSIF p_kind = 'stock' THEN p_place := (core.my_location(p_place)).id; ELSE p_place := NULL; END IF;
    -- One import at a time in a clinic; a repeated click finds the first one's result.
    -- It does not wait: a waiting import would hold a connection that others need.
    IF NOT pg_try_advisory_xact_lock(hashtextextended('import' || v_t, 0)) THEN RAISE EXCEPTION 'Another file is being brought in. Please wait until it is done.' USING ERRCODE = 'RC409', HINT = 'import_running'; END IF;
    SELECT * INTO v_batch FROM core.import_batches WHERE tenant_id = v_t AND idempotency_key = p_key;
    IF FOUND THEN RETURN jsonb_build_object('id', v_batch.id, 'ready', v_batch.rows, 'problems', '[]'::jsonb); END IF;
    BEGIN
        IF p_kind = 'patients' THEN -- numbers of our own series that the file brings are not given out again
            SELECT max(substr(q ->> 'mrn', length(s.prefix) + 1)::bigint) INTO v_top FROM core.number_sequences s, jsonb_path_query(p_rows, '$[*].x') q
             WHERE s.tenant_id = v_t AND s.kind = 'patient' AND starts_with(q ->> 'mrn', s.prefix) AND substr(q ->> 'mrn', length(s.prefix) + 1) ~ '^\d{1,9}$';
            UPDATE core.number_sequences SET next_value = v_top + 1 WHERE tenant_id = v_t AND kind = 'patient' AND next_value <= v_top;
        END IF;
        FOR e IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
            BEGIN
                r := core.import_row(p_kind, p_place, e -> 'x', p_duplicates);
                -- Stock is only tried here; all good rows become one delivery below.
                IF p_kind = 'stock' THEN RAISE EXCEPTION USING ERRCODE = 'RX001'; END IF;
            EXCEPTION
                WHEN SQLSTATE 'RX001' THEN NULL;
                WHEN SQLSTATE 'RC400' OR SQLSTATE 'RC404' OR SQLSTATE 'RC409' OR SQLSTATE 'RC422' OR data_exception OR integrity_constraint_violation THEN
                    GET STACKED DIAGNOSTICS v_code = PG_EXCEPTION_HINT, v_state = RETURNED_SQLSTATE;
                    v_problems := v_problems || jsonb_build_object('row', e -> 'n', 'field', NULL, 'code', CASE WHEN v_state LIKE 'RC%' THEN v_code ELSE 'invalid_input' END);
                    CONTINUE;
            END;
            v_n := v_n + 1; v_rows := v_rows || (e ->> 'n')::int; v_done := v_done || r;
        END LOOP;
        IF p_key IS NULL THEN RAISE EXCEPTION USING ERRCODE = 'RX001'; END IF;
        IF v_n = 0 THEN RAISE EXCEPTION 'No row of this file can be brought in' USING ERRCODE = 'RC422', HINT = 'nothing_to_import'; END IF;
        INSERT INTO core.import_batches (tenant_id, kind, file_name, branch_id, location_id, rows, idempotency_key, created_by)
        VALUES (v_t, p_kind, p_file, CASE WHEN p_kind <> 'stock' THEN p_place END, CASE WHEN p_kind = 'stock' THEN p_place END, v_n, p_key, core.current_user_id()) RETURNING * INTO v_batch;
        IF p_kind = 'stock' THEN
            v_doc := app.goods_receipt_post(p_key, jsonb_build_object('locationId', p_place, 'reference', left(p_file, 60), 'lines', to_jsonb(v_done)));
            INSERT INTO core.import_rows (tenant_id, record_id, batch_id, row_no)
            SELECT v_t, l.batch_id, v_batch.id, v_rows[row_number() OVER (ORDER BY l.id)] FROM inv.stock_ledger l WHERE l.tenant_id = v_t AND l.document_id = v_doc;
        ELSE
            INSERT INTO core.import_rows (tenant_id, record_id, batch_id, row_no) SELECT v_t, (d #>> '{}')::uuid, v_batch.id, n FROM unnest(v_done, v_rows) u (d, n);
        END IF;
        PERFORM core.audit('import.done', 'import', v_batch.id, jsonb_build_object('kind', p_kind, 'rows', v_n), v_batch.branch_id);
    EXCEPTION WHEN SQLSTATE 'RX001' THEN NULL; -- reviewed: everything above is taken back
    END;
    RETURN jsonb_build_object('id', v_batch.id, 'ready', v_n, 'problems', to_jsonb(v_problems));
END $$;

CREATE OR REPLACE FUNCTION app.import_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_permission('settings.manage');
    PERFORM core.assert_permission('branch.all');
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'kind', b.kind, 'file', b.file_name, 'rows', b.rows, 'undone', b.undone, 'at', b.created_at, 'undoneAt', b.undone_at,
                        'by', (SELECT u.full_name FROM core.users u WHERE u.tenant_id = v_t AND u.id = b.created_by)) ORDER BY b.id DESC), '[]')
              FROM (SELECT * FROM core.import_batches WHERE tenant_id = v_t ORDER BY id DESC LIMIT 100) b);
END $$;

-- Takes back every row that nobody used since. A used one stays, and is counted for the person to look at.
CREATE OR REPLACE FUNCTION app.import_undo(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); b core.import_batches%ROWTYPE; i bill.invoices%ROWTYPE; v uuid; v_gone uuid[] := '{}'; v_lines jsonb; v_left int;
BEGIN
    SELECT * INTO b FROM core.import_batches WHERE tenant_id = v_t AND id = p_id;
    PERFORM core.assert_import(coalesce(b.kind, 'services'));
    IF b.id IS NULL THEN PERFORM core.raise_stale(false, 'import'); END IF;
    IF NOT pg_try_advisory_xact_lock(hashtextextended('import' || v_t, 0)) THEN RAISE EXCEPTION 'Another file is being brought in. Please wait until it is done.' USING ERRCODE = 'RC409', HINT = 'import_running'; END IF;
    IF b.kind = 'stock' THEN
        -- The history of stock is never erased: what is untouched is counted out again.
        SELECT jsonb_agg(jsonb_build_object('batchId', r.record_id, 'quantity', '0')), array_agg(r.record_id) INTO v_lines, v_gone FROM core.import_rows r
         WHERE r.tenant_id = v_t AND r.batch_id = b.id AND (SELECT count(*) FROM inv.stock_ledger l WHERE l.tenant_id = v_t AND l.batch_id = r.record_id) = 1;
        IF v_lines IS NOT NULL THEN PERFORM app.adjustment_post(gen_random_uuid(), jsonb_build_object('locationId', b.location_id, 'reason', 'count', 'note', left('Import undone: ' || b.file_name, 300), 'lines', v_lines)); END IF;
    ELSIF b.kind = 'balances' THEN
        FOR i IN SELECT x.* FROM bill.invoices x JOIN core.import_rows r ON r.tenant_id = v_t AND r.record_id = x.id WHERE x.tenant_id = v_t AND r.batch_id = b.id AND x.paid = 0 AND x.credited = 0 AND x.status = 'issued' ORDER BY x.id LOOP
            PERFORM app.credit_note_issue(i.id, gen_random_uuid(), jsonb_build_object('reason', left('Import undone: ' || b.file_name, 300), 'items', (
                SELECT jsonb_agg(jsonb_build_object('itemId', l.id, 'amount', l.total::text)) FROM bill.invoice_items l WHERE l.tenant_id = v_t AND l.invoice_id = i.id)));
            v_gone := v_gone || i.id;
        END LOOP;
    ELSE
        FOR v IN SELECT record_id FROM core.import_rows WHERE tenant_id = v_t AND batch_id = b.id ORDER BY row_no LOOP
            BEGIN
                CASE b.kind
                    WHEN 'patients' THEN
                        DELETE FROM patient.identifiers WHERE tenant_id = v_t AND patient_id = v;
                        DELETE FROM patient.contacts WHERE tenant_id = v_t AND patient_id = v;
                        DELETE FROM patient.patients WHERE tenant_id = v_t AND id = v;
                    WHEN 'services' THEN
                        DELETE FROM clinic.practitioner_services WHERE tenant_id = v_t AND service_id = v;
                        DELETE FROM clinic.services WHERE tenant_id = v_t AND id = v;
                    WHEN 'suppliers' THEN DELETE FROM inv.suppliers WHERE tenant_id = v_t AND id = v;
                    ELSE DELETE FROM inv.items WHERE tenant_id = v_t AND id = v;
                END CASE;
                v_gone := v_gone || v;
            EXCEPTION WHEN foreign_key_violation THEN NULL; -- used since
            END;
        END LOOP;
    END IF;
    DELETE FROM core.import_rows WHERE tenant_id = v_t AND batch_id = b.id AND record_id = ANY (v_gone);
    SELECT count(*) INTO v_left FROM core.import_rows WHERE tenant_id = v_t AND batch_id = b.id;
    UPDATE core.import_batches SET undone = rows - v_left, undone_at = now() WHERE tenant_id = v_t AND id = b.id;
    PERFORM core.audit('import.undone', 'import', b.id, jsonb_build_object('kind', b.kind, 'rows', coalesce(cardinality(v_gone), 0), 'kept', v_left), b.branch_id);
    RETURN jsonb_build_object('undone', coalesce(cardinality(v_gone), 0), 'kept', v_left);
END $$;
COMMIT;
