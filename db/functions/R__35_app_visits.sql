-- =============================================================================
-- Visits, vitals, clinical templates (docs 1.7, EM-1 to EM-11). Clinical: emr.view to read,
-- emr.write to write a note, emr.sign to sign it (C-10). A visit has one writer at a time
-- (C-13); once signed, nothing in it changes (C-1, also kept by triggers).
-- A patient's history is the whole clinic's: reading needs no branch, writing does.
-- Owned by rivecore_exec, so bound by RLS. Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on

-- ---- Internal, SECURITY INVOKER: under RLS as the calling function's owner -----------------------
BEGIN;
-- What this person may read, and that it was read (C-5).
CREATE OR REPLACE FUNCTION core.assert_clinical_read(p_permission text) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_feature('emr');
    PERFORM core.assert_permission(p_permission);
END $$;

-- Locks an open visit for its writer. The patient first, like a merge does, so the two cannot
-- wait for each other. p_version NULL: whatever the version is.
CREATE OR REPLACE FUNCTION core.encounter_take(p_id uuid, p_version int, p_permission text) RETURNS emr.encounters
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e emr.encounters%ROWTYPE; v_patient uuid;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_feature('emr');
    PERFORM core.assert_permission(p_permission);
    SELECT patient_id INTO v_patient FROM emr.encounters WHERE tenant_id = core.current_tenant() AND id = p_id AND branch_id = ANY (core.my_branch_ids());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'visit'); END IF;
    PERFORM core.assert_patient_change(v_patient, p_permission);
    SELECT * INTO e FROM emr.encounters WHERE tenant_id = core.current_tenant() AND id = p_id AND patient_id = v_patient FOR UPDATE;
    IF NOT FOUND OR e.status = 'discarded' THEN PERFORM core.raise_stale(false, 'visit'); END IF;
    IF e.status = 'signed' THEN RAISE EXCEPTION 'This visit is signed. Write an addendum instead.' USING ERRCODE = 'RC422', HINT = 'encounter_signed'; END IF;
    IF e.writer_id <> core.current_user_id() THEN
        RAISE EXCEPTION 'Someone else is writing this visit' USING ERRCODE = 'RC409', HINT = 'visit_taken_over';
    END IF;
    IF p_version IS NOT NULL AND e.version <> p_version THEN PERFORM core.raise_stale(true, 'visit'); END IF;
    RETURN e;
END $$;

CREATE OR REPLACE FUNCTION core.answer_is_empty(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT p IS NULL OR p IN ('null', 'false', '[]') OR (jsonb_typeof(p) = 'string' AND btrim(p #>> '{}', E' \n\t') = '') $$;

CREATE OR REPLACE FUNCTION core.encounter_has_content(e emr.encounters) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (SELECT 1 FROM jsonb_each(e.answers) a WHERE NOT core.answer_is_empty(a.value))
        OR EXISTS (SELECT 1 FROM emr.diagnoses d WHERE d.tenant_id = e.tenant_id AND d.encounter_id = e.id)
        OR EXISTS (SELECT 1 FROM emr.encounter_procedures p WHERE p.tenant_id = e.tenant_id AND p.encounter_id = e.id)
        OR EXISTS (SELECT 1 FROM emr.letters l WHERE l.tenant_id = e.tenant_id AND l.encounter_id = e.id)
        OR EXISTS (SELECT 1 FROM emr.dental_records r WHERE r.tenant_id = e.tenant_id AND r.encounter_id = e.id)
        OR EXISTS (SELECT 1 FROM emr.prescriptions r WHERE r.tenant_id = e.tenant_id AND r.encounter_id = e.id
                     AND (r.status <> 'draft' OR EXISTS (SELECT 1 FROM emr.prescription_items i WHERE i.tenant_id = r.tenant_id AND i.prescription_id = r.id)))
$$;

CREATE OR REPLACE FUNCTION core.vitals_line(v emr.vitals) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', v.id, 'encounterId', v.encounter_id, 'measuredAt', v.measured_at, 'measured', core.local_time(v.measured_at, core.branch_tz(v.branch_id)), 'by', (SELECT u.full_name FROM core.users u WHERE u.tenant_id = v.tenant_id AND u.id = v.created_by),
        'mine', v.created_by = core.current_user_id(), 'systolic', v.systolic, 'diastolic', v.diastolic, 'pulse', v.pulse, 'temperatureC', v.temperature_c, 'breaths', v.breaths, 'spo2', v.spo2,
        'weightKg', v.weight_kg, 'heightCm', v.height_cm, 'headCm', v.head_cm, 'glucose', v.glucose, 'pain', v.pain)
$$;

-- What stands at the top and bottom of a printed page.
CREATE OR REPLACE FUNCTION core.print_head(p_branch uuid, p_practitioner uuid) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('clinic', t.name, 'legalName', core.tenant_settings(t.id) #>> '{profile,legalName}', 'hasLogo', t.logo_file_id IS NOT NULL,
        'branch', b.name, 'address', b.address, 'phone', coalesce(b.phone, core.tenant_settings(t.id) #>> '{profile,phone}'), 'practitionerId', p.id, 'practitioner', core.practitioner_name(p.id),
        'registrationNo', p.registration_no, 'hasSignature', p.signature_file_id IS NOT NULL, 'note', core.tenant_settings(t.id) #>> '{clinical,prescriptionNote}')
    FROM core.tenants t JOIN core.branches b ON b.tenant_id = t.id AND b.id = p_branch JOIN clinic.practitioners p ON p.tenant_id = t.id AND p.id = p_practitioner
    WHERE t.id = core.current_tenant()
$$;

SET LOCAL ROLE rivecore_exec;

-- ---- Writing a visit ------------------------------------------------------------------------------

-- From a ticket, or for a patient. For a patient who is in today's queue it is that ticket. The
-- same visit again is the same answer. "day" and "time": written afterwards (C-12).
CREATE OR REPLACE FUNCTION app.encounter_start(p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_t uuid := core.current_tenant(); v_ticket uuid := (p_data ->> 'ticketId')::uuid; v_patient uuid := (p_data ->> 'patientId')::uuid; v_branch uuid := (p_data ->> 'branchId')::uuid;
    v_me uuid; v_at timestamptz := now(); v_later boolean := p_data ->> 'day' IS NOT NULL; v_hours int; v_id uuid; v_template uuid; q sched.queue_tickets%ROWTYPE;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_feature('emr');
    PERFORM core.assert_permission('emr.write');
    IF v_ticket IS NOT NULL THEN
        SELECT patient_id, branch_id INTO v_patient, v_branch FROM sched.queue_tickets WHERE tenant_id = v_t AND id = v_ticket AND branch_id = ANY (core.my_branch_ids());
        IF NOT FOUND THEN PERFORM core.raise_stale(false, 'ticket'); END IF;
    END IF;
    PERFORM core.assert_branch(v_branch);
    PERFORM core.assert_patient_change(v_patient, 'emr.write'); -- also serialises two starts for one patient
    v_me := core.my_practitioner();
    IF v_me IS NULL THEN RAISE EXCEPTION 'Your profile does not say that you see patients. Ask the clinic to add it under Staff.' USING ERRCODE = 'RC422', HINT = 'not_practitioner'; END IF;

    IF v_later THEN
        v_at := ((p_data ->> 'day')::date + (p_data ->> 'time')::time) AT TIME ZONE core.branch_tz(v_branch);
        v_hours := (core.tenant_settings(v_t) #>> '{clinical,backdateHours}')::int;
        IF v_at > now() THEN RAISE EXCEPTION 'The visit is in the future' USING ERRCODE = 'RC422', HINT = 'in_future'; END IF;
        IF v_at < now() - make_interval(hours => v_hours) THEN
            RAISE EXCEPTION 'A visit can be entered at most % hours afterwards', v_hours USING ERRCODE = 'RC422', HINT = 'too_late';
        END IF;
    ELSIF v_ticket IS NULL THEN
        SELECT id INTO v_ticket FROM sched.queue_tickets WHERE tenant_id = v_t AND branch_id = v_branch AND patient_id = v_patient AND day = core.branch_today(v_branch)
           AND status IN ('waiting', 'called', 'skipped', 'in_consultation') AND (practitioner_id = v_me OR practitioner_id IS NULL) ORDER BY number LIMIT 1;
    END IF;
    IF v_ticket IS NOT NULL THEN
        SELECT id INTO v_id FROM emr.encounters WHERE tenant_id = v_t AND ticket_id = v_ticket AND status <> 'discarded';
    ELSIF NOT v_later THEN
        SELECT id INTO v_id FROM emr.encounters WHERE tenant_id = v_t AND patient_id = v_patient AND branch_id = v_branch AND practitioner_id = v_me AND status = 'open' AND created_at > now() - interval '12 hours' ORDER BY id DESC LIMIT 1;
    END IF;
    IF v_id IS NOT NULL THEN RETURN v_id; END IF;

    IF v_ticket IS NOT NULL THEN
        SELECT * INTO q FROM sched.queue_tickets WHERE tenant_id = v_t AND id = v_ticket;
        IF q.status IN ('left', 'undone') THEN RAISE EXCEPTION 'The queue has changed. Look at it again.' USING ERRCODE = 'RC409', HINT = 'status_changed'; END IF;
        IF q.status = 'skipped' THEN PERFORM app.queue_update(v_ticket, 'return', NULL); END IF;
        IF q.status IN ('waiting', 'called', 'skipped') THEN PERFORM app.queue_update(v_ticket, 'start', v_me); END IF;
        v_at := coalesce(q.started_at, now());
    END IF;
    -- The one this person used last, or the clinic's first.
    SELECT f.id INTO v_template FROM emr.form_templates f
     WHERE f.tenant_id = v_t AND f.archived_at IS NULL
     ORDER BY (SELECT max(x.created_at) FROM emr.encounters x WHERE x.tenant_id = v_t AND x.practitioner_id = v_me AND x.template_id = f.id) DESC NULLS LAST, f.id LIMIT 1;
    INSERT INTO emr.encounters (tenant_id, branch_id, patient_id, practitioner_id, ticket_id, visit_at, writer_id, template_id, template_number, created_by)
    VALUES (v_t, v_branch, v_patient, v_me, v_ticket, v_at, core.current_user_id(), v_template,
            (SELECT current_number FROM emr.form_templates WHERE tenant_id = v_t AND id = v_template), core.current_user_id()) RETURNING id INTO v_id;
    -- What the nurse measured before.
    IF NOT v_later THEN
        UPDATE emr.vitals SET encounter_id = v_id WHERE tenant_id = v_t AND patient_id = v_patient AND branch_id = v_branch AND encounter_id IS NULL AND voided_at IS NULL AND measured_at > now() - interval '12 hours';
    END IF;
    PERFORM core.audit('visit.started', 'encounter', v_id, jsonb_build_object('patient', v_patient, 'visitAt', v_at), v_branch);
    PERFORM core.emit('visit.changed', jsonb_build_object('id', v_id), v_branch);
    RETURN v_id;
END $$;

-- The whole draft: answers, diagnoses, procedures. Called while typing, so it leaves no audit
-- entry; starting, taking over and signing do.
CREATE OR REPLACE FUNCTION app.encounter_save(p_id uuid, p_version int, p_data jsonb) RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e emr.encounters%ROWTYPE := core.encounter_take(p_id, p_version, 'emr.write'); v_template uuid := (p_data ->> 'templateId')::uuid; v_number int; v_version int;
BEGIN
    v_number := e.template_number;
    IF v_template IS DISTINCT FROM e.template_id AND v_template IS NOT NULL THEN
        SELECT current_number INTO v_number FROM emr.form_templates WHERE tenant_id = e.tenant_id AND id = v_template AND archived_at IS NULL;
        IF NOT FOUND THEN PERFORM core.raise_stale(false, 'template'); END IF;
    ELSIF v_template IS NULL THEN v_number := NULL;
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_data -> 'procedures') x WHERE NOT EXISTS (SELECT 1 FROM clinic.services s WHERE s.tenant_id = e.tenant_id AND s.id = (x ->> 'serviceId')::uuid)) THEN
        PERFORM core.raise_stale(false, 'service');
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_data -> 'procedures') x WHERE x ->> 'tooth' IS NOT NULL OR x ->> 'planItemId' IS NOT NULL) THEN PERFORM core.assert_feature('dental'); END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_data -> 'procedures') x WHERE x ->> 'planItemId' IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM emr.treatment_plan_items i JOIN emr.treatment_plans p ON p.tenant_id = i.tenant_id AND p.id = i.plan_id WHERE i.tenant_id = e.tenant_id AND i.id = (x ->> 'planItemId')::uuid AND p.patient_id = e.patient_id)) THEN
        PERFORM core.raise_stale(false, 'item of the plan');
    END IF;
    UPDATE emr.encounters SET template_id = v_template, template_number = v_number, answers = p_data -> 'answers' WHERE tenant_id = e.tenant_id AND id = e.id RETURNING version INTO v_version;
    DELETE FROM emr.diagnoses WHERE tenant_id = e.tenant_id AND encounter_id = e.id;
    INSERT INTO emr.diagnoses (tenant_id, encounter_id, position, name, icd10_code)
    SELECT e.tenant_id, e.id, n, btrim(x ->> 'name'), x ->> 'icd10' FROM jsonb_array_elements(p_data -> 'diagnoses') WITH ORDINALITY d (x, n);
    DELETE FROM emr.encounter_procedures WHERE tenant_id = e.tenant_id AND encounter_id = e.id;
    -- An item of the plan brings its own tooth and service.
    INSERT INTO emr.encounter_procedures (tenant_id, encounter_id, position, service_id, quantity, note, tooth, surfaces, plan_item_id)
    SELECT e.tenant_id, e.id, n, coalesce(i.service_id, (x ->> 'serviceId')::uuid), coalesce(i.quantity, (x ->> 'quantity')::int, 1), x ->> 'note', coalesce(i.tooth, (x ->> 'tooth')::int),
           coalesce(i.surfaces, ARRAY(SELECT jsonb_array_elements_text(coalesce(x -> 'surfaces', '[]')))), i.id
      FROM jsonb_array_elements(p_data -> 'procedures') WITH ORDINALITY d (x, n)
      LEFT JOIN emr.treatment_plan_items i ON i.tenant_id = e.tenant_id AND i.id = (x ->> 'planItemId')::uuid;
    RETURN v_version;
EXCEPTION WHEN foreign_key_violation THEN
    RAISE EXCEPTION 'Choose diagnosis codes from the list' USING ERRCODE = 'RC400', HINT = 'invalid_input';
END $$;

-- Explicit and logged (C-13). The visit becomes that of the person who goes on.
CREATE OR REPLACE FUNCTION app.encounter_take_over(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e emr.encounters%ROWTYPE; v_me uuid; v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_feature('emr');
    PERFORM core.assert_permission('emr.write');
    SELECT * INTO e FROM emr.encounters WHERE tenant_id = v_t AND id = p_id AND status = 'open' AND branch_id = ANY (core.my_branch_ids());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'open visit'); END IF;
    PERFORM core.assert_patient_change(e.patient_id, 'emr.write');
    v_me := core.my_practitioner();
    IF v_me IS NULL THEN RAISE EXCEPTION 'Your profile does not say that you see patients. Ask the clinic to add it under Staff.' USING ERRCODE = 'RC422', HINT = 'not_practitioner'; END IF;
    UPDATE emr.encounters SET writer_id = core.current_user_id(), practitioner_id = v_me WHERE tenant_id = v_t AND id = p_id AND status = 'open';
    IF NOT FOUND THEN PERFORM core.raise_stale(true, 'visit'); END IF;
    PERFORM core.audit('visit.taken_over', 'encounter', p_id, jsonb_build_object('from', e.writer_id), e.branch_id);
    PERFORM core.emit('visit.changed', jsonb_build_object('id', p_id), e.branch_id);
END $$;

-- Only one with nothing in it: opened by mistake.
CREATE OR REPLACE FUNCTION app.encounter_discard(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e emr.encounters%ROWTYPE := core.encounter_take(p_id, NULL, 'emr.write');
BEGIN
    IF core.encounter_has_content(e) THEN RAISE EXCEPTION 'Something is written in this visit' USING ERRCODE = 'RC422', HINT = 'visit_not_empty'; END IF;
    UPDATE emr.vitals SET encounter_id = NULL WHERE tenant_id = e.tenant_id AND encounter_id = e.id;
    UPDATE emr.encounters SET status = 'discarded' WHERE tenant_id = e.tenant_id AND id = e.id;
    PERFORM core.audit('visit.discarded', 'encounter', e.id, jsonb_build_object('patient', e.patient_id), e.branch_id);
    PERFORM core.emit('visit.changed', jsonb_build_object('id', e.id), e.branch_id);
END $$;

-- Locks it for good. The patient's place in the queue is finished with it.
CREATE OR REPLACE FUNCTION app.encounter_sign(p_id uuid, p_version int) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e emr.encounters%ROWTYPE := core.encounter_take(p_id, p_version, 'emr.sign'); v_missing text;
BEGIN
    IF NOT core.encounter_has_content(e) THEN RAISE EXCEPTION 'Nothing is written yet' USING ERRCODE = 'RC422', HINT = 'visit_empty'; END IF;
    IF EXISTS (SELECT 1 FROM emr.prescriptions r JOIN emr.prescription_items i ON i.tenant_id = r.tenant_id AND i.prescription_id = r.id WHERE r.tenant_id = e.tenant_id AND r.encounter_id = e.id AND r.status = 'draft') THEN
        RAISE EXCEPTION 'The prescription is not issued yet. Issue it, or take its medicines off.' USING ERRCODE = 'RC422', HINT = 'prescription_draft';
    END IF;
    SELECT string_agg(f ->> 'label', ', ') INTO v_missing
      FROM emr.form_template_versions v CROSS JOIN jsonb_array_elements(v.definition -> 'sections') s CROSS JOIN jsonb_array_elements(s -> 'fields') f
     WHERE v.tenant_id = e.tenant_id AND v.template_id = e.template_id AND v.number = e.template_number AND (f ->> 'required')::boolean AND core.answer_is_empty(e.answers -> (f ->> 'key'));
    IF v_missing IS NOT NULL THEN RAISE EXCEPTION 'Still to fill in: %', v_missing USING ERRCODE = 'RC422', HINT = 'required_missing'; END IF;
    PERFORM core.dental_sign(e);
    UPDATE emr.encounters SET status = 'signed', signed_at = now(), signed_by = core.current_user_id() WHERE tenant_id = e.tenant_id AND id = e.id;
    PERFORM core.audit('visit.signed', 'encounter', e.id, jsonb_build_object('patient', e.patient_id), e.branch_id);
    PERFORM core.emit('visit.changed', jsonb_build_object('id', e.id), e.branch_id);
    IF EXISTS (SELECT 1 FROM sched.queue_tickets WHERE tenant_id = e.tenant_id AND id = e.ticket_id AND status = 'in_consultation')
       AND core.has_feature('appointments') AND core.has_permission('appointment.manage') THEN
        PERFORM app.queue_update(e.ticket_id, 'done', NULL);
    END IF;
END $$;

-- The only way to add to a signed visit: dated, with its author, and never changed again.
CREATE OR REPLACE FUNCTION app.addendum_add(p_id uuid, p_body text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e emr.encounters%ROWTYPE; v_id uuid;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_feature('emr');
    PERFORM core.assert_permission('emr.write');
    SELECT * INTO e FROM emr.encounters WHERE tenant_id = core.current_tenant() AND id = p_id AND status <> 'discarded' AND branch_id = ANY (core.my_branch_ids());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'visit'); END IF;
    PERFORM core.assert_patient_change(e.patient_id, 'emr.write');
    IF e.status <> 'signed' THEN RAISE EXCEPTION 'This visit is not signed yet' USING ERRCODE = 'RC422', HINT = 'not_signed'; END IF;
    INSERT INTO emr.addenda (tenant_id, encounter_id, body, created_by) VALUES (e.tenant_id, e.id, btrim(p_body), core.current_user_id()) RETURNING id INTO v_id;
    PERFORM core.audit('visit.addendum', 'encounter', e.id, jsonb_build_object('addendum', v_id), e.branch_id);
    RETURN v_id;
END $$;

-- A certificate or a referral. Also after signing: patients come back for one.
CREATE OR REPLACE FUNCTION app.letter_add(p_id uuid, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e emr.encounters%ROWTYPE; v_id uuid; v_me uuid;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_feature('emr');
    PERFORM core.assert_permission('emr.write');
    SELECT * INTO e FROM emr.encounters WHERE tenant_id = core.current_tenant() AND id = p_id AND status <> 'discarded' AND branch_id = ANY (core.my_branch_ids());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'visit'); END IF;
    PERFORM core.assert_patient_change(e.patient_id, 'emr.write');
    v_me := core.my_practitioner();
    IF v_me IS NULL OR (e.status = 'open' AND e.writer_id <> core.current_user_id()) THEN
        RAISE EXCEPTION 'Someone else is writing this visit' USING ERRCODE = 'RC409', HINT = 'visit_taken_over';
    END IF;
    INSERT INTO emr.letters (tenant_id, encounter_id, kind, recipient, body, first_day, last_day, practitioner_id)
    VALUES (e.tenant_id, e.id, p_data ->> 'kind', p_data ->> 'recipient', btrim(p_data ->> 'body'), (p_data ->> 'firstDay')::date, (p_data ->> 'lastDay')::date, v_me) RETURNING id INTO v_id;
    PERFORM core.audit('visit.letter', 'encounter', e.id, jsonb_build_object('letter', v_id, 'kind', p_data ->> 'kind'), e.branch_id);
    RETURN v_id;
END $$;

-- ---- Reading ------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.encounter_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE e emr.encounters%ROWTYPE; v_tz text;
BEGIN
    PERFORM core.assert_clinical_read('emr.view');
    SELECT * INTO e FROM emr.encounters WHERE tenant_id = core.current_tenant() AND id = p_id AND status <> 'discarded';
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'visit'); END IF;
    PERFORM core.assert_patient_open(e.patient_id);
    PERFORM core.log_access(e.patient_id, 'visit', e.id);
    v_tz := core.branch_tz(e.branch_id);
    RETURN jsonb_build_object(
        'id', e.id, 'version', e.version, 'status', e.status, 'patientId', e.patient_id, 'branchId', e.branch_id, 'practitionerId', e.practitioner_id,
        'visit', core.local_time(e.visit_at, v_tz), 'entered', core.local_time(e.created_at, v_tz), 'enteredLater', e.created_at > e.visit_at + interval '1 hour',
        'signed', CASE WHEN e.signed_at IS NOT NULL THEN core.local_time(e.signed_at, v_tz) END, 'signedBy', (SELECT u.full_name FROM core.users u WHERE u.tenant_id = e.tenant_id AND u.id = e.signed_by),
        'writer', (SELECT u.full_name FROM core.users u WHERE u.tenant_id = e.tenant_id AND u.id = e.writer_id), 'writing', e.status = 'open' AND e.writer_id = core.current_user_id() AND core.has_permission('emr.write'),
        'mine', e.practitioner_id IS NOT DISTINCT FROM core.my_practitioner(), 'answers', e.answers,
        -- Why the patient came, in the words of the desk.
        'reason', (SELECT q.note FROM sched.queue_tickets q WHERE q.tenant_id = e.tenant_id AND q.id = e.ticket_id),
        'template', (SELECT jsonb_build_object('id', f.id, 'name', f.name, 'number', v.number, 'definition', v.definition) FROM emr.form_templates f
                       JOIN emr.form_template_versions v ON v.tenant_id = f.tenant_id AND v.template_id = f.id AND v.number = e.template_number WHERE f.tenant_id = e.tenant_id AND f.id = e.template_id),
        'diagnoses', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', d.name, 'icd10', d.icd10_code) ORDER BY d.position), '[]') FROM emr.diagnoses d WHERE d.tenant_id = e.tenant_id AND d.encounter_id = e.id),
        'procedures', (SELECT coalesce(jsonb_agg(jsonb_build_object('serviceId', p.service_id, 'service', s.name, 'quantity', p.quantity, 'note', p.note, 'tooth', p.tooth, 'surfaces', to_jsonb(p.surfaces), 'planItemId', p.plan_item_id,
                                'toothText', core.tooth_text(p.tooth, p.surfaces)) ORDER BY p.position), '[]')
                         FROM emr.encounter_procedures p JOIN clinic.services s ON s.tenant_id = p.tenant_id AND s.id = p.service_id WHERE p.tenant_id = e.tenant_id AND p.encounter_id = e.id),
        'vitals', (SELECT coalesce(jsonb_agg(core.vitals_line(v) ORDER BY v.measured_at DESC), '[]') FROM emr.vitals v WHERE v.tenant_id = e.tenant_id AND v.encounter_id = e.id AND v.voided_at IS NULL),
        'prescriptions', (SELECT coalesce(jsonb_agg(core.prescription_line(r) ORDER BY r.id), '[]') FROM emr.prescriptions r WHERE r.tenant_id = e.tenant_id AND r.encounter_id = e.id),
        'addenda', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'body', a.body, 'by', u.full_name, 'at', core.local_time(a.created_at, v_tz)) ORDER BY a.id), '[]')
                      FROM emr.addenda a JOIN core.users u ON u.tenant_id = a.tenant_id AND u.id = a.created_by WHERE a.tenant_id = e.tenant_id AND a.encounter_id = e.id),
        'letters', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'recipient', l.recipient, 'body', l.body, 'firstDay', l.first_day, 'lastDay', l.last_day, 'day', (l.created_at AT TIME ZONE v_tz)::date,
                             'head', core.print_head(e.branch_id, l.practitioner_id)) ORDER BY l.id), '[]') FROM emr.letters l WHERE l.tenant_id = e.tenant_id AND l.encounter_id = e.id),
        'documents', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'title', d.title, 'mime', f.mime) ORDER BY d.id), '[]') FROM patient.documents d JOIN core.media_files f ON f.tenant_id = d.tenant_id AND f.id = d.file_id
                        WHERE d.tenant_id = e.tenant_id AND d.encounter_id = e.id AND d.archived_at IS NULL),
        'head', core.print_head(e.branch_id, e.practitioner_id));
END $$;

-- Everything clinical of one patient, newest first: visits, measurements, prescriptions.
CREATE OR REPLACE FUNCTION app.patient_visits_get(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant();
BEGIN
    PERFORM core.assert_clinical_read('emr.view');
    PERFORM core.assert_patient_open(p_patient);
    PERFORM core.log_access(p_patient, 'visit');
    RETURN jsonb_build_object(
        'visits', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'status', e.status, 'visit', core.local_time(e.visit_at, b.timezone), 'branch', b.name, 'practitioner', core.practitioner_name(e.practitioner_id),
                            'template', (SELECT f.name FROM emr.form_templates f WHERE f.tenant_id = v_t AND f.id = e.template_id),
                            'diagnoses', (SELECT coalesce(jsonb_agg(d.name ORDER BY d.position), '[]') FROM emr.diagnoses d WHERE d.tenant_id = v_t AND d.encounter_id = e.id),
                            'procedures', (SELECT coalesce(jsonb_agg(s.name || coalesce(' (' || core.tooth_text(p.tooth, p.surfaces) || ')', '') ORDER BY p.position), '[]') FROM emr.encounter_procedures p JOIN clinic.services s ON s.tenant_id = p.tenant_id AND s.id = p.service_id
                                            WHERE p.tenant_id = v_t AND p.encounter_id = e.id)) ORDER BY e.visit_at DESC, e.id DESC), '[]')
                     FROM (SELECT * FROM emr.encounters WHERE tenant_id = v_t AND patient_id = p_patient AND status <> 'discarded' ORDER BY visit_at DESC, id DESC LIMIT 100) e JOIN core.branches b ON b.id = e.branch_id),
        'vitals', (SELECT coalesce(jsonb_agg(core.vitals_line(v) ORDER BY v.measured_at DESC), '[]')
                     FROM (SELECT id FROM emr.vitals WHERE tenant_id = v_t AND patient_id = p_patient AND voided_at IS NULL ORDER BY measured_at DESC LIMIT 60) x JOIN emr.vitals v ON v.tenant_id = v_t AND v.id = x.id),
        'prescriptions', (SELECT coalesce(jsonb_agg(core.prescription_line(r) ORDER BY r.issued_at DESC), '[]')
                            FROM (SELECT id FROM emr.prescriptions WHERE tenant_id = v_t AND patient_id = p_patient AND status <> 'draft' ORDER BY issued_at DESC LIMIT 50) x JOIN emr.prescriptions r ON r.tenant_id = v_t AND r.id = x.id));
END $$;

-- What a practitioner has to do: who waits, what is not signed, who should come back.
CREATE OR REPLACE FUNCTION app.my_work_get(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_me uuid; v_queue boolean;
BEGIN
    PERFORM core.assert_clinical_read('emr.write');
    PERFORM core.assert_branch(p_branch);
    v_me := core.my_practitioner();
    v_queue := core.has_feature('appointments') AND core.has_permission('appointment.manage');
    RETURN jsonb_build_object('practitioner', v_me IS NOT NULL,
        'queue', (SELECT coalesce(jsonb_agg(core.ticket_line(q) ORDER BY q.status = 'in_consultation' DESC, q.number), '[]') FROM sched.queue_tickets q
                   WHERE v_queue AND q.tenant_id = v_t AND q.branch_id = p_branch AND q.day = core.branch_today(p_branch) AND q.status IN ('waiting', 'called', 'in_consultation') AND (q.practitioner_id = v_me OR q.practitioner_id IS NULL)),
        -- Who still comes to this person today.
        'later', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'patient', core.patient_line(p), 'time', to_char(a.starts_at AT TIME ZONE core.branch_tz(p_branch), 'HH24:MI'),
                           'service', (SELECT s.name FROM clinic.services s WHERE s.tenant_id = v_t AND s.id = a.service_id)) ORDER BY a.starts_at), '[]')
                    FROM sched.appointments a JOIN patient.patients p ON p.tenant_id = v_t AND p.id = a.patient_id
                   WHERE v_queue AND a.tenant_id = v_t AND a.branch_id = p_branch AND a.practitioner_id = v_me AND a.status IN ('booked', 'confirmed')
                     AND a.starts_at >= core.branch_today(p_branch)::timestamp AT TIME ZONE core.branch_tz(p_branch) AND a.starts_at < (core.branch_today(p_branch) + 1)::timestamp AT TIME ZONE core.branch_tz(p_branch)),
        'unsigned', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'patient', core.patient_line(p), 'visit', core.local_time(e.visit_at, b.timezone), 'branch', b.name) ORDER BY e.visit_at), '[]')
                       FROM emr.encounters e JOIN patient.patients p ON p.tenant_id = e.tenant_id AND p.id = e.patient_id JOIN core.branches b ON b.id = e.branch_id
                      WHERE e.tenant_id = v_t AND e.practitioner_id = v_me AND e.status = 'open'),
        'followUps', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'patient', core.patient_line(p), 'reason', CASE WHEN NOT p.restricted THEN r.reason END, 'dueOn', r.due_on) ORDER BY r.due_on, r.id), '[]')
                        FROM sched.recalls r JOIN patient.patients p ON p.tenant_id = r.tenant_id AND p.id = r.patient_id
                       WHERE v_queue AND r.tenant_id = v_t AND r.branch_id = p_branch AND r.practitioner_id = v_me AND r.status IN ('due', 'contacted') AND r.due_on <= core.branch_today(p_branch) + 7 AND p.status <> 'deceased'));
END $$;

-- ---- Vitals -------------------------------------------------------------------------------------------

-- Often before the doctor starts. Goes to the open visit if there is one, and never changes the
-- note, so nurse and doctor work at the same time (C-13).
CREATE OR REPLACE FUNCTION app.vitals_save(p_patient uuid, p_branch uuid, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_id uuid; v_encounter uuid;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_feature('emr');
    PERFORM core.assert_permission('emr.vitals');
    PERFORM core.assert_branch(p_branch);
    PERFORM core.assert_patient_change(p_patient, 'emr.vitals');
    SELECT id INTO v_encounter FROM emr.encounters WHERE tenant_id = v_t AND patient_id = p_patient AND branch_id = p_branch AND status = 'open' AND visit_at > now() - interval '12 hours' ORDER BY visit_at DESC LIMIT 1;
    INSERT INTO emr.vitals (tenant_id, branch_id, patient_id, encounter_id, systolic, diastolic, pulse, temperature_c, breaths, spo2, weight_kg, height_cm, head_cm, glucose, pain, created_by)
    VALUES (v_t, p_branch, p_patient, v_encounter, (p_data ->> 'systolic')::int, (p_data ->> 'diastolic')::int, (p_data ->> 'pulse')::int, (p_data ->> 'temperatureC')::numeric, (p_data ->> 'breaths')::int, (p_data ->> 'spo2')::int,
            (p_data ->> 'weightKg')::numeric, (p_data ->> 'heightCm')::numeric, (p_data ->> 'headCm')::numeric, (p_data ->> 'glucose')::numeric, (p_data ->> 'pain')::int, core.current_user_id()) RETURNING id INTO v_id;
    PERFORM core.audit('vitals.added', 'vitals', v_id, jsonb_build_object('patient', p_patient), p_branch);
    PERFORM core.emit('visit.changed', jsonb_build_object('id', v_encounter), p_branch);
    RETURN v_id;
EXCEPTION WHEN check_violation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'One of the values is not possible. Check them again.' USING ERRCODE = 'RC400', HINT = 'invalid_input';
END $$;

-- Typed wrong, or the wrong patient. Kept, but no longer shown. Not after signing (C-1).
CREATE OR REPLACE FUNCTION app.vitals_void(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v emr.vitals%ROWTYPE;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_feature('emr');
    PERFORM core.assert_permission('emr.vitals');
    SELECT * INTO v FROM emr.vitals WHERE tenant_id = core.current_tenant() AND id = p_id AND voided_at IS NULL AND branch_id = ANY (core.my_branch_ids());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'measurement'); END IF;
    PERFORM core.assert_patient_change(v.patient_id, 'emr.vitals');
    IF (SELECT status FROM emr.encounters WHERE tenant_id = v.tenant_id AND id = v.encounter_id FOR UPDATE) = 'signed' THEN
        RAISE EXCEPTION 'This visit is signed. Write an addendum instead.' USING ERRCODE = 'RC422', HINT = 'encounter_signed';
    END IF;
    IF v.created_by <> core.current_user_id() AND NOT core.has_permission('emr.write') THEN
        RAISE EXCEPTION 'Only the person who measured, or a doctor, can remove this' USING ERRCODE = 'RC403', HINT = 'permission_denied';
    END IF;
    UPDATE emr.vitals SET voided_at = now(), voided_by = core.current_user_id() WHERE tenant_id = v.tenant_id AND id = p_id;
    PERFORM core.audit('vitals.voided', 'vitals', p_id, jsonb_build_object('patient', v.patient_id), v.branch_id);
    PERFORM core.emit('visit.changed', jsonb_build_object('id', v.encounter_id), v.branch_id);
END $$;

-- ---- Preparing a patient (EM-12) ----------------------------------------------------------------------------
-- Before the doctor: why the patient came, allergies, what was measured. Reception can do it without the
-- medical records: it sees what was measured since this patient arrived, and nothing older.
CREATE OR REPLACE FUNCTION app.preparation_get(p_ticket uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); q sched.queue_tickets%ROWTYPE;
BEGIN
    PERFORM core.assert_clinical_read('emr.vitals');
    SELECT * INTO q FROM sched.queue_tickets WHERE tenant_id = v_t AND id = p_ticket AND status <> 'undone' AND branch_id = ANY (core.my_branch_ids());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'ticket'); END IF;
    PERFORM core.assert_patient_open(q.patient_id);
    PERFORM core.log_access_once(q.patient_id);
    RETURN (SELECT jsonb_build_object('reason', q.note, 'noKnownAllergies', p.no_known_allergies,
        'allergies', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name, 'severity', h.severity) ORDER BY h.severity = 'severe' DESC NULLS LAST, h.id), '[]')
                        FROM patient.health_items h WHERE h.tenant_id = v_t AND h.patient_id = p.id AND h.kind = 'allergy' AND h.ended_at IS NULL),
        'vitals', (SELECT coalesce(jsonb_agg(core.vitals_line(v) ORDER BY v.measured_at DESC), '[]')
                     FROM emr.vitals v WHERE v.tenant_id = v_t AND v.patient_id = p.id AND v.branch_id = q.branch_id AND v.voided_at IS NULL AND v.measured_at >= q.created_at))
      FROM patient.patients p WHERE p.tenant_id = v_t AND p.id = q.patient_id);
END $$;

-- All of it in one step. "vitals" NULL: nothing was measured. "noKnownAllergies" NULL: not asked.
CREATE OR REPLACE FUNCTION app.preparation_save(p_ticket uuid, p_data jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); q sched.queue_tickets%ROWTYPE; x jsonb;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_feature('emr');
    PERFORM core.assert_permission('emr.vitals');
    SELECT * INTO q FROM sched.queue_tickets WHERE tenant_id = v_t AND id = p_ticket AND branch_id = ANY (core.my_branch_ids());
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'ticket'); END IF;
    PERFORM core.assert_patient_change(q.patient_id, 'emr.vitals'); -- the patient first, then the ticket: as when a visit starts
    UPDATE sched.queue_tickets SET note = nullif(btrim(p_data ->> 'reason'), '')
     WHERE tenant_id = v_t AND id = q.id AND status IN ('waiting', 'called', 'skipped', 'in_consultation') AND day = core.branch_today(branch_id) RETURNING * INTO q;
    IF NOT FOUND THEN RAISE EXCEPTION 'The queue has changed. Look at it again.' USING ERRCODE = 'RC409', HINT = 'status_changed'; END IF;
    FOR x IN SELECT * FROM jsonb_array_elements(coalesce(p_data -> 'allergies', '[]')) LOOP
        IF NOT EXISTS (SELECT 1 FROM patient.health_items WHERE tenant_id = v_t AND patient_id = q.patient_id AND kind = 'allergy' AND ended_at IS NULL AND lower(name) = lower(btrim(x ->> 'name'))) THEN
            PERFORM app.health_item_save(q.patient_id, NULL, NULL, jsonb_build_object('kind', 'allergy', 'name', x ->> 'name', 'severity', x ->> 'severity'));
        END IF;
    END LOOP;
    IF p_data ->> 'noKnownAllergies' IS NOT NULL THEN PERFORM app.no_known_allergies_set(q.patient_id, (p_data ->> 'noKnownAllergies')::boolean); END IF;
    IF p_data ->> 'vitals' IS NOT NULL THEN PERFORM app.vitals_save(q.patient_id, q.branch_id, p_data -> 'vitals'); END IF;
    PERFORM core.audit('queue.prepared', 'queue_ticket', q.id, jsonb_build_object('patient', q.patient_id), q.branch_id);
    PERFORM core.emit('queue.changed', jsonb_build_object('id', q.id, 'status', q.status), q.branch_id);
END $$;

-- ---- Templates and codes ----------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.template_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_feature('emr');
    IF NOT core.has_permission('emr.view') THEN PERFORM core.assert_permission('settings.manage'); END IF;
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'version', f.version, 'name', f.name, 'number', f.current_number, 'definition', v.definition, 'changedAt', v.created_at) ORDER BY f.id), '[]')
              FROM emr.form_templates f JOIN emr.form_template_versions v ON v.tenant_id = f.tenant_id AND v.template_id = f.id AND v.number = f.current_number
             WHERE f.tenant_id = core.current_tenant() AND f.archived_at IS NULL);
END $$;

-- Changed questions are a new version; visits written with the old ones keep them (C-6).
CREATE OR REPLACE FUNCTION app.template_save(p_id uuid, p_version int, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); f emr.form_templates%ROWTYPE; v_new boolean := true;
BEGIN
    PERFORM core.assert_clinic_settings();
    PERFORM core.assert_feature('emr');
    IF jsonb_typeof(p_data #> '{definition,sections}') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'This template cannot be saved like this' USING ERRCODE = 'RC400', HINT = 'invalid_input';
    END IF;
    IF p_id IS NULL THEN
        INSERT INTO emr.form_templates (tenant_id, name) VALUES (v_t, btrim(p_data ->> 'name')) RETURNING * INTO f;
    ELSE
        SELECT * INTO f FROM emr.form_templates WHERE tenant_id = v_t AND id = p_id AND archived_at IS NULL FOR UPDATE;
        IF NOT FOUND THEN PERFORM core.raise_stale(false, 'template'); END IF;
        IF f.version <> p_version THEN PERFORM core.raise_stale(true, 'template'); END IF;
        v_new := (SELECT definition FROM emr.form_template_versions WHERE tenant_id = v_t AND template_id = p_id AND number = f.current_number) IS DISTINCT FROM p_data -> 'definition';
        UPDATE emr.form_templates SET name = btrim(p_data ->> 'name'), current_number = current_number + v_new::int, archived_at = CASE WHEN (p_data ->> 'archived')::boolean THEN now() END
         WHERE tenant_id = v_t AND id = p_id RETURNING * INTO f;
    END IF;
    IF v_new THEN
        INSERT INTO emr.form_template_versions (tenant_id, template_id, number, definition, created_by) VALUES (v_t, f.id, f.current_number, p_data -> 'definition', core.current_user_id());
    END IF;
    PERFORM core.audit('template.saved', 'form_template', f.id, jsonb_build_object('name', f.name, 'number', f.current_number, 'archived', f.archived_at IS NOT NULL));
    RETURN jsonb_build_object('id', f.id, 'version', f.version);
EXCEPTION
    WHEN unique_violation THEN RAISE EXCEPTION 'Another template has this name' USING ERRCODE = 'RC409', HINT = 'duplicate';
    WHEN check_violation OR not_null_violation THEN RAISE EXCEPTION 'This template cannot be saved like this' USING ERRCODE = 'RC400', HINT = 'invalid_input';
END $$;

CREATE OR REPLACE FUNCTION app.icd10_search(p_text text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_text text := lower(btrim(coalesce(p_text, '')));
BEGIN
    PERFORM core.assert_clinical_read('emr.write');
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('code', x.code, 'name', x.name) ORDER BY x.rank, x.name), '[]') FROM (
                SELECT code, name, CASE WHEN starts_with(lower(code), v_text) THEN 0 WHEN starts_with(lower(name), v_text) THEN 1 ELSE 2 END AS rank FROM emr.icd10
                 WHERE length(v_text) >= 2 AND (starts_with(lower(code), v_text) OR (SELECT bool_and(strpos(lower(name), w) > 0) FROM unnest(string_to_array(v_text, ' ')) w)) ORDER BY 3, 2 LIMIT 20) x);
END $$;

-- ---- Signature: only its owner puts it in, so nobody signs for somebody else ---------------------------------

CREATE OR REPLACE FUNCTION app.my_signature_set(p_file uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_me uuid;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_feature('emr');
    PERFORM core.assert_permission('emr.sign');
    v_me := core.my_practitioner();
    IF v_me IS NULL THEN PERFORM core.raise_stale(false, 'practitioner'); END IF;
    IF p_file IS NOT NULL THEN PERFORM core.file_use(p_file, 'signature'); END IF;
    UPDATE clinic.practitioners SET signature_file_id = p_file WHERE tenant_id = core.current_tenant() AND id = v_me;
    PERFORM core.audit('practitioner.signature', 'practitioner', v_me, jsonb_build_object('file', p_file));
END $$;

-- p_practitioner NULL: one's own.
CREATE OR REPLACE FUNCTION app.signature_get(p_practitioner uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_feature('emr');
    IF NOT core.has_permission('emr.view') THEN PERFORM core.assert_permission('rx.view'); END IF;
    RETURN (SELECT jsonb_build_object('id', f.id, 'mime', f.mime) FROM clinic.practitioners p JOIN core.media_files f ON f.tenant_id = p.tenant_id AND f.id = p.signature_file_id
             WHERE p.tenant_id = core.current_tenant() AND p.id = coalesce(p_practitioner, core.my_practitioner()));
END $$;

COMMIT;
