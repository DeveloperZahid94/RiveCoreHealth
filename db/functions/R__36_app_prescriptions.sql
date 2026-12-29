-- =============================================================================
-- Prescriptions, the allergy check, the medicine list, and the prescription report (docs 1.7,
-- EM-6, EM-7, RP-7). The software warns; the doctor decides and says why (C-4, C-9).
-- An issued prescription is never changed: it is cancelled and written again.
-- Owned by rivecore_exec, so bound by RLS. Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on

-- ---- Internal, SECURITY INVOKER: under RLS as the calling function's owner -----------------------
BEGIN;
-- Whether the two texts name the same thing: one contains the other as whole words.
CREATE OR REPLACE FUNCTION core.names_word(p_text text, p_word text) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT length(p_word) >= 3 AND strpos(' ' || regexp_replace(lower(p_text), '[^[:alnum:]]+', ' ', 'g') || ' ', ' ' || btrim(regexp_replace(lower(p_word), '[^[:alnum:]]+', ' ', 'g')) || ' ') > 0 $$;

-- The medicines of the platform's list that a line is about: by code, or by its written name.
CREATE OR REPLACE FUNCTION core.known_medicines(p_code text, p_name text) RETURNS SETOF inv.medicines
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT m.* FROM inv.medicines m WHERE m.code = p_code
        OR EXISTS (SELECT 1 FROM string_to_table(m.generic_name, ' + ') part WHERE core.names_word(p_name, part))
$$;

-- The patient's recorded allergies that this medicine touches: the same name, the same group, or
-- another medicine of the same group. Too often rather than too rarely.
CREATE OR REPLACE FUNCTION core.allergy_matches(p_patient uuid, p_code text, p_name text) RETURNS text[]
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    WITH known AS (SELECT * FROM core.known_medicines(p_code, p_name)),
    groups AS (SELECT DISTINCT unnest(allergy_groups) AS code FROM known),
    words AS (
        SELECT part AS word FROM known CROSS JOIN string_to_table(generic_name, ' + ') part
        UNION SELECT unnest(g.words) FROM inv.allergy_groups g JOIN groups USING (code)
        UNION SELECT part FROM inv.medicines m CROSS JOIN string_to_table(m.generic_name, ' + ') part WHERE m.allergy_groups && ARRAY(SELECT code FROM groups))
    SELECT coalesce(array_agg(h.name ORDER BY h.name), '{}') FROM patient.health_items h
     WHERE h.tenant_id = core.current_tenant() AND h.patient_id = p_patient AND h.kind = 'allergy' AND h.ended_at IS NULL
       AND (core.names_word(p_name, h.name) OR EXISTS (SELECT 1 FROM words w WHERE core.names_word(h.name, w.word)))
$$;

-- "checked" false: the medicine is not in the platform's list, so only its name was compared.
CREATE OR REPLACE FUNCTION core.prescription_line(r emr.prescriptions) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', r.id, 'version', r.version, 'encounterId', r.encounter_id, 'number', r.number, 'note', r.note, 'practitionerId', r.practitioner_id, 'practitioner', core.practitioner_name(r.practitioner_id),
        'status', CASE WHEN r.status IN ('issued', 'partly_dispensed') AND r.valid_until < core.branch_today(r.branch_id) THEN 'expired' ELSE r.status END,
        'day', (r.issued_at AT TIME ZONE core.branch_tz(r.branch_id))::date, 'validUntil', r.valid_until, 'cancelReason', r.cancel_reason,
        'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'itemId', i.item_id, 'medicineCode', i.medicine_code, 'name', i.name, 'dose', i.dose, 'route', i.route, 'frequency', i.frequency,
                            'durationDays', i.duration_days, 'quantity', trim_scale(i.quantity)::text, 'instructions', i.instructions, 'overrideReason', i.override_reason,
                            'allergies', CASE WHEN r.status = 'draft' THEN to_jsonb(core.allergy_matches(r.patient_id, i.medicine_code, i.name)) ELSE to_jsonb(coalesce(i.allergies, '{}')) END,
                            'checked', EXISTS (SELECT 1 FROM core.known_medicines(i.medicine_code, i.name))) ORDER BY i.position), '[]')
                    FROM emr.prescription_items i WHERE i.tenant_id = r.tenant_id AND i.prescription_id = r.id))
$$;

-- The visit this person may prescribe in: the one they write, or their own signed one.
CREATE OR REPLACE FUNCTION core.prescribing_visit(p_encounter uuid) RETURNS emr.encounters
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e emr.encounters%ROWTYPE;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_feature('emr');
    PERFORM core.assert_permission('rx.write');
    SELECT * INTO e FROM emr.encounters WHERE tenant_id = core.current_tenant() AND id = p_encounter AND status <> 'discarded' AND branch_id = ANY (core.my_branch_ids());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'visit'); END IF;
    -- Locks the patient: an allergy cannot be added between the check and the issuing.
    PERFORM core.assert_patient_change(e.patient_id, 'rx.write');
    SELECT * INTO e FROM emr.encounters WHERE tenant_id = e.tenant_id AND id = e.id FOR UPDATE;
    IF e.practitioner_id IS DISTINCT FROM core.my_practitioner() OR (e.status = 'open' AND e.writer_id <> core.current_user_id()) THEN
        RAISE EXCEPTION 'Someone else is writing this visit' USING ERRCODE = 'RC409', HINT = 'visit_taken_over';
    END IF;
    RETURN e;
END $$;

CREATE OR REPLACE FUNCTION core.assert_items(p_permission text, p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_write THEN PERFORM core.assert_tenant_writable(); ELSE PERFORM core.assert_tenant_readable(); END IF;
    -- The list serves prescriptions now and stock with the inventory module.
    IF NOT core.has_feature('emr') THEN PERFORM core.assert_feature('inventory'); END IF;
    PERFORM core.assert_permission(p_permission);
END $$;

SET LOCAL ROLE rivecore_exec;

-- ---- Writing ---------------------------------------------------------------------------------------

-- While choosing a medicine, before anything is saved. Issuing checks again.
CREATE OR REPLACE FUNCTION app.allergy_check(p_patient uuid, p_code text, p_name text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_clinical_read('rx.write');
    PERFORM core.assert_patient_open(p_patient);
    RETURN jsonb_build_object('allergies', core.allergy_matches(p_patient, p_code, p_name), 'checked', EXISTS (SELECT 1 FROM core.known_medicines(p_code, p_name)));
END $$;

-- The visit's draft, one at a time. p_version NULL: there is none yet. Names of listed medicines
-- come from the list, not from the request.
CREATE OR REPLACE FUNCTION app.prescription_save(p_encounter uuid, p_version int, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e emr.encounters%ROWTYPE := core.prescribing_visit(p_encounter); r emr.prescriptions%ROWTYPE;
BEGIN
    SELECT * INTO r FROM emr.prescriptions WHERE tenant_id = e.tenant_id AND encounter_id = e.id AND status = 'draft' FOR UPDATE;
    IF NOT FOUND THEN
        IF p_version IS NOT NULL THEN PERFORM core.raise_stale(true, 'prescription'); END IF;
        INSERT INTO emr.prescriptions (tenant_id, branch_id, encounter_id, patient_id, practitioner_id, note)
        VALUES (e.tenant_id, e.branch_id, e.id, e.patient_id, e.practitioner_id, p_data ->> 'note') RETURNING * INTO r;
    ELSE
        IF p_version IS DISTINCT FROM r.version THEN PERFORM core.raise_stale(true, 'prescription'); END IF;
        UPDATE emr.prescriptions SET note = p_data ->> 'note', practitioner_id = e.practitioner_id WHERE tenant_id = r.tenant_id AND id = r.id RETURNING * INTO r;
        DELETE FROM emr.prescription_items WHERE tenant_id = r.tenant_id AND prescription_id = r.id;
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_data -> 'items') x WHERE x ->> 'itemId' IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM inv.items i WHERE i.tenant_id = r.tenant_id AND i.id = (x ->> 'itemId')::uuid)) THEN PERFORM core.raise_stale(false, 'medicine'); END IF;
    INSERT INTO emr.prescription_items (tenant_id, prescription_id, position, item_id, medicine_code, name, dose, route, frequency, duration_days, quantity, instructions, override_reason)
    SELECT r.tenant_id, r.id, l.n, i.id, m.code, coalesce(nullif(concat_ws(' ', i.name, i.strength, i.form), ''), nullif(concat_ws(' ', m.generic_name, m.strength, m.form), ''), btrim(l.x ->> 'name')),
           btrim(l.x ->> 'dose'), l.x ->> 'route', l.x ->> 'frequency', (l.x ->> 'durationDays')::int, (l.x ->> 'quantity')::numeric, l.x ->> 'instructions', l.x ->> 'overrideReason'
      FROM jsonb_array_elements(p_data -> 'items') WITH ORDINALITY l (x, n)
      LEFT JOIN inv.items i ON i.tenant_id = r.tenant_id AND i.id = (l.x ->> 'itemId')::uuid
      LEFT JOIN inv.medicines m ON m.code = CASE WHEN i.id IS NOT NULL THEN i.medicine_code ELSE l.x ->> 'medicineCode' END;
    RETURN core.prescription_line(r);
EXCEPTION WHEN check_violation OR not_null_violation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'Check the medicines: something is missing or not possible' USING ERRCODE = 'RC400', HINT = 'invalid_input';
END $$;

-- From here on it is a document with a number. An allergy it touches needs a reason (C-4).
CREATE OR REPLACE FUNCTION app.prescription_issue(p_id uuid, p_version int) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE r emr.prescriptions%ROWTYPE; e emr.encounters%ROWTYPE; v_overrides int;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_permission('rx.write');
    SELECT * INTO r FROM emr.prescriptions WHERE tenant_id = core.current_tenant() AND id = p_id;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'prescription'); END IF;
    e := core.prescribing_visit(r.encounter_id);
    SELECT * INTO r FROM emr.prescriptions WHERE tenant_id = e.tenant_id AND id = p_id FOR UPDATE;
    IF r.version <> p_version OR r.status <> 'draft' THEN PERFORM core.raise_stale(true, 'prescription'); END IF;
    IF NOT EXISTS (SELECT 1 FROM emr.prescription_items WHERE tenant_id = r.tenant_id AND prescription_id = r.id) THEN
        RAISE EXCEPTION 'Add a medicine first' USING ERRCODE = 'RC422', HINT = 'prescription_empty';
    END IF;
    UPDATE emr.prescription_items i SET allergies = nullif(core.allergy_matches(r.patient_id, i.medicine_code, i.name), '{}') WHERE i.tenant_id = r.tenant_id AND i.prescription_id = r.id;
    IF EXISTS (SELECT 1 FROM emr.prescription_items WHERE tenant_id = r.tenant_id AND prescription_id = r.id AND allergies IS NOT NULL AND coalesce(btrim(override_reason), '') = '') THEN
        RAISE EXCEPTION 'A medicine matches a recorded allergy. Change it, or say why it is given all the same.' USING ERRCODE = 'RC422', HINT = 'allergy_unacknowledged';
    END IF;
    UPDATE emr.prescription_items SET override_reason = NULL WHERE tenant_id = r.tenant_id AND prescription_id = r.id AND allergies IS NULL AND override_reason IS NOT NULL;
    SELECT count(*) INTO v_overrides FROM emr.prescription_items WHERE tenant_id = r.tenant_id AND prescription_id = r.id AND allergies IS NOT NULL;
    UPDATE emr.prescriptions SET status = 'issued', number = core.next_number('prescription'), issued_at = now(), practitioner_id = e.practitioner_id,
           valid_until = core.branch_today(r.branch_id) + (core.tenant_settings(r.tenant_id) #>> '{clinical,rxValidDays}')::int
     WHERE tenant_id = r.tenant_id AND id = r.id RETURNING * INTO r;
    PERFORM core.audit('prescription.issued', 'prescription', r.id, jsonb_build_object('patient', r.patient_id, 'number', r.number, 'allergyOverrides', v_overrides), r.branch_id);
    PERFORM core.emit('prescription.issued', jsonb_build_object('id', r.id), r.branch_id);
    RETURN core.prescription_line(r);
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'The next prescription number is already in use. Change it under Settings, Billing and numbers.' USING ERRCODE = 'RC409', HINT = 'number_used';
END $$;

-- Before anything was handed out.
CREATE OR REPLACE FUNCTION app.prescription_cancel(p_id uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE r emr.prescriptions%ROWTYPE;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_feature('emr');
    PERFORM core.assert_permission('rx.write');
    SELECT * INTO r FROM emr.prescriptions WHERE tenant_id = core.current_tenant() AND id = p_id AND branch_id = ANY (core.my_branch_ids());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'prescription'); END IF;
    PERFORM core.assert_patient_change(r.patient_id, 'rx.write');
    IF coalesce(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'Enter a reason' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
    UPDATE emr.prescriptions SET status = 'cancelled', cancel_reason = btrim(p_reason) WHERE tenant_id = r.tenant_id AND id = p_id AND status = 'issued';
    IF NOT FOUND THEN RAISE EXCEPTION 'Only a prescription that was issued and not handed out can be cancelled' USING ERRCODE = 'RC409', HINT = 'status_changed'; END IF;
    PERFORM core.audit('prescription.cancelled', 'prescription', p_id, jsonb_build_object('patient', r.patient_id), r.branch_id);
    PERFORM core.emit('prescription.cancelled', jsonb_build_object('id', p_id), r.branch_id);
END $$;

-- One prescription as a document, for the doctor and the pharmacy.
CREATE OR REPLACE FUNCTION app.prescription_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE r emr.prescriptions%ROWTYPE;
BEGIN
    PERFORM core.assert_clinical_read('rx.view');
    SELECT * INTO r FROM emr.prescriptions WHERE tenant_id = core.current_tenant() AND id = p_id AND status <> 'draft';
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'prescription'); END IF;
    PERFORM core.assert_patient_open(r.patient_id);
    PERFORM core.log_access(r.patient_id, 'prescription', r.id);
    RETURN core.prescription_line(r) || jsonb_build_object('head', core.print_head(r.branch_id, r.practitioner_id), 'paper', core.tenant_settings(r.tenant_id) -> 'paper',
        -- Whoever only hands out medicine does not read the chart.
        'dental', CASE WHEN core.has_permission('emr.view') THEN core.rx_dental(r) END,
        'patient', (SELECT jsonb_build_object('id', p.id, 'mrn', p.mrn, 'fullName', p.full_name, 'sex', p.sex, 'birthDate', p.birth_date, 'birthEstimated', p.birth_estimated, 'noKnownAllergies', p.no_known_allergies,
                       'allergies', (SELECT coalesce(jsonb_agg(h.name ORDER BY h.name), '[]') FROM patient.health_items h WHERE h.tenant_id = p.tenant_id AND h.patient_id = p.id AND h.kind = 'allergy' AND h.ended_at IS NULL))
                      FROM patient.patients p WHERE p.tenant_id = r.tenant_id AND p.id = r.patient_id));
END $$;

-- ---- Finding medicines, favourites ---------------------------------------------------------------------

-- The clinic's own list first, then the platform's.
CREATE OR REPLACE FUNCTION app.medicine_search(p_text text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_words text[] := string_to_array(lower(btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g'))), ' ');
BEGIN
    PERFORM core.assert_items(CASE WHEN core.has_permission('rx.write') THEN 'rx.write' ELSE 'inventory.manage' END, false);
    IF length(coalesce(btrim(p_text), '')) < 2 THEN RETURN '[]'; END IF;
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('itemId', x.item_id, 'medicineCode', x.code, 'name', x.label, 'genericName', x.generic_name, 'own', x.own = 0) ORDER BY x.own, x.first, x.label), '[]') FROM (
        SELECT * FROM (
            SELECT i.id AS item_id, i.medicine_code AS code, concat_ws(' ', i.name, i.strength, i.form) AS label, i.generic_name, 0 AS own, (NOT starts_with(lower(i.name), v_words[1]))::int AS first
              FROM inv.items i WHERE i.tenant_id = v_t AND i.kind = 'medicine' AND i.archived_at IS NULL
               AND (SELECT bool_and(strpos(lower(concat_ws(' ', i.name, i.strength, i.form, i.generic_name)), w) > 0) FROM unnest(v_words) w)
            UNION ALL
            SELECT NULL, m.code, concat_ws(' ', m.generic_name, m.strength, m.form), m.generic_name, 1, (NOT starts_with(lower(m.generic_name), v_words[1]))::int
              FROM inv.medicines m WHERE m.is_active AND (SELECT bool_and(strpos(lower(concat_ws(' ', m.generic_name, m.strength, m.form)), w) > 0) FROM unnest(v_words) w)
               AND NOT EXISTS (SELECT 1 FROM inv.items i WHERE i.tenant_id = v_t AND i.medicine_code = m.code AND i.archived_at IS NULL)) y
        ORDER BY own, first, label LIMIT 20) x);
END $$;

CREATE OR REPLACE FUNCTION app.rx_favourite_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_clinical_read('rx.write');
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'line', f.line) ORDER BY lower(f.line ->> 'name'), f.id), '[]') FROM emr.rx_favourites f
             WHERE f.tenant_id = core.current_tenant() AND f.practitioner_id = core.my_practitioner() AND f.archived_at IS NULL);
END $$;

CREATE OR REPLACE FUNCTION app.rx_favourite_save(p_line jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_id uuid; v_me uuid; v_item uuid := (p_line ->> 'itemId')::uuid; v_line jsonb := p_line - 'overrideReason'; -- a reason belongs to one patient
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_feature('emr');
    PERFORM core.assert_permission('rx.write');
    v_me := core.my_practitioner();
    IF v_me IS NULL THEN RAISE EXCEPTION 'Your profile does not say that you see patients. Ask the clinic to add it under Staff.' USING ERRCODE = 'RC422', HINT = 'not_practitioner'; END IF;
    IF v_item IS NOT NULL AND NOT EXISTS (SELECT 1 FROM inv.items WHERE tenant_id = core.current_tenant() AND id = v_item) THEN PERFORM core.raise_stale(false, 'medicine'); END IF;
    SELECT id INTO v_id FROM emr.rx_favourites WHERE tenant_id = core.current_tenant() AND practitioner_id = v_me AND line = v_line AND archived_at IS NULL;
    IF v_id IS NULL THEN INSERT INTO emr.rx_favourites (tenant_id, practitioner_id, line) VALUES (core.current_tenant(), v_me, v_line) RETURNING id INTO v_id; END IF;
    RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION app.rx_favourite_remove(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_permission('rx.write');
    UPDATE emr.rx_favourites SET archived_at = now() WHERE tenant_id = core.current_tenant() AND id = p_id AND practitioner_id = core.my_practitioner() AND archived_at IS NULL;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'favourite'); END IF;
END $$;

-- ---- Report: numbers only, no patients (RP-7) -------------------------------------------------------------------

-- A doctor sees their own; a manager the branches they work in.
CREATE OR REPLACE FUNCTION app.prescription_report_get(p_from date, p_to date, p_branch uuid, p_practitioner uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_all boolean; v_who uuid := p_practitioner; v_branches uuid[]; v jsonb;
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_feature('emr');
    v_all := core.has_permission('report.operations');
    IF NOT v_all THEN PERFORM core.assert_permission('report.own'); v_who := core.my_practitioner(); END IF;
    IF p_branch IS NOT NULL THEN PERFORM core.assert_branch(p_branch); END IF;
    IF p_to < p_from OR p_to - p_from > 366 THEN RAISE EXCEPTION 'Choose at most one year' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
    IF v_all AND p_practitioner IS NOT NULL AND NOT EXISTS (SELECT 1 FROM clinic.practitioners WHERE tenant_id = v_t AND id = p_practitioner) THEN PERFORM core.raise_stale(false, 'practitioner'); END IF;
    v_branches := CASE WHEN p_branch IS NULL THEN core.my_branch_ids() ELSE ARRAY[p_branch] END;
    WITH rx AS (SELECT r.* FROM emr.prescriptions r JOIN core.branches b ON b.id = r.branch_id
                 WHERE r.tenant_id = v_t AND r.branch_id = ANY (v_branches) AND r.issued_at >= p_from - 1 AND r.issued_at < p_to + 2 AND (r.issued_at AT TIME ZONE b.timezone)::date BETWEEN p_from AND p_to
                   AND (r.practitioner_id = v_who OR (v_all AND v_who IS NULL))),
    line AS (SELECT i.*, rx.practitioner_id, rx.patient_id FROM rx JOIN emr.prescription_items i ON i.tenant_id = v_t AND i.prescription_id = rx.id WHERE rx.status <> 'cancelled')
    SELECT jsonb_build_object(
        'prescriptions', (SELECT count(*) FROM rx WHERE status <> 'cancelled'), 'cancelled', (SELECT count(*) FROM rx WHERE status = 'cancelled'),
        'medicines', (SELECT count(*) FROM line), 'overrides', (SELECT count(*) FROM line WHERE allergies IS NOT NULL),
        -- Known only where the clinic's own pharmacy hands them out.
        'notCollected', CASE WHEN core.has_feature('pharmacy') THEN (SELECT count(*) FROM rx WHERE status = 'issued') END,
        'substitutions', CASE WHEN core.has_feature('pharmacy') THEN (SELECT count(DISTINCT line.id) FROM line JOIN inv.dispensation_items d ON d.tenant_id = v_t AND d.prescription_item_id = line.id AND d.substitution_reason IS NOT NULL) END,
        'byMedicine', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', m.name, 'times', m.times, 'quantity', m.quantity, 'overrides', m.overrides) ORDER BY m.times DESC, m.name), '[]')
                         FROM (SELECT name, count(*) AS times, trim_scale(sum(quantity))::text AS quantity, count(*) FILTER (WHERE allergies IS NOT NULL) AS overrides FROM line GROUP BY name ORDER BY 2 DESC, 1 LIMIT 100) m),
        'byPractitioner', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.practitioner_id, 'name', core.practitioner_name(d.practitioner_id), 'prescriptions', d.n, 'cancelled', d.cancelled,
                                  'medicines', (SELECT count(*) FROM line WHERE line.practitioner_id = d.practitioner_id), 'overrides', (SELECT count(*) FROM line WHERE line.practitioner_id = d.practitioner_id AND allergies IS NOT NULL)) ORDER BY d.n DESC), '[]')
                             FROM (SELECT practitioner_id, count(*) FILTER (WHERE status <> 'cancelled') AS n, count(*) FILTER (WHERE status = 'cancelled') AS cancelled FROM rx GROUP BY 1) d)) INTO v;
    RETURN v;
END $$;

COMMIT;
