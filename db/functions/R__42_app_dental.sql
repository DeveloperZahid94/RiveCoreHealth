-- =============================================================================
-- Tooth chart and treatment plans (docs 1.7, DN-1 to DN-7). Clinical: emr.view to read,
-- emr.write to write. The chart only grows (C-7): the app works out from the marks what it
-- shows on a day. Treatment is finished in the visit: signing it marks the plan's items as
-- done and puts the result on the chart (see app.encounter_sign).
-- Owned by rivecore_exec, so bound by RLS. Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on

-- ---- Internal, SECURITY INVOKER: under RLS as the calling function's owner -----------------------
BEGIN;
CREATE OR REPLACE FUNCTION core.assert_dental_write(p_patient uuid) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_feature('emr');
    PERFORM core.assert_feature('dental');
    PERFORM core.assert_permission('emr.write');
    PERFORM core.assert_patient_change(p_patient, 'emr.write');
END $$;

-- Puts marks on teeth. A mark for surfaces needs surfaces; any other is for the whole tooth.
CREATE OR REPLACE FUNCTION core.dental_mark(p_branch uuid, p_patient uuid, p_encounter uuid, p_tooth int, p_surfaces text[], p_code text, p_status text, p_note text, p_day date) RETURNS uuid
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_slot text; v_id uuid;
BEGIN
    SELECT slot INTO v_slot FROM emr.dental_conditions WHERE code = p_code;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'chart mark'); END IF;
    IF v_slot = 'surface' AND cardinality(p_surfaces) = 0 THEN
        RAISE EXCEPTION 'Choose the surfaces of tooth %', core.tooth_label(p_tooth) USING ERRCODE = 'RC422', HINT = 'surfaces_missing';
    END IF;
    INSERT INTO emr.dental_records (tenant_id, branch_id, patient_id, encounter_id, tooth, surfaces, condition_code, status, note, day, created_by)
    VALUES (core.current_tenant(), p_branch, p_patient, p_encounter, p_tooth, CASE WHEN v_slot = 'surface' THEN p_surfaces ELSE '{}' END, p_code, p_status, nullif(btrim(p_note), ''), p_day, core.current_user_id()) RETURNING id INTO v_id;
    RETURN v_id;
END $$;

-- Called by app.encounter_sign, which holds the visit and the patient.
CREATE OR REPLACE FUNCTION core.dental_sign(e emr.encounters) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_day date := (e.visit_at AT TIME ZONE core.branch_tz(e.branch_id))::date; v_planned int; v_done int; p record;
BEGIN
    SELECT count(*) INTO v_planned FROM emr.encounter_procedures WHERE tenant_id = e.tenant_id AND encounter_id = e.id AND plan_item_id IS NOT NULL;
    UPDATE emr.treatment_plan_items i SET done_in = e.id, done_on = v_day
     WHERE i.tenant_id = e.tenant_id AND i.done_in IS NULL AND i.id IN (SELECT plan_item_id FROM emr.encounter_procedures WHERE tenant_id = e.tenant_id AND encounter_id = e.id)
       AND EXISTS (SELECT 1 FROM emr.treatment_plans t WHERE t.tenant_id = i.tenant_id AND t.id = i.plan_id AND t.status = 'accepted' AND t.patient_id = e.patient_id);
    GET DIAGNOSTICS v_done = ROW_COUNT;
    IF v_done <> v_planned THEN
        RAISE EXCEPTION 'The treatment plan has changed: something in this visit is already done or no longer planned. Take it off and add it again.' USING ERRCODE = 'RC409', HINT = 'plan_changed';
    END IF;
    FOR p IN SELECT x.tooth, x.surfaces, x.note, coalesce(i.chart_code, s.chart_code) AS code FROM emr.encounter_procedures x JOIN clinic.services s ON s.tenant_id = x.tenant_id AND s.id = x.service_id
              LEFT JOIN emr.treatment_plan_items i ON i.tenant_id = x.tenant_id AND i.id = x.plan_item_id
             WHERE x.tenant_id = e.tenant_id AND x.encounter_id = e.id AND x.tooth IS NOT NULL AND coalesce(i.chart_code, s.chart_code) IS NOT NULL ORDER BY x.position LOOP
        PERFORM core.dental_mark(e.branch_id, e.patient_id, e.id, p.tooth, p.surfaces, p.code, 'completed', p.note, v_day);
    END LOOP;
END $$;

CREATE OR REPLACE FUNCTION core.plan_status(p emr.treatment_plans) RETURNS text
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE WHEN p.status <> 'accepted' THEN p.status
        ELSE (SELECT CASE WHEN count(*) FILTER (WHERE done_in IS NULL) = 0 THEN 'completed' WHEN count(done_in) > 0 THEN 'in_progress' ELSE 'accepted' END FROM emr.treatment_plan_items WHERE tenant_id = p.tenant_id AND plan_id = p.id) END
$$;

CREATE OR REPLACE FUNCTION core.plan_line(p emr.treatment_plans) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', p.id, 'version', p.version, 'patientId', p.patient_id, 'branchId', p.branch_id, 'name', p.name, 'status', core.plan_status(p), 'note', p.note, 'practitioner', core.practitioner_name(p.practitioner_id),
        'day', (p.created_at AT TIME ZONE core.branch_tz(p.branch_id))::date, 'presentedOn', p.presented_on, 'decidedOn', p.decided_on, 'decidedBy', p.decided_by, 'endReason', p.end_reason, 'endedOn', p.ended_on, 'replacesId', p.replaces_id,
        'document', (SELECT jsonb_build_object('id', d.id, 'title', d.title) FROM patient.documents d WHERE d.tenant_id = p.tenant_id AND d.id = p.document_id),
        'taxesIncluded', p.taxes_included, 'net', coalesce(t.net, 0.00)::text, 'tax', coalesce(t.tax, 0.00)::text, 'total', coalesce(t.net + t.tax, 0.00)::text, 'items', coalesce(t.items, '[]'))
      FROM (SELECT sum(CASE WHEN p.taxes_included THEN a.amount - x.tax ELSE a.amount END) AS net, sum(x.tax) AS tax,
                   jsonb_agg(jsonb_build_object('id', i.id, 'phase', i.phase, 'serviceId', i.service_id, 'name', i.name, 'chartCode', i.chart_code, 'tooth', i.tooth, 'surfaces', to_jsonb(i.surfaces), 'toothText', core.tooth_text(i.tooth, i.surfaces),
                       'quantity', i.quantity, 'listPrice', i.list_price::text, 'price', i.price::text, 'amount', a.amount::text, 'note', i.note, 'fromItemId', i.from_item_id, 'doneOn', i.done_on, 'doneIn', i.done_in) ORDER BY i.phase, i.position) AS items
              FROM emr.treatment_plan_items i CROSS JOIN LATERAL (SELECT round(i.quantity * coalesce(i.price, 0), 2) AS amount) a CROSS JOIN LATERAL (SELECT core.line_tax(a.amount, i.tax_rate, p.taxes_included) AS tax) x
             WHERE i.tenant_id = p.tenant_id AND i.plan_id = p.id) t
$$;

-- What goes on a prescription beside the medicines, if the clinic wants it: the teeth as they were on that day, without the notes,
-- and the treatment plans the patient was given. Never a draft.
CREATE OR REPLACE FUNCTION core.rx_dental(r emr.prescriptions) RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE s jsonb := core.tenant_settings(r.tenant_id); v_day date := (r.issued_at AT TIME ZONE core.branch_tz(r.branch_id))::date;
BEGIN
    IF NOT core.has_feature('dental') THEN RETURN NULL; END IF;
    RETURN jsonb_build_object('numbering', s #>> '{dental,numbering}', 'day', v_day,
        'conditions', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', c.code, 'name', c.name, 'slot', c.slot, 'symbol', c.symbol, 'treatment', c.treatment, 'covers', c.covers) ORDER BY c.position), '[]') FROM emr.dental_conditions c),
        'records', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'tooth', d.tooth, 'surfaces', to_jsonb(d.surfaces), 'code', d.condition_code, 'day', d.day, 'removedOn', x.day, 'thisVisit', d.encounter_id = r.encounter_id AND d.encounter_id IS NOT NULL) ORDER BY d.day, d.id), '[]')
                      FROM emr.dental_records d LEFT JOIN emr.dental_records x ON x.tenant_id = d.tenant_id AND x.removes_id = d.id
                     WHERE d.tenant_id = r.tenant_id AND d.patient_id = r.patient_id AND d.removes_id IS NULL AND d.day <= v_day AND (s #> '{paper,teeth}')::boolean),
        'plans', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', x.l -> 'name', 'status', x.l -> 'status', 'day', coalesce(x.l ->> 'presentedOn', x.l ->> 'day'), 'net', x.l -> 'net', 'tax', x.l -> 'tax', 'total', x.l -> 'total',
                                 'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('phase', i -> 'phase', 'name', i -> 'name', 'tooth', i -> 'tooth', 'surfaces', i -> 'surfaces', 'chartCode', i -> 'chartCode', 'toothText', i -> 'toothText', 'quantity', i -> 'quantity', 'amount', i -> 'amount', 'doneOn', i -> 'doneOn') ORDER BY n), '[]')
                                             FROM jsonb_array_elements(x.l -> 'items') WITH ORDINALITY AS e (i, n))) ORDER BY x.id DESC), '[]')
                    FROM (SELECT p.id, core.plan_line(p) AS l FROM emr.treatment_plans p WHERE p.tenant_id = r.tenant_id AND p.patient_id = r.patient_id AND p.status IN ('presented', 'accepted') AND (s #> '{paper,plan}')::boolean ORDER BY p.id DESC LIMIT 3) x));
END $$;

-- The patient first, then the plan, like everything else about a patient.
CREATE OR REPLACE FUNCTION core.plan_take(p_id uuid, p_version int) RETURNS emr.treatment_plans
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p emr.treatment_plans%ROWTYPE;
BEGIN
    SELECT * INTO p FROM emr.treatment_plans WHERE tenant_id = core.current_tenant() AND id = p_id AND status <> 'void' AND branch_id = ANY (core.my_branch_ids());
    PERFORM core.assert_dental_write(p.patient_id);
    SELECT * INTO p FROM emr.treatment_plans WHERE tenant_id = core.current_tenant() AND id = p_id AND status <> 'void' FOR UPDATE;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'plan'); END IF;
    IF p.version <> p_version THEN PERFORM core.raise_stale(true, 'plan'); END IF;
    RETURN p;
END $$;

-- The patient says yes, at the desk or online. The plan it replaces ends.
CREATE OR REPLACE FUNCTION core.plan_accept(p emr.treatment_plans, p_by text, p_document uuid) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_today date := core.branch_today(p.branch_id);
BEGIN
    IF p.replaces_id IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM emr.treatment_plan_items i JOIN emr.treatment_plan_items o ON o.tenant_id = i.tenant_id AND o.id = i.from_item_id WHERE i.tenant_id = p.tenant_id AND i.plan_id = p.id AND o.done_in IS NOT NULL) THEN
            RAISE EXCEPTION 'Something in this plan was done in the meantime. Change the plan and take it off.' USING ERRCODE = 'RC422', HINT = 'plan_outdated';
        END IF;
        UPDATE emr.treatment_plans SET status = 'replaced', ended_on = v_today WHERE tenant_id = p.tenant_id AND id = p.replaces_id AND status = 'accepted';
    END IF;
    UPDATE emr.treatment_plans SET status = 'accepted', decided_on = v_today, decided_by = p_by, document_id = p_document WHERE tenant_id = p.tenant_id AND id = p.id;
    INSERT INTO patient.consents (tenant_id, patient_id, kind, given_on, given_by, document_id, created_by) VALUES (p.tenant_id, p.patient_id, 'treatment', v_today, p_by, p_document, core.current_user_id()) ON CONFLICT DO NOTHING;
END $$;

SET LOCAL ROLE rivecore_exec;

-- ---- The chart ------------------------------------------------------------------------------------

-- Everything the dental page needs. The marks are all sent, also old ones: the page shows the
-- chart of any day without asking again.
CREATE OR REPLACE FUNCTION app.dental_chart_get(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_feature('dental');
    PERFORM core.assert_clinical_read('emr.view');
    PERFORM core.assert_patient_open(p_patient);
    PERFORM core.log_access(p_patient, 'dental');
    RETURN jsonb_build_object(
        'numbering', core.tenant_settings(v_t) #>> '{dental,numbering}',
        'conditions', (SELECT jsonb_agg(jsonb_build_object('code', c.code, 'name', c.name, 'slot', c.slot, 'symbol', c.symbol, 'treatment', c.treatment, 'covers', c.covers) ORDER BY c.position) FROM emr.dental_conditions c),
        'records', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'tooth', r.tooth, 'surfaces', to_jsonb(r.surfaces), 'code', r.condition_code, 'status', r.status, 'note', r.note, 'day', r.day, 'by', u.full_name,
                             'encounterId', r.encounter_id, 'removedOn', x.day, 'removedFor', x.note) ORDER BY r.day, r.id), '[]')
                      FROM emr.dental_records r JOIN core.users u ON u.tenant_id = r.tenant_id AND u.id = r.created_by LEFT JOIN emr.dental_records x ON x.tenant_id = r.tenant_id AND x.removes_id = r.id
                     WHERE r.tenant_id = v_t AND r.patient_id = p_patient AND r.removes_id IS NULL),
        'plans', (SELECT coalesce(jsonb_agg(core.plan_line(p) ORDER BY p.id DESC), '[]') FROM emr.treatment_plans p WHERE p.tenant_id = v_t AND p.patient_id = p_patient AND p.status <> 'void'),
        'images', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'title', d.title, 'dated', d.dated, 'teeth', to_jsonb(d.teeth), 'mime', f.mime) ORDER BY d.dated DESC, d.id DESC), '[]')
                     FROM patient.documents d JOIN core.media_files f ON f.tenant_id = d.tenant_id AND f.id = d.file_id WHERE d.tenant_id = v_t AND d.patient_id = p_patient AND d.archived_at IS NULL AND cardinality(d.teeth) > 0));
END $$;

-- What was found: the same on one or more teeth. What was done comes from a signed visit.
CREATE OR REPLACE FUNCTION app.dental_chart_record(p_patient uuid, p_data jsonb) RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_branch uuid := (p_data ->> 'branchId')::uuid; v_visit uuid := (p_data ->> 'encounterId')::uuid; v_tooth int; n int := 0;
BEGIN
    PERFORM core.assert_dental_write(p_patient);
    PERFORM core.assert_branch(v_branch);
    IF v_visit IS NOT NULL AND NOT EXISTS (SELECT 1 FROM emr.encounters WHERE tenant_id = core.current_tenant() AND id = v_visit AND patient_id = p_patient AND branch_id = v_branch AND status = 'open') THEN PERFORM core.raise_stale(false, 'open visit'); END IF;
    FOR v_tooth IN SELECT DISTINCT t::int FROM jsonb_array_elements_text(p_data -> 'teeth') t LOOP
        PERFORM core.dental_mark(v_branch, p_patient, v_visit, v_tooth, ARRAY(SELECT jsonb_array_elements_text(coalesce(p_data -> 'surfaces', '[]'))), p_data ->> 'code', 'existing', p_data ->> 'note', core.branch_today(v_branch));
        n := n + 1;
    END LOOP;
    PERFORM core.audit('dental.recorded', 'patient', p_patient, jsonb_build_object('marks', n), v_branch); -- never what was found: the log is also read by people who may not see that
    PERFORM core.emit('dental.changed', '{}', v_branch);
    RETURN n;
EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION 'There is no such tooth' USING ERRCODE = 'RC400', HINT = 'invalid_input';
END $$;

-- Recorded by mistake, or no longer so. The chart of the days before keeps it.
CREATE OR REPLACE FUNCTION app.dental_record_remove(p_id uuid, p_branch uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE r emr.dental_records%ROWTYPE;
BEGIN
    SELECT * INTO r FROM emr.dental_records WHERE tenant_id = core.current_tenant() AND id = p_id AND removes_id IS NULL;
    PERFORM core.assert_dental_write(r.patient_id);
    PERFORM core.assert_branch(p_branch);
    INSERT INTO emr.dental_records (tenant_id, branch_id, patient_id, removes_id, note, day, created_by)
    VALUES (r.tenant_id, p_branch, r.patient_id, r.id, btrim(p_reason), greatest(core.branch_today(p_branch), r.day), core.current_user_id());
    PERFORM core.audit('dental.removed', 'patient', r.patient_id, jsonb_build_object('record', r.id), p_branch);
    PERFORM core.emit('dental.changed', '{}', p_branch);
EXCEPTION WHEN unique_violation THEN PERFORM core.raise_stale(true, 'mark');
END $$;

-- ---- Treatment plans ------------------------------------------------------------------------------

-- p_id NULL: a new one, once per key. Only a draft changes; its patient and branch stay.
CREATE OR REPLACE FUNCTION app.treatment_plan_save(p_id uuid, p_version int, p_key uuid, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); p emr.treatment_plans%ROWTYPE; v_me uuid; v_patient uuid := (p_data ->> 'patientId')::uuid; v_branch uuid := (p_data ->> 'branchId')::uuid; v_list numeric; v_less numeric; v_by uuid; v_limit numeric := core.billing_setting('discountLimit')::numeric;
BEGIN
    IF p_id IS NOT NULL THEN
        p := core.plan_take(p_id, p_version);
        IF p.status <> 'draft' THEN RAISE EXCEPTION 'This plan was shown to the patient. Make a new version.' USING ERRCODE = 'RC422', HINT = 'plan_locked'; END IF;
    ELSE
        PERFORM core.assert_dental_write(v_patient);
        PERFORM core.assert_branch(v_branch);
        SELECT * INTO p FROM emr.treatment_plans WHERE tenant_id = v_t AND idempotency_key = p_key;
        IF FOUND THEN RETURN jsonb_build_object('id', p.id, 'version', p.version); END IF;
        v_me := core.my_practitioner();
        IF v_me IS NULL THEN RAISE EXCEPTION 'Your profile does not say that you see patients. Ask the clinic to add it under Staff.' USING ERRCODE = 'RC422', HINT = 'not_practitioner'; END IF;
        INSERT INTO emr.treatment_plans (tenant_id, branch_id, patient_id, practitioner_id, name, taxes_included, idempotency_key, created_by)
        VALUES (v_t, v_branch, v_patient, v_me, btrim(p_data ->> 'name'), core.billing_setting('taxesIncluded')::boolean, p_key, core.current_user_id()) RETURNING * INTO p;
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_data -> 'items') x WHERE NOT EXISTS (SELECT 1 FROM clinic.services s WHERE s.tenant_id = v_t AND s.id = (x ->> 'serviceId')::uuid
                 AND (s.archived_at IS NULL OR EXISTS (SELECT 1 FROM emr.treatment_plan_items o WHERE o.tenant_id = v_t AND o.plan_id = p.id AND o.service_id = s.id)))) THEN PERFORM core.raise_stale(false, 'service'); END IF;
    DELETE FROM emr.treatment_plan_items WHERE tenant_id = v_t AND plan_id = p.id;
    INSERT INTO emr.treatment_plan_items (tenant_id, plan_id, position, phase, service_id, name, chart_code, tooth, surfaces, quantity, list_price, price, tax_rate, note, from_item_id)
    SELECT v_t, p.id, n, (x ->> 'phase')::int, s.id, s.name, s.chart_code, (x ->> 'tooth')::int, ARRAY(SELECT jsonb_array_elements_text(coalesce(x -> 'surfaces', '[]'))), CASE WHEN x ->> 'tooth' IS NULL THEN coalesce((x ->> 'quantity')::int, 1) ELSE 1 END,
           s.price, (x ->> 'price')::numeric, coalesce(r.rate, 0), nullif(btrim(x ->> 'note'), ''),
           (SELECT o.id FROM emr.treatment_plan_items o WHERE o.tenant_id = v_t AND o.plan_id = p.replaces_id AND o.id = (x ->> 'fromItemId')::uuid)
      FROM jsonb_array_elements(p_data -> 'items') WITH ORDINALITY d (x, n) JOIN clinic.services s ON s.tenant_id = v_t AND s.id = (x ->> 'serviceId')::uuid LEFT JOIN bill.tax_rates r ON r.tenant_id = v_t AND r.id = s.tax_rate_id;
    -- The same limit as on an invoice (F-7): this price is the one that will be charged.
    SELECT coalesce(sum(quantity * greatest(list_price, price)), 0), coalesce(sum(quantity * greatest(list_price - price, 0)), 0) INTO v_list, v_less FROM emr.treatment_plan_items WHERE tenant_id = v_t AND plan_id = p.id AND price IS NOT NULL;
    IF v_less * 100 > v_list * v_limit THEN
        IF NOT core.has_permission('billing.discount') THEN RAISE EXCEPTION 'A discount of more than % percent needs a manager', trim_scale(v_limit) USING ERRCODE = 'RC403', HINT = 'discount_limit'; END IF;
        v_by := core.current_user_id();
    END IF;
    UPDATE emr.treatment_plans SET name = btrim(p_data ->> 'name'), note = nullif(btrim(p_data ->> 'note'), ''), discount_by = v_by WHERE tenant_id = v_t AND id = p.id RETURNING * INTO p;
    PERFORM core.audit('plan.saved', 'treatment_plan', p.id, jsonb_build_object('patient', p.patient_id, 'items', jsonb_array_length(p_data -> 'items')), p.branch_id);
    PERFORM core.emit('dental.changed', '{}', p.branch_id);
    RETURN jsonb_build_object('id', p.id, 'version', p.version);
EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION 'This plan cannot be saved like this' USING ERRCODE = 'RC400', HINT = 'invalid_input';
END $$;

-- present, reopen, accept, decline, stop, void, revise. Answers the plan to go on with: for
-- "revise" a new draft with what is not done yet; the old plan stays valid until that one is accepted.
CREATE OR REPLACE FUNCTION app.treatment_plan_move(p_id uuid, p_version int, p_action text, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_t uuid := core.current_tenant(); p emr.treatment_plans%ROWTYPE := core.plan_take(p_id, p_version); v_status text := core.plan_status(p); v_today date := core.branch_today(p.branch_id); v_id uuid := p_id;
    v_document uuid := (p_data ->> 'documentId')::uuid; v_reason text := nullif(btrim(p_data ->> 'reason'), ''); v_by text := nullif(btrim(p_data ->> 'by'), '');
BEGIN
    IF v_status <> ALL (CASE p_action WHEN 'present' THEN '{draft}' WHEN 'void' THEN '{draft}' WHEN 'reopen' THEN '{presented}' WHEN 'accept' THEN '{presented}' WHEN 'decline' THEN '{presented}'
                                      WHEN 'stop' THEN '{accepted,in_progress}' WHEN 'revise' THEN '{accepted,in_progress}' ELSE '{}' END::text[]) THEN
        RAISE EXCEPTION 'The plan has changed. Look at it again.' USING ERRCODE = 'RC409', HINT = 'status_changed';
    END IF;
    IF p_action = 'present' THEN
        IF NOT EXISTS (SELECT 1 FROM emr.treatment_plan_items WHERE tenant_id = v_t AND plan_id = p_id) THEN RAISE EXCEPTION 'Add at least one treatment' USING ERRCODE = 'RC422', HINT = 'plan_empty'; END IF;
        IF EXISTS (SELECT 1 FROM emr.treatment_plan_items WHERE tenant_id = v_t AND plan_id = p_id AND price IS NULL) THEN RAISE EXCEPTION 'A treatment has no price yet' USING ERRCODE = 'RC422', HINT = 'price_missing'; END IF;
        UPDATE emr.treatment_plans SET status = 'presented', presented_on = v_today WHERE tenant_id = v_t AND id = p_id;
    ELSIF p_action = 'reopen' THEN
        UPDATE emr.treatment_plans SET status = 'draft', presented_on = NULL WHERE tenant_id = v_t AND id = p_id;
    ELSIF p_action = 'void' THEN
        UPDATE emr.treatment_plans SET status = 'void' WHERE tenant_id = v_t AND id = p_id;
    ELSIF p_action = 'decline' THEN
        UPDATE emr.treatment_plans SET status = 'declined', decided_on = v_today, decided_by = v_by, end_reason = v_reason, ended_on = v_today WHERE tenant_id = v_t AND id = p_id;
    ELSIF p_action = 'stop' THEN
        UPDATE emr.treatment_plans SET status = 'stopped', end_reason = v_reason, ended_on = v_today WHERE tenant_id = v_t AND id = p_id;
    ELSIF p_action = 'accept' THEN
        IF v_document IS NOT NULL AND NOT EXISTS (SELECT 1 FROM patient.documents WHERE tenant_id = v_t AND id = v_document AND patient_id = p.patient_id AND category = 'consent' AND archived_at IS NULL) THEN PERFORM core.raise_stale(false, 'document'); END IF;
        PERFORM core.plan_accept(p, v_by, v_document);
    ELSE
        INSERT INTO emr.treatment_plans (tenant_id, branch_id, patient_id, practitioner_id, name, note, taxes_included, discount_by, replaces_id, idempotency_key, created_by)
        VALUES (v_t, p.branch_id, p.patient_id, coalesce(core.my_practitioner(), p.practitioner_id), p.name, p.note, p.taxes_included, p.discount_by, p_id, gen_random_uuid(), core.current_user_id()) RETURNING id INTO v_id;
        INSERT INTO emr.treatment_plan_items (tenant_id, plan_id, position, phase, service_id, name, chart_code, tooth, surfaces, quantity, list_price, price, tax_rate, note, from_item_id)
        SELECT v_t, v_id, position, phase, service_id, name, chart_code, tooth, surfaces, quantity, list_price, price, tax_rate, note, id FROM emr.treatment_plan_items WHERE tenant_id = v_t AND plan_id = p_id AND done_in IS NULL;
    END IF;
    PERFORM core.audit('plan.' || p_action, 'treatment_plan', p_id, jsonb_strip_nulls(jsonb_build_object('patient', p.patient_id, 'by', v_by, 'reason', v_reason, 'next', nullif(v_id, p_id))), p.branch_id);
    PERFORM core.emit('dental.changed', '{}', p.branch_id);
    RETURN v_id;
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'There is a new version of this plan already' USING ERRCODE = 'RC409', HINT = 'duplicate';
END $$;

-- The estimate on paper.
CREATE OR REPLACE FUNCTION app.treatment_plan_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p emr.treatment_plans%ROWTYPE;
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_feature('dental');
    PERFORM core.assert_clinical_read('emr.view');
    SELECT * INTO p FROM emr.treatment_plans WHERE tenant_id = core.current_tenant() AND id = p_id AND status <> 'void';
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'plan'); END IF;
    PERFORM core.assert_patient_open(p.patient_id);
    PERFORM core.log_access(p.patient_id, 'dental', p.id);
    RETURN core.plan_line(p) || jsonb_build_object('head', core.print_head(p.branch_id, p.practitioner_id));
END $$;
COMMIT;
