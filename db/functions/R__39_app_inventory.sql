-- =============================================================================
-- Items, places, suppliers, stock and purchasing (docs 1.7, IN-1 to IN-12; rules I-1 to I-9).
-- Only core.stock_move changes a balance, and it always writes the ledger too. Rows of one item
-- are locked in the order in which they are used, so two people cannot both take the last one.
-- Owned by rivecore_exec, so bound by RLS. Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on

-- ---- Internal, SECURITY INVOKER: under RLS as the calling function's owner -----------------------
BEGIN;
CREATE OR REPLACE FUNCTION core.item_label(i inv.items) RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT concat_ws(' ', i.name, i.strength, i.form) $$;

CREATE OR REPLACE FUNCTION core.assert_stock(p_permission text, p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_write THEN PERFORM core.assert_tenant_writable(); ELSE PERFORM core.assert_tenant_readable(); END IF;
    PERFORM core.assert_feature('inventory');
    PERFORM core.assert_permission(p_permission);
END $$;

-- A place in one of my branches.
CREATE OR REPLACE FUNCTION core.my_location(p_id uuid) RETURNS inv.stock_locations
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE l inv.stock_locations%ROWTYPE;
BEGIN
    SELECT * INTO l FROM inv.stock_locations WHERE tenant_id = core.current_tenant() AND id = p_id AND archived_at IS NULL AND branch_id = ANY (core.my_branch_ids());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'stock location'); END IF;
    RETURN l;
END $$;

-- The one way stock changes (I-1). Exactly one of p_document and p_line, or both for a return.
CREATE OR REPLACE FUNCTION core.stock_move(l inv.stock_locations, p_batch uuid, p_quantity numeric, p_kind text, p_document uuid, p_line uuid) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_item uuid; v_balance numeric;
BEGIN
    SELECT item_id INTO v_item FROM inv.batches WHERE tenant_id = l.tenant_id AND id = p_batch;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'batch'); END IF;
    INSERT INTO inv.stock_balances (tenant_id, location_id, batch_id, item_id) VALUES (l.tenant_id, l.id, p_batch, v_item) ON CONFLICT DO NOTHING;
    SELECT quantity + p_quantity INTO v_balance FROM inv.stock_balances WHERE tenant_id = l.tenant_id AND location_id = l.id AND batch_id = p_batch FOR UPDATE;
    IF v_balance < 0 THEN
        RAISE EXCEPTION 'Only % of % is left in this batch', trim_scale(v_balance - p_quantity), (SELECT core.item_label(i) FROM inv.items i WHERE i.tenant_id = l.tenant_id AND i.id = v_item) USING ERRCODE = 'RC422', HINT = 'insufficient_stock';
    END IF;
    UPDATE inv.stock_balances SET quantity = v_balance WHERE tenant_id = l.tenant_id AND location_id = l.id AND batch_id = p_batch;
    INSERT INTO inv.stock_ledger (tenant_id, branch_id, location_id, item_id, batch_id, kind, quantity, balance, day, document_id, dispensation_item_id, created_by)
    VALUES (l.tenant_id, l.branch_id, l.id, v_item, p_batch, p_kind, p_quantity, v_balance, core.branch_today(l.branch_id), p_document, p_line, core.current_user_id());
END $$;

-- One change of an item at a time, in the same order everywhere: two people who move the same things can never block each
-- other for good, and a request sent twice finds the first one. Call it before looking for the key.
CREATE OR REPLACE FUNCTION core.stock_lock(p_lines jsonb) RETURNS void
LANGUAGE sql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT 1 FROM inv.items WHERE tenant_id = core.current_tenant()
       AND id IN (SELECT coalesce((e ->> 'itemId')::uuid, (SELECT b.item_id FROM inv.batches b WHERE b.tenant_id = core.current_tenant() AND b.id = (e ->> 'batchId')::uuid)) FROM jsonb_array_elements(p_lines) e)
     ORDER BY id FOR NO KEY UPDATE
$$;

-- Which batches a quantity comes from: earliest expiry first, never an expired one (I-4). Locks them.
CREATE OR REPLACE FUNCTION core.stock_pick(l inv.stock_locations, p_item uuid, p_batch uuid, p_quantity numeric) RETURNS TABLE (batch_id uuid, quantity numeric)
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE r record; v_left numeric := p_quantity; v_day date := core.branch_today(l.branch_id); v_name text;
BEGIN
    SELECT core.item_label(i) INTO v_name FROM inv.items i WHERE i.tenant_id = l.tenant_id AND i.id = p_item;
    IF NOT FOUND OR (p_batch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM inv.batches b WHERE b.tenant_id = l.tenant_id AND b.id = p_batch AND b.item_id = p_item)) THEN PERFORM core.raise_stale(false, 'item'); END IF;
    IF p_batch IS NOT NULL AND EXISTS (SELECT 1 FROM inv.batches b WHERE b.tenant_id = l.tenant_id AND b.id = p_batch AND b.expires_on < v_day) THEN
        RAISE EXCEPTION 'This batch of % has expired', v_name USING ERRCODE = 'RC422', HINT = 'batch_expired';
    END IF;
    FOR r IN SELECT s.batch_id AS id, s.quantity AS q FROM inv.stock_balances s JOIN inv.batches b ON b.tenant_id = s.tenant_id AND b.id = s.batch_id
              WHERE s.tenant_id = l.tenant_id AND s.location_id = l.id AND s.item_id = p_item AND s.quantity > 0 AND (p_batch IS NULL OR b.id = p_batch) AND (b.expires_on IS NULL OR b.expires_on >= v_day)
              ORDER BY b.expires_on NULLS LAST, b.id FOR UPDATE OF s LOOP
        EXIT WHEN v_left <= 0;
        batch_id := r.id; quantity := least(r.q, v_left); v_left := v_left - quantity;
        RETURN NEXT;
    END LOOP;
    IF v_left > 0 THEN
        RAISE EXCEPTION 'Only % of % can be used here', trim_scale(p_quantity - v_left), v_name USING ERRCODE = 'RC422', HINT = 'insufficient_stock';
    END IF;
END $$;

-- Each item a branch keeps or has kept. quantity: what can still be used. The clinic is a parameter, because the worker asks too.
CREATE OR REPLACE FUNCTION core.branch_stock(p_tenant uuid, p_branch uuid)
RETURNS TABLE (item_id uuid, quantity numeric, near numeric, expired numeric, value numeric, next_expiry date, low boolean)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT i.id, x.quantity, x.near, x.expired, x.value, x.next_expiry, coalesce(x.quantity <= i.reorder_level, false)
      FROM (SELECT (now() AT TIME ZONE b.timezone)::date AS day, (core.tenant_settings(p_tenant) #>> '{inventory,expiryDays}')::int AS days FROM core.branches b WHERE b.tenant_id = p_tenant AND b.id = p_branch) c
      CROSS JOIN LATERAL (
        SELECT s.item_id, coalesce(sum(s.quantity) FILTER (WHERE b.expires_on IS NULL OR b.expires_on >= c.day), 0) AS quantity,
               coalesce(sum(s.quantity) FILTER (WHERE b.expires_on BETWEEN c.day AND c.day + c.days), 0) AS near, coalesce(sum(s.quantity) FILTER (WHERE b.expires_on < c.day), 0) AS expired,
               sum(s.quantity * b.unit_cost) AS value, min(b.expires_on) FILTER (WHERE s.quantity > 0 AND b.expires_on >= c.day) AS next_expiry
          FROM inv.stock_locations l JOIN inv.stock_balances s ON s.tenant_id = p_tenant AND s.location_id = l.id JOIN inv.batches b ON b.tenant_id = p_tenant AND b.id = s.batch_id
         WHERE l.tenant_id = p_tenant AND l.branch_id = p_branch GROUP BY s.item_id) x
      JOIN inv.items i ON i.tenant_id = p_tenant AND i.id = x.item_id WHERE i.archived_at IS NULL OR x.value > 0
$$;

-- What a batch in a place looks like on the screen.
CREATE OR REPLACE FUNCTION core.batch_line(s inv.stock_balances) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', b.id, 'number', b.number, 'expiresOn', b.expires_on, 'quantity', trim_scale(s.quantity)::text, 'locationId', l.id, 'location', l.name,
        'unitCost', trim_scale(b.unit_cost)::text, 'price', coalesce(b.price, i.price)::text, 'supplier', (SELECT name FROM inv.suppliers x WHERE x.tenant_id = s.tenant_id AND x.id = b.supplier_id),
        'state', CASE WHEN b.expires_on < core.branch_today(l.branch_id) THEN 'expired'
                      WHEN b.expires_on <= core.branch_today(l.branch_id) + (core.tenant_settings(s.tenant_id) #>> '{inventory,expiryDays}')::int THEN 'near' ELSE 'ok' END)
      FROM inv.batches b JOIN inv.items i ON i.tenant_id = s.tenant_id AND i.id = b.item_id JOIN inv.stock_locations l ON l.tenant_id = s.tenant_id AND l.id = s.location_id
     WHERE b.tenant_id = s.tenant_id AND b.id = s.batch_id
$$;

-- An item as it is picked in one place, with its batches in the order they will be used.
CREATE OR REPLACE FUNCTION core.item_here(i inv.items, l inv.stock_locations, p_patient uuid) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', i.id, 'name', core.item_label(i), 'genericName', i.generic_name, 'kind', i.kind, 'unit', i.unit, 'packSize', i.pack_size, 'barcode', i.barcode, 'price', i.price::text,
        'taxRate', coalesce((SELECT trim_scale(r.rate)::text FROM bill.tax_rates r WHERE r.tenant_id = i.tenant_id AND r.id = i.tax_rate_id), '0'),
        'prescriptionOnly', i.prescription_only, 'controlled', i.controlled,
        'quantity', trim_scale(coalesce((SELECT sum(s.quantity) FROM inv.stock_balances s JOIN inv.batches b ON b.tenant_id = s.tenant_id AND b.id = s.batch_id
                                 WHERE s.tenant_id = i.tenant_id AND s.location_id = l.id AND s.item_id = i.id AND (b.expires_on IS NULL OR b.expires_on >= core.branch_today(l.branch_id))), 0))::text,
        'batches', (SELECT coalesce(jsonb_agg(core.batch_line(s) ORDER BY b.expires_on NULLS LAST, b.id), '[]') FROM inv.stock_balances s JOIN inv.batches b ON b.tenant_id = s.tenant_id AND b.id = s.batch_id
                     WHERE s.tenant_id = i.tenant_id AND s.location_id = l.id AND s.item_id = i.id AND s.quantity > 0),
        'allergies', CASE WHEN p_patient IS NULL OR i.kind <> 'medicine' THEN '[]' ELSE to_jsonb(core.allergy_matches(p_patient, i.medicine_code, core.item_label(i))) END)
$$;

CREATE OR REPLACE FUNCTION core.order_status(o inv.purchase_orders) RETURNS text
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE WHEN o.status IN ('approved', 'sent') AND EXISTS (SELECT 1 FROM inv.purchase_order_items x WHERE x.tenant_id = o.tenant_id AND x.order_id = o.id AND x.received > 0) THEN 'partly_received' ELSE o.status END
$$;

-- A document of stock with its lines. A transfer shows them once, as sent.
CREATE OR REPLACE FUNCTION core.document_line(d inv.stock_documents) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT core.local_time(d.created_at, core.branch_tz(d.branch_id)) || jsonb_build_object('id', d.id, 'kind', d.kind, 'location', l.name, 'branch', b.name, 'toLocation', tl.name, 'toBranch', tb.name, 'reason', d.reason,
        'reference', d.reference, 'note', d.note, 'cost', d.cost::text, 'supplier', (SELECT name FROM inv.suppliers s WHERE s.tenant_id = d.tenant_id AND s.id = d.supplier_id),
        'orderId', d.order_id, 'order', (SELECT number FROM inv.purchase_orders o WHERE o.tenant_id = d.tenant_id AND o.id = d.order_id),
        'by', (SELECT full_name FROM core.users u WHERE u.tenant_id = d.tenant_id AND u.id = d.created_by), 'receivedBy', (SELECT full_name FROM core.users u WHERE u.tenant_id = d.tenant_id AND u.id = d.received_by),
        'waiting', d.kind = 'transfer' AND d.received_at IS NULL, 'canReceive', d.kind = 'transfer' AND d.received_at IS NULL AND d.to_branch_id = ANY (core.my_branch_ids()),
        'items', (SELECT count(DISTINCT x.item_id) FROM inv.stock_ledger x WHERE x.tenant_id = d.tenant_id AND x.document_id = d.id))
      FROM inv.stock_locations l JOIN core.branches b ON b.tenant_id = l.tenant_id AND b.id = l.branch_id
      LEFT JOIN inv.stock_locations tl ON tl.tenant_id = d.tenant_id AND tl.id = d.to_location_id LEFT JOIN core.branches tb ON tb.tenant_id = d.tenant_id AND tb.id = d.to_branch_id
     WHERE l.tenant_id = d.tenant_id AND l.id = d.location_id
$$;

SET LOCAL ROLE rivecore_exec;

-- ---- Lists the screens choose from --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.inventory_options_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_stock(CASE WHEN core.has_permission('inventory.view') THEN 'inventory.view' ELSE 'pharmacy.dispense' END, false);
    RETURN jsonb_build_object('expiryDays', (core.tenant_settings(v_t) #>> '{inventory,expiryDays}')::int,
        -- All places of the clinic, because a transfer can go to a branch one does not work in.
        'locations', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'version', l.version, 'name', l.name, 'kind', l.kind, 'branchId', b.id, 'branch', b.name, 'mine', b.id = ANY (core.my_branch_ids())) ORDER BY b.name, (l.kind <> 'pharmacy'), lower(l.name)), '[]')
                        FROM inv.stock_locations l JOIN core.branches b ON b.tenant_id = v_t AND b.id = l.branch_id AND b.archived_at IS NULL WHERE l.tenant_id = v_t AND l.archived_at IS NULL),
        'suppliers', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'version', version, 'name', name, 'contact', contact, 'phone', phone, 'email', email, 'address', address) ORDER BY lower(name)), '[]') FROM inv.suppliers WHERE tenant_id = v_t AND archived_at IS NULL),
        'taxes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'rate', trim_scale(rate)::text) ORDER BY lower(name)), '[]') FROM bill.tax_rates WHERE tenant_id = v_t AND archived_at IS NULL),
        'categories', (SELECT coalesce(jsonb_agg(c ORDER BY lower(c)), '[]') FROM (SELECT DISTINCT category AS c FROM inv.items WHERE tenant_id = v_t AND archived_at IS NULL AND category IS NOT NULL) x));
END $$;

CREATE OR REPLACE FUNCTION app.location_save(p_id uuid, p_version int, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); l inv.stock_locations%ROWTYPE; v_archive boolean := coalesce((p_data ->> 'archived')::boolean, false);
BEGIN
    PERFORM core.assert_stock('inventory.manage', true);
    IF p_id IS NULL THEN
        PERFORM core.assert_branch((p_data ->> 'branchId')::uuid);
        INSERT INTO inv.stock_locations (tenant_id, branch_id, name, kind) VALUES (v_t, (p_data ->> 'branchId')::uuid, btrim(p_data ->> 'name'), p_data ->> 'kind') RETURNING * INTO l;
    ELSE
        l := core.my_location(p_id);
        PERFORM 1 FROM inv.stock_locations WHERE tenant_id = v_t AND id = l.id FOR UPDATE; -- waits for a delivery that is being posted here
        IF v_archive AND (EXISTS (SELECT 1 FROM inv.stock_balances WHERE tenant_id = v_t AND location_id = l.id AND quantity > 0) OR EXISTS (SELECT 1 FROM inv.stock_documents WHERE tenant_id = v_t AND to_location_id = l.id AND received_at IS NULL)) THEN
            RAISE EXCEPTION 'Move the stock away first' USING ERRCODE = 'RC422', HINT = 'location_in_use';
        END IF;
        UPDATE inv.stock_locations SET name = btrim(p_data ->> 'name'), kind = p_data ->> 'kind', archived_at = CASE WHEN v_archive THEN now() END WHERE tenant_id = v_t AND id = l.id AND version = p_version RETURNING * INTO l;
        IF NOT FOUND THEN PERFORM core.raise_stale(true, 'stock location'); END IF;
    END IF;
    PERFORM core.audit('stock_location.saved', 'stock_location', l.id, jsonb_build_object('name', l.name, 'archived', v_archive), l.branch_id);
    RETURN jsonb_build_object('id', l.id, 'version', l.version);
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'There is a place with this name already' USING ERRCODE = 'RC409', HINT = 'duplicate';
END $$;

CREATE OR REPLACE FUNCTION app.supplier_save(p_id uuid, p_version int, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); s inv.suppliers%ROWTYPE;
BEGIN
    PERFORM core.assert_stock('inventory.manage', true);
    IF p_id IS NULL THEN
        INSERT INTO inv.suppliers (tenant_id, name, contact, phone, email, address) VALUES (v_t, btrim(p_data ->> 'name'), p_data ->> 'contact', p_data ->> 'phone', p_data ->> 'email', p_data ->> 'address') RETURNING * INTO s;
    ELSE
        UPDATE inv.suppliers SET name = btrim(p_data ->> 'name'), contact = p_data ->> 'contact', phone = p_data ->> 'phone', email = p_data ->> 'email', address = p_data ->> 'address', archived_at = CASE WHEN (p_data ->> 'archived')::boolean THEN now() END
         WHERE tenant_id = v_t AND id = p_id AND version = p_version AND archived_at IS NULL RETURNING * INTO s;
        IF NOT FOUND THEN PERFORM core.raise_stale(EXISTS (SELECT 1 FROM inv.suppliers WHERE tenant_id = v_t AND id = p_id AND archived_at IS NULL), 'supplier'); END IF;
    END IF;
    PERFORM core.audit('supplier.saved', 'supplier', s.id, jsonb_build_object('name', s.name, 'archived', s.archived_at IS NOT NULL));
    RETURN jsonb_build_object('id', s.id, 'version', s.version);
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'There is a supplier with this name already' USING ERRCODE = 'RC409', HINT = 'duplicate';
END $$;

-- ---- Items (IN-1) -----------------------------------------------------------------------------------------
-- Every word must be in the item. One page of 25, and how many there are.
DROP FUNCTION IF EXISTS app.item_list(); -- it had no pages before
CREATE OR REPLACE FUNCTION app.item_list(p_text text, p_offset int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_words text[] := regexp_split_to_array(lower(btrim(coalesce(p_text, ''))), '\s+');
BEGIN
    PERFORM core.assert_items('inventory.view', false);
    RETURN (WITH hit AS (SELECT * FROM inv.items x WHERE x.tenant_id = core.current_tenant() AND x.archived_at IS NULL
                            AND (SELECT bool_and(strpos(lower(concat_ws(' ', x.name, x.generic_name, x.strength, x.form, x.category, x.barcode)), w) > 0) FROM unnest(v_words) w))
            SELECT jsonb_build_object('total', (SELECT count(*) FROM hit), 'rows', coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'version', i.version, 'kind', i.kind, 'name', i.name, 'genericName', i.generic_name, 'strength', i.strength, 'form', i.form,
                        'medicineCode', i.medicine_code, 'prescriptionOnly', i.prescription_only, 'controlled', i.controlled, 'category', i.category, 'unit', i.unit, 'packSize', i.pack_size, 'barcode', i.barcode,
                        'price', i.price::text, 'taxRateId', i.tax_rate_id, 'reorderLevel', trim_scale(i.reorder_level)::text) ORDER BY lower(i.name), i.strength, i.id), '[]'))
              FROM (SELECT * FROM hit ORDER BY lower(name), strength, id LIMIT 25 OFFSET p_offset) i);
END $$;

-- p_id NULL: adds. With a code of the platform's list the allergy check knows the medicine.
CREATE OR REPLACE FUNCTION app.item_save(p_id uuid, p_version int, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); i inv.items%ROWTYPE; v_unit text := coalesce(nullif(btrim(p_data ->> 'unit'), ''), 'piece'); v_archive boolean := coalesce((p_data ->> 'archived')::boolean, false);
        v_controlled boolean := coalesce((p_data ->> 'controlled')::boolean, false) AND p_data ->> 'kind' = 'medicine';
BEGIN
    PERFORM core.assert_items('inventory.manage', true);
    IF p_id IS NULL THEN
        INSERT INTO inv.items (tenant_id, name, kind) VALUES (v_t, gen_random_uuid()::text, 'medicine') RETURNING * INTO i; -- filled in below
        p_version := i.version;
    ELSE
        SELECT * INTO i FROM inv.items WHERE tenant_id = v_t AND id = p_id AND archived_at IS NULL FOR UPDATE;
        IF NOT FOUND OR i.version <> p_version THEN PERFORM core.raise_stale(i.id IS NOT NULL, 'item'); END IF;
        IF i.unit <> v_unit AND EXISTS (SELECT 1 FROM inv.batches WHERE tenant_id = v_t AND item_id = i.id) THEN
            RAISE EXCEPTION 'The unit cannot change once there was stock' USING ERRCODE = 'RC422', HINT = 'item_unit_used';
        END IF;
        IF v_archive AND EXISTS (SELECT 1 FROM inv.stock_balances WHERE tenant_id = v_t AND item_id = i.id AND quantity > 0) THEN
            RAISE EXCEPTION 'There is still stock of this item' USING ERRCODE = 'RC422', HINT = 'item_in_stock';
        END IF;
    END IF;
    UPDATE inv.items SET kind = p_data ->> 'kind', name = btrim(p_data ->> 'name'), generic_name = p_data ->> 'genericName', strength = p_data ->> 'strength', form = p_data ->> 'form', medicine_code = p_data ->> 'medicineCode',
           prescription_only = coalesce((p_data ->> 'prescriptionOnly')::boolean, false) OR v_controlled, controlled = v_controlled, category = nullif(btrim(p_data ->> 'category'), ''), unit = v_unit,
           pack_size = coalesce((p_data ->> 'packSize')::int, 1), barcode = nullif(btrim(p_data ->> 'barcode'), ''), price = (p_data ->> 'price')::numeric, tax_rate_id = (p_data ->> 'taxRateId')::uuid,
           reorder_level = (p_data ->> 'reorderLevel')::numeric, archived_at = CASE WHEN v_archive THEN now() END
     WHERE tenant_id = v_t AND id = i.id RETURNING * INTO i;
    PERFORM core.audit('item.saved', 'item', i.id, jsonb_build_object('name', i.name, 'price', i.price::text, 'controlled', i.controlled, 'archived', v_archive));
    RETURN jsonb_build_object('id', i.id, 'version', i.version);
EXCEPTION
    WHEN unique_violation THEN RAISE EXCEPTION 'This name or barcode is already in the list' USING ERRCODE = 'RC409', HINT = 'duplicate';
    WHEN foreign_key_violation THEN RAISE EXCEPTION 'Choose a medicine and a tax from the lists' USING ERRCODE = 'RC400', HINT = 'invalid_input';
END $$;

-- To pick or scan: with what is in one place. A barcode matches exactly and comes alone (IN-12).
CREATE OR REPLACE FUNCTION app.item_search(p_location uuid, p_text text, p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); l inv.stock_locations%ROWTYPE; v_text text := lower(btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g'))); v jsonb;
BEGIN
    PERFORM core.assert_stock(CASE WHEN core.has_permission('inventory.view') THEN 'inventory.view' ELSE 'pharmacy.dispense' END, false);
    l := core.my_location(p_location);
    IF p_patient IS NOT NULL THEN
        PERFORM core.assert_permission('pharmacy.dispense');
        PERFORM core.assert_patient_open(p_patient);
    END IF;
    IF length(v_text) < 2 THEN RETURN '[]'; END IF;
    SELECT jsonb_build_array(core.item_here(i, l, p_patient)) INTO v FROM inv.items i WHERE i.tenant_id = v_t AND i.archived_at IS NULL AND lower(i.barcode) = v_text;
    IF v IS NOT NULL THEN RETURN v; END IF;
    RETURN (SELECT coalesce(jsonb_agg(core.item_here(i, l, p_patient) ORDER BY x.first, x.label), '[]') FROM (
        SELECT i.id, core.item_label(i) AS label, (NOT starts_with(lower(i.name), v_text))::int AS first FROM inv.items i
         WHERE i.tenant_id = v_t AND i.archived_at IS NULL AND (SELECT bool_and(strpos(lower(concat_ws(' ', i.name, i.strength, i.form, i.generic_name, i.category)), w) > 0) FROM unnest(string_to_array(v_text, ' ')) w)
         ORDER BY 3, 2 LIMIT 20) x JOIN inv.items i ON i.tenant_id = v_t AND i.id = x.id);
END $$;

-- ---- Stock on hand ---------------------------------------------------------------------------------------------
-- view: all, low, expiring or expired (IN-10, IN-11).
DROP FUNCTION IF EXISTS app.stock_get(uuid, text, text); -- it had no pages before
CREATE OR REPLACE FUNCTION app.stock_get(p_branch uuid, p_view text, p_text text, p_offset int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_text text := lower(btrim(coalesce(p_text, '')));
BEGIN
    PERFORM core.assert_stock('inventory.view', false);
    PERFORM core.assert_branch(p_branch);
    RETURN (
        WITH st AS MATERIALIZED (SELECT * FROM core.branch_stock(v_t, p_branch)),
        hit AS (SELECT i.*, st.quantity, st.near, st.expired, st.value, st.next_expiry, coalesce(st.low, false) AS low, core.item_label(i) AS label
                  FROM inv.items i LEFT JOIN st ON st.item_id = i.id
                 WHERE i.tenant_id = v_t AND (i.archived_at IS NULL OR st.value > 0)
                   AND CASE p_view WHEN 'low' THEN st.low WHEN 'expiring' THEN st.near > 0 WHEN 'expired' THEN st.expired > 0 ELSE true END
                   AND (v_text = '' OR lower(i.barcode) = v_text OR strpos(lower(concat_ws(' ', i.name, i.strength, i.form, i.generic_name, i.category)), v_text) > 0)),
        page AS (SELECT * FROM hit ORDER BY lower(label), id LIMIT 25 OFFSET p_offset)
        SELECT jsonb_build_object('value', (SELECT round(coalesce(sum(value), 0), 2)::text FROM st), 'low', (SELECT count(*) FROM st WHERE low), 'expiring', (SELECT count(*) FROM st WHERE near > 0), 'expired', (SELECT count(*) FROM st WHERE expired > 0),
            'total', (SELECT count(*) FROM hit),
            'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.label, 'category', p.category, 'unit', p.unit, 'packSize', p.pack_size, 'price', p.price::text, 'reorderLevel', trim_scale(p.reorder_level)::text,
                                'quantity', trim_scale(coalesce(p.quantity, 0))::text, 'near', trim_scale(coalesce(p.near, 0))::text, 'expired', trim_scale(coalesce(p.expired, 0))::text, 'value', round(coalesce(p.value, 0), 2)::text,
                                'nextExpiry', p.next_expiry, 'low', p.low) ORDER BY lower(p.label), p.id), '[]') FROM page p)));
END $$;

-- One item in one branch: its batches, and what happened to it, newest first.
CREATE OR REPLACE FUNCTION app.item_stock_get(p_item uuid, p_branch uuid, p_before uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); i inv.items%ROWTYPE; v_rows jsonb;
BEGIN
    PERFORM core.assert_stock('inventory.view', false);
    PERFORM core.assert_branch(p_branch);
    SELECT * INTO i FROM inv.items WHERE tenant_id = v_t AND id = p_item;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'item'); END IF;
    SELECT coalesce(jsonb_agg(core.local_time(x.created_at, core.branch_tz(p_branch)) || jsonb_build_object('id', x.id, 'kind', x.kind, 'quantity', trim_scale(x.quantity)::text, 'location', l.name, 'batch', b.number, 'expiresOn', b.expires_on,
                   'documentId', x.document_id, 'reason', d.reason, 'by', u.full_name) ORDER BY x.id DESC), '[]') INTO v_rows
      FROM (SELECT * FROM inv.stock_ledger WHERE tenant_id = v_t AND item_id = i.id AND branch_id = p_branch AND (p_before IS NULL OR id < p_before) ORDER BY id DESC LIMIT 26) x
      JOIN inv.stock_locations l ON l.tenant_id = v_t AND l.id = x.location_id JOIN inv.batches b ON b.tenant_id = v_t AND b.id = x.batch_id JOIN core.users u ON u.tenant_id = v_t AND u.id = x.created_by
      LEFT JOIN inv.stock_documents d ON d.tenant_id = v_t AND d.id = x.document_id;
    RETURN jsonb_build_object('id', i.id, 'name', core.item_label(i), 'unit', i.unit, 'reorderLevel', trim_scale(i.reorder_level)::text, 'price', i.price::text, 'controlled', i.controlled,
        'quantity', trim_scale(coalesce((SELECT quantity FROM core.branch_stock(v_t, p_branch) WHERE item_id = i.id), 0))::text,
        'batches', (SELECT coalesce(jsonb_agg(core.batch_line(s) ORDER BY b.expires_on NULLS LAST, b.id, l.name), '[]') FROM inv.stock_balances s JOIN inv.batches b ON b.tenant_id = v_t AND b.id = s.batch_id
                      JOIN inv.stock_locations l ON l.tenant_id = v_t AND l.id = s.location_id AND l.branch_id = p_branch WHERE s.tenant_id = v_t AND s.item_id = i.id AND s.quantity > 0),
        'rows', CASE WHEN jsonb_array_length(v_rows) > 25 THEN v_rows - 25 ELSE v_rows END, 'more', jsonb_array_length(v_rows) > 25);
END $$;

-- The numbers on Today and beside the menu.
CREATE OR REPLACE FUNCTION app.stock_alerts_get(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_stock(CASE WHEN core.has_permission('inventory.view') THEN 'inventory.view' ELSE 'pharmacy.dispense' END, false);
    PERFORM core.assert_branch(p_branch);
    RETURN (SELECT jsonb_build_object('low', count(*) FILTER (WHERE low), 'expiring', count(*) FILTER (WHERE near > 0), 'expired', count(*) FILTER (WHERE expired > 0)) FROM core.branch_stock(v_t, p_branch))
        || jsonb_build_object('incoming', (SELECT count(*) FROM inv.stock_documents WHERE tenant_id = v_t AND kind = 'transfer' AND received_at IS NULL AND to_branch_id = p_branch),
            'toDispense', CASE WHEN core.has_feature('pharmacy') AND core.has_permission('pharmacy.dispense') THEN (SELECT count(*) FROM emr.prescriptions
                             WHERE tenant_id = v_t AND branch_id = p_branch AND status IN ('issued', 'partly_dispensed') AND valid_until >= core.branch_today(p_branch)) END);
END $$;

-- ---- Purchase orders (IN-4) -------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.purchase_order_save(p_id uuid, p_version int, p_key uuid, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); o inv.purchase_orders%ROWTYPE; v_branch uuid := (p_data ->> 'branchId')::uuid; v_supplier uuid := (p_data ->> 'supplierId')::uuid;
BEGIN
    PERFORM core.assert_stock('inventory.manage', true);
    IF NOT EXISTS (SELECT 1 FROM inv.suppliers WHERE tenant_id = v_t AND id = v_supplier AND archived_at IS NULL) THEN PERFORM core.raise_stale(false, 'supplier'); END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_data -> 'lines') x WHERE NOT EXISTS (SELECT 1 FROM inv.items i WHERE i.tenant_id = v_t AND i.id = (x ->> 'itemId')::uuid AND i.archived_at IS NULL)) THEN PERFORM core.raise_stale(false, 'item'); END IF;
    IF p_id IS NULL THEN
        PERFORM core.assert_branch(v_branch);
        SELECT * INTO o FROM inv.purchase_orders WHERE tenant_id = v_t AND idempotency_key = p_key;
        IF FOUND THEN RETURN jsonb_build_object('id', o.id, 'version', o.version); END IF;
        INSERT INTO inv.purchase_orders (tenant_id, branch_id, supplier_id, expected_on, note, idempotency_key, created_by)
        VALUES (v_t, v_branch, v_supplier, (p_data ->> 'expectedOn')::date, p_data ->> 'note', p_key, core.current_user_id()) RETURNING * INTO o;
    ELSE
        SELECT * INTO o FROM inv.purchase_orders WHERE tenant_id = v_t AND id = p_id AND branch_id = ANY (core.my_branch_ids()) FOR UPDATE;
        IF NOT FOUND OR o.version <> p_version THEN PERFORM core.raise_stale(o.id IS NOT NULL, 'order'); END IF;
        IF o.status <> 'draft' THEN RAISE EXCEPTION 'An approved order cannot be changed. Close it and write a new one.' USING ERRCODE = 'RC422', HINT = 'order_locked'; END IF;
        UPDATE inv.purchase_orders SET supplier_id = v_supplier, expected_on = (p_data ->> 'expectedOn')::date, note = p_data ->> 'note' WHERE tenant_id = v_t AND id = o.id RETURNING * INTO o;
        DELETE FROM inv.purchase_order_items WHERE tenant_id = v_t AND order_id = o.id;
    END IF;
    INSERT INTO inv.purchase_order_items (tenant_id, order_id, position, item_id, quantity, cost)
    SELECT v_t, o.id, l.n, (l.x ->> 'itemId')::uuid, (l.x ->> 'quantity')::numeric, (l.x ->> 'cost')::numeric FROM jsonb_array_elements(p_data -> 'lines') WITH ORDINALITY l (x, n);
    PERFORM core.audit('order.saved', 'purchase_order', o.id, NULL, o.branch_id);
    RETURN jsonb_build_object('id', o.id, 'version', o.version);
END $$;

-- approve: gives the number and locks it, by somebody who may adjust stock. send: it went to the supplier.
-- close: the rest will not come. cancel: a draft that is not wanted.
CREATE OR REPLACE FUNCTION app.purchase_order_move(p_id uuid, p_version int, p_action text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); o inv.purchase_orders%ROWTYPE;
BEGIN
    PERFORM core.assert_stock(CASE p_action WHEN 'approve' THEN 'inventory.adjust' ELSE 'inventory.manage' END, true);
    SELECT * INTO o FROM inv.purchase_orders WHERE tenant_id = v_t AND id = p_id AND branch_id = ANY (core.my_branch_ids()) FOR UPDATE;
    IF NOT FOUND OR o.version <> p_version THEN PERFORM core.raise_stale(o.id IS NOT NULL, 'order'); END IF;
    IF NOT (CASE p_action WHEN 'approve' THEN o.status = 'draft' WHEN 'cancel' THEN o.status = 'draft' WHEN 'send' THEN o.status = 'approved' WHEN 'close' THEN o.status IN ('approved', 'sent') ELSE false END) THEN
        RAISE EXCEPTION 'That is no longer possible for this order' USING ERRCODE = 'RC409', HINT = 'status_changed';
    END IF;
    IF p_action = 'approve' THEN
        IF NOT EXISTS (SELECT 1 FROM inv.purchase_order_items WHERE tenant_id = v_t AND order_id = o.id) THEN RAISE EXCEPTION 'Add at least one line' USING ERRCODE = 'RC422', HINT = 'order_empty'; END IF;
        UPDATE inv.purchase_orders SET status = 'approved', number = core.next_number('purchase_order'), day = core.branch_today(o.branch_id), approved_by = core.current_user_id() WHERE tenant_id = v_t AND id = o.id;
    ELSE
        UPDATE inv.purchase_orders SET status = CASE p_action WHEN 'send' THEN 'sent' WHEN 'close' THEN 'closed' ELSE 'cancelled' END WHERE tenant_id = v_t AND id = o.id;
    END IF;
    PERFORM core.audit('order.' || CASE p_action WHEN 'approve' THEN 'approved' WHEN 'send' THEN 'sent' WHEN 'close' THEN 'closed' ELSE 'cancelled' END, 'purchase_order', o.id, NULL, o.branch_id);
    PERFORM core.emit('stock.changed', jsonb_build_object('id', o.id), o.branch_id);
END $$;

CREATE OR REPLACE FUNCTION app.purchase_order_list(p_branch uuid, p_open boolean, p_before uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_rows jsonb;
BEGIN
    PERFORM core.assert_stock('inventory.view', false);
    PERFORM core.assert_branch(p_branch);
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'number', o.number, 'status', core.order_status(o), 'supplier', s.name, 'day', coalesce(o.day, (o.created_at AT TIME ZONE core.branch_tz(p_branch))::date), 'expectedOn', o.expected_on,
                   'cost', (SELECT coalesce(sum(cost), 0.00)::text FROM inv.purchase_order_items x WHERE x.tenant_id = v_t AND x.order_id = o.id)) ORDER BY o.id DESC), '[]') INTO v_rows
      FROM (SELECT * FROM inv.purchase_orders WHERE tenant_id = v_t AND branch_id = p_branch AND (p_before IS NULL OR id < p_before) AND CASE WHEN p_open THEN status IN ('draft', 'approved', 'sent') ELSE status <> 'cancelled' END ORDER BY id DESC LIMIT 26) q
      JOIN inv.purchase_orders o ON o.tenant_id = v_t AND o.id = q.id JOIN inv.suppliers s ON s.tenant_id = v_t AND s.id = o.supplier_id;
    RETURN jsonb_build_object('rows', CASE WHEN jsonb_array_length(v_rows) > 25 THEN v_rows - 25 ELSE v_rows END, 'more', jsonb_array_length(v_rows) > 25);
END $$;

CREATE OR REPLACE FUNCTION app.purchase_order_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); o inv.purchase_orders%ROWTYPE;
BEGIN
    PERFORM core.assert_stock('inventory.view', false);
    SELECT * INTO o FROM inv.purchase_orders WHERE tenant_id = v_t AND id = p_id AND branch_id = ANY (core.my_branch_ids());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'order'); END IF;
    RETURN jsonb_build_object('id', o.id, 'version', o.version, 'number', o.number, 'status', core.order_status(o), 'branchId', o.branch_id, 'supplierId', o.supplier_id, 'day', o.day, 'expectedOn', o.expected_on, 'note', o.note,
        'supplier', (SELECT jsonb_build_object('name', name, 'contact', contact, 'phone', phone, 'email', email, 'address', address) FROM inv.suppliers WHERE tenant_id = v_t AND id = o.supplier_id),
        'head', (SELECT jsonb_build_object('clinic', t.name, 'hasLogo', t.logo_file_id IS NOT NULL, 'branch', b.name, 'address', b.address, 'phone', coalesce(b.phone, core.tenant_settings(v_t) #>> '{profile,phone}'))
                   FROM core.tenants t JOIN core.branches b ON b.tenant_id = t.id AND b.id = o.branch_id WHERE t.id = v_t),
        'by', (SELECT full_name FROM core.users WHERE tenant_id = v_t AND id = o.created_by), 'approvedBy', (SELECT full_name FROM core.users WHERE tenant_id = v_t AND id = o.approved_by),
        'lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'itemId', x.item_id, 'name', core.item_label(i), 'kind', i.kind, 'unit', i.unit, 'packSize', i.pack_size, 'price', i.price::text, 'quantity', trim_scale(x.quantity)::text, 'cost', x.cost::text, 'received', trim_scale(x.received)::text) ORDER BY x.position), '[]')
                    FROM inv.purchase_order_items x JOIN inv.items i ON i.tenant_id = v_t AND i.id = x.item_id WHERE x.tenant_id = v_t AND x.order_id = o.id));
END $$;

-- ---- Goods in, moved, out (IN-5 to IN-8) ----------------------------------------------------------------------------------
-- Each line becomes a batch with its own cost. The stock a clinic starts with is a receipt without a supplier.
CREATE OR REPLACE FUNCTION app.goods_receipt_post(p_key uuid, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); l inv.stock_locations%ROWTYPE; o inv.purchase_orders%ROWTYPE; i inv.items%ROWTYPE; x jsonb; v_id uuid; v_batch uuid; v_supplier uuid := (p_data ->> 'supplierId')::uuid; v_quantity numeric; v_price numeric; v_day date;
BEGIN
    PERFORM core.assert_stock('inventory.manage', true);
    l := core.my_location((p_data ->> 'locationId')::uuid);
    PERFORM 1 FROM inv.stock_locations WHERE tenant_id = v_t AND id = l.id FOR SHARE;
    v_day := core.branch_today(l.branch_id);
    IF p_data ->> 'orderId' IS NOT NULL THEN
        SELECT * INTO o FROM inv.purchase_orders WHERE tenant_id = v_t AND id = (p_data ->> 'orderId')::uuid AND branch_id = l.branch_id FOR UPDATE;
        IF NOT FOUND THEN PERFORM core.raise_stale(false, 'order'); END IF;
    END IF;
    PERFORM core.stock_lock(p_data -> 'lines');
    SELECT id INTO v_id FROM inv.stock_documents WHERE tenant_id = v_t AND idempotency_key = p_key;
    IF FOUND THEN RETURN v_id; END IF;
    IF o.id IS NOT NULL THEN
        v_supplier := o.supplier_id;
        IF o.status NOT IN ('approved', 'sent') THEN RAISE EXCEPTION 'This order is not open' USING ERRCODE = 'RC409', HINT = 'status_changed'; END IF;
    ELSIF v_supplier IS NOT NULL AND NOT EXISTS (SELECT 1 FROM inv.suppliers WHERE tenant_id = v_t AND id = v_supplier AND archived_at IS NULL) THEN PERFORM core.raise_stale(false, 'supplier');
    END IF;
    INSERT INTO inv.stock_documents (tenant_id, branch_id, kind, location_id, supplier_id, order_id, reference, note, day, cost, idempotency_key, created_by)
    SELECT v_t, l.branch_id, 'receipt', l.id, v_supplier, o.id, p_data ->> 'reference', p_data ->> 'note', v_day, sum((e ->> 'cost')::numeric), p_key, core.current_user_id() FROM jsonb_array_elements(p_data -> 'lines') e RETURNING id INTO v_id;
    FOR x IN SELECT e FROM jsonb_array_elements(p_data -> 'lines') WITH ORDINALITY q (e, n) ORDER BY n LOOP
        SELECT * INTO i FROM inv.items WHERE tenant_id = v_t AND id = (x ->> 'itemId')::uuid AND archived_at IS NULL;
        IF NOT FOUND THEN PERFORM core.raise_stale(false, 'item'); END IF;
        IF i.kind = 'medicine' AND (x ->> 'expiresOn' IS NULL OR nullif(btrim(x ->> 'number'), '') IS NULL) THEN
            RAISE EXCEPTION 'Enter the batch number and the expiry date of %', core.item_label(i) USING ERRCODE = 'RC422', HINT = 'batch_missing';
        END IF;
        IF (x ->> 'expiresOn')::date < v_day THEN RAISE EXCEPTION 'This batch of % has expired', core.item_label(i) USING ERRCODE = 'RC422', HINT = 'batch_expired'; END IF;
        v_quantity := (x ->> 'quantity')::numeric; v_price := (x ->> 'price')::numeric;
        IF v_price IS NOT NULL AND i.price IS NULL THEN UPDATE inv.items SET price = v_price WHERE tenant_id = v_t AND id = i.id; END IF;
        INSERT INTO inv.batches (tenant_id, item_id, supplier_id, number, expires_on, unit_cost, price)
        VALUES (v_t, i.id, v_supplier, nullif(btrim(x ->> 'number'), ''), (x ->> 'expiresOn')::date, round((x ->> 'cost')::numeric / v_quantity, 4), CASE WHEN v_price IS DISTINCT FROM i.price THEN v_price END) RETURNING id INTO v_batch;
        PERFORM core.stock_move(l, v_batch, v_quantity, 'receipt', v_id, NULL);
        IF o.id IS NOT NULL AND x ->> 'orderItemId' IS NOT NULL THEN
            UPDATE inv.purchase_order_items SET received = received + v_quantity WHERE tenant_id = v_t AND order_id = o.id AND id = (x ->> 'orderItemId')::uuid AND item_id = i.id;
            IF NOT FOUND THEN PERFORM core.raise_stale(false, 'order line'); END IF;
        END IF;
    END LOOP;
    IF o.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM inv.purchase_order_items WHERE tenant_id = v_t AND order_id = o.id AND received < quantity) THEN
        UPDATE inv.purchase_orders SET status = 'received' WHERE tenant_id = v_t AND id = o.id;
    END IF;
    PERFORM core.audit('stock.received', 'stock_document', v_id, jsonb_build_object('order', o.number), l.branch_id);
    PERFORM core.emit('stock.changed', jsonb_build_object('id', v_id), l.branch_id);
    RETURN v_id;
END $$;

-- Within a branch it arrives at once. To another branch it is on its way until somebody there receives it.
CREATE OR REPLACE FUNCTION app.transfer_send(p_key uuid, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); l inv.stock_locations%ROWTYPE; t inv.stock_locations%ROWTYPE; x record; b record; v_id uuid; v_here boolean;
BEGIN
    PERFORM core.assert_stock('inventory.manage', true);
    l := core.my_location((p_data ->> 'locationId')::uuid);
    SELECT * INTO t FROM inv.stock_locations WHERE tenant_id = v_t AND id = (p_data ->> 'toLocationId')::uuid AND archived_at IS NULL FOR SHARE;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'stock location'); END IF;
    IF t.id = l.id THEN RAISE EXCEPTION 'Choose two different places' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
    PERFORM core.stock_lock(p_data -> 'lines');
    SELECT id INTO v_id FROM inv.stock_documents WHERE tenant_id = v_t AND idempotency_key = p_key;
    IF FOUND THEN RETURN v_id; END IF;
    v_here := t.branch_id = l.branch_id;
    INSERT INTO inv.stock_documents (tenant_id, branch_id, kind, location_id, to_location_id, to_branch_id, note, day, received_at, received_by, idempotency_key, created_by)
    VALUES (v_t, l.branch_id, 'transfer', l.id, t.id, t.branch_id, p_data ->> 'note', core.branch_today(l.branch_id), CASE WHEN v_here THEN now() END, CASE WHEN v_here THEN core.current_user_id() END, p_key, core.current_user_id()) RETURNING id INTO v_id;
    FOR x IN SELECT (e ->> 'itemId')::uuid AS item, (e ->> 'batchId')::uuid AS batch, (e ->> 'quantity')::numeric AS quantity FROM jsonb_array_elements(p_data -> 'lines') e ORDER BY 1 LOOP
        FOR b IN SELECT * FROM core.stock_pick(l, x.item, x.batch, x.quantity) LOOP
            PERFORM core.stock_move(l, b.batch_id, -b.quantity, 'transfer_out', v_id, NULL);
            IF v_here THEN PERFORM core.stock_move(t, b.batch_id, b.quantity, 'transfer_in', v_id, NULL); END IF;
        END LOOP;
    END LOOP;
    PERFORM core.audit('stock.transferred', 'stock_document', v_id, NULL, l.branch_id);
    PERFORM core.emit('stock.changed', jsonb_build_object('id', v_id), l.branch_id);
    IF NOT v_here THEN PERFORM core.emit('stock.changed', jsonb_build_object('id', v_id), t.branch_id); END IF;
    RETURN v_id;
END $$;

-- All of it. What is missing or broken is then an adjustment here, with its reason.
CREATE OR REPLACE FUNCTION app.transfer_receive(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); d inv.stock_documents%ROWTYPE; t inv.stock_locations%ROWTYPE; x record;
BEGIN
    PERFORM core.assert_stock('inventory.manage', true);
    SELECT * INTO d FROM inv.stock_documents WHERE tenant_id = v_t AND id = p_id AND kind = 'transfer' AND to_branch_id = ANY (core.my_branch_ids()) FOR UPDATE;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'transfer'); END IF;
    IF d.received_at IS NOT NULL THEN RAISE EXCEPTION 'This transfer has been received already' USING ERRCODE = 'RC409', HINT = 'status_changed'; END IF;
    SELECT * INTO STRICT t FROM inv.stock_locations WHERE tenant_id = v_t AND id = d.to_location_id;
    PERFORM core.stock_lock((SELECT jsonb_agg(DISTINCT jsonb_build_object('itemId', item_id)) FROM inv.stock_ledger WHERE tenant_id = v_t AND document_id = d.id));
    FOR x IN SELECT batch_id, sum(-quantity) AS quantity FROM inv.stock_ledger WHERE tenant_id = v_t AND document_id = d.id AND kind = 'transfer_out' GROUP BY batch_id ORDER BY batch_id LOOP
        PERFORM core.stock_move(t, x.batch_id, x.quantity, 'transfer_in', d.id, NULL);
    END LOOP;
    UPDATE inv.stock_documents SET received_at = now(), received_by = core.current_user_id() WHERE tenant_id = v_t AND id = d.id;
    PERFORM core.audit('stock.transfer_received', 'stock_document', d.id, NULL, t.branch_id);
    PERFORM core.emit('stock.changed', jsonb_build_object('id', d.id), t.branch_id);
    PERFORM core.emit('stock.changed', jsonb_build_object('id', d.id), d.branch_id);
END $$;

-- "count": the quantity is what was counted; the difference is worked out here. Otherwise it is what
-- goes away. What the clinic uses itself needs only the right to manage stock (I-7).
CREATE OR REPLACE FUNCTION app.adjustment_post(p_key uuid, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); l inv.stock_locations%ROWTYPE; x record; v_id uuid; v_reason text := p_data ->> 'reason'; v_change numeric; v_any boolean := false;
BEGIN
    PERFORM core.assert_stock(CASE WHEN v_reason = 'used' THEN 'inventory.manage' ELSE 'inventory.adjust' END, true);
    l := core.my_location((p_data ->> 'locationId')::uuid);
    PERFORM core.stock_lock(p_data -> 'lines');
    SELECT id INTO v_id FROM inv.stock_documents WHERE tenant_id = v_t AND idempotency_key = p_key;
    IF FOUND THEN RETURN v_id; END IF;
    INSERT INTO inv.stock_documents (tenant_id, branch_id, kind, location_id, reason, note, day, idempotency_key, created_by)
    VALUES (v_t, l.branch_id, 'adjustment', l.id, v_reason, p_data ->> 'note', core.branch_today(l.branch_id), p_key, core.current_user_id()) RETURNING id INTO v_id;
    FOR x IN SELECT (e ->> 'batchId')::uuid AS batch, (e ->> 'quantity')::numeric AS quantity FROM jsonb_array_elements(p_data -> 'lines') e ORDER BY 1 LOOP
        IF v_reason = 'count' THEN
            SELECT x.quantity - quantity INTO v_change FROM inv.stock_balances WHERE tenant_id = v_t AND location_id = l.id AND batch_id = x.batch FOR UPDATE;
            IF NOT FOUND THEN PERFORM core.raise_stale(false, 'batch'); END IF;
        ELSE v_change := -x.quantity;
        END IF;
        IF v_change <> 0 THEN
            PERFORM core.stock_move(l, x.batch, v_change, 'adjustment', v_id, NULL);
            v_any := true;
        END IF;
    END LOOP;
    IF NOT v_any THEN RAISE EXCEPTION 'Nothing would change' USING ERRCODE = 'RC422', HINT = 'nothing_changed'; END IF;
    PERFORM core.audit('stock.adjusted', 'stock_document', v_id, jsonb_build_object('reason', v_reason), l.branch_id);
    PERFORM core.emit('stock.changed', jsonb_build_object('id', v_id), l.branch_id);
    RETURN v_id;
END $$;

-- By batch, because an expired one goes back too.
CREATE OR REPLACE FUNCTION app.supplier_return_post(p_key uuid, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); l inv.stock_locations%ROWTYPE; x record; v_id uuid; v_supplier uuid := (p_data ->> 'supplierId')::uuid;
BEGIN
    PERFORM core.assert_stock('inventory.manage', true);
    l := core.my_location((p_data ->> 'locationId')::uuid);
    IF NOT EXISTS (SELECT 1 FROM inv.suppliers WHERE tenant_id = v_t AND id = v_supplier) THEN PERFORM core.raise_stale(false, 'supplier'); END IF;
    IF nullif(btrim(p_data ->> 'note'), '') IS NULL THEN RAISE EXCEPTION 'Give a reason' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
    PERFORM core.stock_lock(p_data -> 'lines');
    SELECT id INTO v_id FROM inv.stock_documents WHERE tenant_id = v_t AND idempotency_key = p_key;
    IF FOUND THEN RETURN v_id; END IF;
    INSERT INTO inv.stock_documents (tenant_id, branch_id, kind, location_id, supplier_id, reference, note, day, idempotency_key, created_by)
    VALUES (v_t, l.branch_id, 'supplier_return', l.id, v_supplier, p_data ->> 'reference', btrim(p_data ->> 'note'), core.branch_today(l.branch_id), p_key, core.current_user_id()) RETURNING id INTO v_id;
    FOR x IN SELECT (e ->> 'batchId')::uuid AS batch, (e ->> 'quantity')::numeric AS quantity FROM jsonb_array_elements(p_data -> 'lines') e ORDER BY 1 LOOP
        PERFORM core.stock_move(l, x.batch, -x.quantity, 'supplier_return', v_id, NULL);
    END LOOP;
    PERFORM core.audit('stock.returned_to_supplier', 'stock_document', v_id, NULL, l.branch_id);
    PERFORM core.emit('stock.changed', jsonb_build_object('id', v_id), l.branch_id);
    RETURN v_id;
END $$;

-- What a branch posted, and what is on its way to it.
CREATE OR REPLACE FUNCTION app.stock_document_list(p_branch uuid, p_kind text, p_before uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_rows jsonb;
BEGIN
    PERFORM core.assert_stock('inventory.view', false);
    PERFORM core.assert_branch(p_branch);
    SELECT coalesce(jsonb_agg(core.document_line(d) ORDER BY d.id DESC), '[]') INTO v_rows
      FROM (SELECT id FROM inv.stock_documents WHERE tenant_id = v_t AND (branch_id = p_branch OR to_branch_id = p_branch) AND (p_kind IS NULL OR kind = p_kind) AND (p_before IS NULL OR id < p_before) ORDER BY id DESC LIMIT 26) q
      JOIN inv.stock_documents d ON d.tenant_id = v_t AND d.id = q.id;
    RETURN jsonb_build_object('rows', CASE WHEN jsonb_array_length(v_rows) > 25 THEN v_rows - 25 ELSE v_rows END, 'more', jsonb_array_length(v_rows) > 25);
END $$;

CREATE OR REPLACE FUNCTION app.stock_document_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); d inv.stock_documents%ROWTYPE;
BEGIN
    PERFORM core.assert_stock('inventory.view', false);
    SELECT * INTO d FROM inv.stock_documents WHERE tenant_id = v_t AND id = p_id AND (branch_id = ANY (core.my_branch_ids()) OR to_branch_id = ANY (core.my_branch_ids()));
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'document'); END IF;
    RETURN core.document_line(d) || jsonb_build_object('lines', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'itemId', x.item_id, 'name', core.item_label(i), 'unit', i.unit, 'batch', b.number, 'expiresOn', b.expires_on,
            'quantity', trim_scale(x.quantity)::text, 'cost', round(abs(x.quantity) * b.unit_cost, 2)::text) ORDER BY x.id), '[]')
        FROM inv.stock_ledger x JOIN inv.items i ON i.tenant_id = v_t AND i.id = x.item_id JOIN inv.batches b ON b.tenant_id = v_t AND b.id = x.batch_id WHERE x.tenant_id = v_t AND x.document_id = d.id AND x.kind <> 'transfer_in'));
END $$;

COMMIT;
