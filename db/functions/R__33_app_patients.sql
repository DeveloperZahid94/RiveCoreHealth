-- =============================================================================
-- Patients and files. A patient belongs to the whole clinic, so there is no branch check;
-- a restricted record opens only for its named staff and the owners (C-11).
-- Clinical parts need emr.view: without it they are left out, never sent and hidden (C-10).
-- Owned by rivecore_exec, so bound by RLS. Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on

-- ---- Internal checks, SECURITY INVOKER: still under RLS as the calling function's owner ------
BEGIN;
CREATE OR REPLACE FUNCTION core.is_owner() RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT EXISTS (SELECT 1 FROM core.user_roles WHERE tenant_id = core.current_tenant() AND user_id = core.current_user_id() AND role_code = 'owner') $$;

-- The patient exists here and this person may open the record. A merged record follows the one it leads to.
CREATE OR REPLACE FUNCTION core.assert_patient_open(p_patient uuid) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_restricted boolean; v_id uuid;
BEGIN
    SELECT restricted, coalesce(merged_into, id) INTO v_restricted, v_id FROM patient.patients WHERE tenant_id = core.current_tenant() AND id = p_patient;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'patient'); END IF;
    IF v_restricted AND NOT core.is_owner() AND NOT EXISTS (
            SELECT 1 FROM patient.restricted_to WHERE tenant_id = core.current_tenant() AND patient_id = v_id AND user_id = core.current_user_id()) THEN
        RAISE EXCEPTION 'This record is restricted. Ask the clinic owner for access.' USING ERRCODE = 'RC403', HINT = 'record_restricted';
    END IF;
END $$;

-- Before changing anything of a patient. Locks the patient, so a merge cannot happen meanwhile.
CREATE OR REPLACE FUNCTION core.assert_patient_change(p_patient uuid, p_permission text) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_permission(p_permission);
    PERFORM core.assert_patient_open(p_patient);
    IF (SELECT merged_into FROM patient.patients WHERE tenant_id = core.current_tenant() AND id = p_patient FOR UPDATE) IS NOT NULL THEN
        RAISE EXCEPTION 'This record was merged into another one. Work in that record.' USING ERRCODE = 'RC422', HINT = 'patient_merged';
    END IF;
END $$;

CREATE OR REPLACE FUNCTION core.log_access(p_patient uuid, p_purpose text, p_entity uuid DEFAULT NULL) RETURNS void
LANGUAGE sql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
    INSERT INTO core.access_log (tenant_id, patient_id, user_id, purpose, entity_id, restricted, ip, request_id)
    SELECT p.tenant_id, p.id, core.current_user_id(), p_purpose, p_entity, p.restricted, core.current_ip(), core.current_request_id()
      FROM patient.patients p WHERE p.tenant_id = core.current_tenant() AND p.id = p_patient
$$;

-- For the parts of a page that are asked for on their own: written down once, not again for each part.
CREATE OR REPLACE FUNCTION core.log_access_once(p_patient uuid) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT core.log_access(p_patient, 'record') WHERE NOT EXISTS (
        SELECT 1 FROM core.access_log l WHERE l.tenant_id = core.current_tenant() AND l.patient_id = p_patient AND l.user_id = core.current_user_id() AND l.purpose = 'record' AND l.created_at > now() - interval '5 minutes')
$$;

CREATE OR REPLACE FUNCTION core.document_is_clinical(p_category text) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT p_category IN ('clinical', 'lab_result', 'imaging', 'referral') $$;

-- Takes a file for one use. Only the person who uploaded it can, and only once, so a guessed
-- id never attaches somebody else's file.
CREATE OR REPLACE FUNCTION core.file_use(p_file uuid, p_as text) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    UPDATE core.media_files SET used_as = p_as
     WHERE tenant_id = core.current_tenant() AND id = p_file AND used_as IS NULL AND created_by = core.current_user_id()
       AND (p_as = 'document' OR mime LIKE 'image/%');
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'file'); END IF;
END $$;

-- What a list may show. A restricted patient is a name and a number, nothing more.
CREATE OR REPLACE FUNCTION core.patient_line(p patient.patients) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('id', p.id, 'mrn', p.mrn, 'fullName', p.full_name, 'restricted', p.restricted, 'status', p.status)
        || CASE WHEN p.restricted THEN jsonb_build_object('sex', NULL, 'birthDate', NULL, 'birthEstimated', false, 'phone', NULL)
           ELSE jsonb_build_object('sex', p.sex, 'birthDate', p.birth_date, 'birthEstimated', p.birth_estimated, 'phone', p.phone) END
$$;

-- Same phone, or same name and birthday. The last 9 digits, so a country code does not matter.
CREATE OR REPLACE FUNCTION core.patient_duplicates(p_data jsonb) RETURNS SETOF patient.patients
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT p.* FROM patient.patients p
     WHERE p.tenant_id = core.current_tenant() AND p.merged_into IS NULL
       -- As in the search: a restricted record is not found by its phone number.
       AND ((NOT p.restricted AND length(regexp_replace(p_data ->> 'phone', '\D', '', 'g')) >= 5
             AND right(p.phone_digits, 9) = right(regexp_replace(p_data ->> 'phone', '\D', '', 'g'), 9))
            OR (lower(p.full_name) = lower(btrim(p_data ->> 'fullName')) AND p.birth_date = (p_data ->> 'birthDate')::date))
     ORDER BY lower(p.full_name) = lower(btrim(p_data ->> 'fullName')) DESC, p.full_name LIMIT 5
$$;

SET LOCAL ROLE rivecore_exec;

-- ---- Files -------------------------------------------------------------------------------

-- Before the bytes are stored: may this person, and is there room in the plan?
-- Before the API takes the bytes: may this person send a file at all?
CREATE OR REPLACE FUNCTION app.media_allowed() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_writable();
    -- A receipt, or somebody's own picture at the check-in.
    IF NOT (core.has_permission('patient.manage') OR core.has_permission('expense.manage') OR EXISTS (SELECT 1 FROM hr.people WHERE tenant_id = core.current_tenant() AND user_id = core.current_user_id() AND attendance)) THEN
        PERFORM core.assert_permission('settings.manage');
    END IF;
END $$;

CREATE OR REPLACE FUNCTION app.media_register(p_id uuid, p_mime text, p_size int, p_sha256 bytea) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_max int;
BEGIN
    PERFORM core.assert_tenant_writable();
    -- A receipt, or somebody's own picture at the check-in.
    IF NOT (core.has_permission('patient.manage') OR core.has_permission('expense.manage') OR EXISTS (SELECT 1 FROM hr.people WHERE tenant_id = core.current_tenant() AND user_id = core.current_user_id() AND attendance)) THEN
        PERFORM core.assert_permission('settings.manage');
    END IF;
    PERFORM 1 FROM core.tenants WHERE id = v_t FOR UPDATE; -- two uploads cannot both take the last space
    SELECT l.max_storage_mb INTO v_max FROM core.tenant_limits(v_t) l;
    IF (SELECT coalesce(sum(size_bytes), 0) FROM core.media_files WHERE tenant_id = v_t) + p_size > v_max * 1048576::bigint THEN
        RAISE EXCEPTION 'The storage of your plan (% MB) is full. Upgrade the plan to add more files.', v_max USING ERRCODE = 'RC403', HINT = 'plan_limit';
    END IF;
    INSERT INTO core.media_files (id, tenant_id, mime, size_bytes, sha256, created_by) VALUES (p_id, v_t, p_mime, p_size, p_sha256, core.current_user_id());
END $$;

CREATE OR REPLACE FUNCTION app.logo_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_staff();
    RETURN (SELECT jsonb_build_object('id', f.id, 'mime', f.mime) FROM core.tenants t JOIN core.media_files f ON f.tenant_id = t.id AND f.id = t.logo_file_id
             WHERE t.id = core.current_tenant());
END $$;

-- p_file NULL: removes the logo.
CREATE OR REPLACE FUNCTION app.logo_set(p_file uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_clinic_settings();
    IF p_file IS NOT NULL THEN PERFORM core.file_use(p_file, 'logo'); END IF;
    UPDATE core.tenants SET logo_file_id = p_file WHERE id = core.current_tenant();
    PERFORM core.audit('settings.logo', 'tenant', core.current_tenant(), jsonb_build_object('file', p_file));
END $$;

-- ---- Finding and registering ----------------------------------------------------------------

-- Every word must be in the name; or a phone, MRN or identity number. Nothing typed: the newest.
-- An old number of a merged record leads to the record that is in use. One page of 25, and how many there are.
DROP FUNCTION IF EXISTS app.patient_search(text); -- it had no pages before
CREATE OR REPLACE FUNCTION app.patient_search(p_text text, p_offset int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_t uuid := core.current_tenant();
    v_text text := lower(btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')));
    v_words text[] := ARRAY(SELECT '%' || replace(replace(replace(w, '\', '\\'), '%', '\%'), '_', '\_') || '%' FROM unnest(string_to_array(v_text, ' ')) w);
    v_digits text := CASE WHEN v_text ~ '^[\d\s()+./-]+$' THEN regexp_replace(v_text, '\D', '', 'g') ELSE '' END;
BEGIN
    PERFORM core.assert_tenant_readable();
    -- The pharmacy looks up a customer whose name or number it knows; it does not leaf through the patients.
    IF NOT core.has_permission('patient.view') THEN
        IF NOT (core.has_feature('pharmacy') AND core.has_permission('pharmacy.dispense')) THEN PERFORM core.assert_permission('patient.view'); END IF;
        IF length(v_text) < 3 THEN RETURN '{"rows": [], "total": 0}'; END IF;
    END IF;
    IF v_text = '' THEN
        RETURN (SELECT jsonb_build_object('rows', coalesce(jsonb_agg(core.patient_line(p) ORDER BY p.id DESC), '[]'), 'total', (SELECT count(*) FROM patient.patients WHERE tenant_id = v_t AND merged_into IS NULL))
                  FROM (SELECT * FROM patient.patients WHERE tenant_id = v_t AND merged_into IS NULL ORDER BY id DESC LIMIT 25 OFFSET p_offset) p);
    END IF;
    RETURN (
        WITH hit AS (
            SELECT coalesce(p.merged_into, p.id) AS id,
                   CASE WHEN lower(p.mrn) = v_text THEN 0 WHEN lower(p.full_name) LIKE ltrim(v_words[1], '%') THEN 1 ELSE 2 END AS rank
              FROM patient.patients p
             WHERE p.tenant_id = v_t
               AND (lower(p.full_name) LIKE ALL (v_words) OR lower(p.mrn) = v_text
                    -- the plain comparison first: it is much cheaper on a hundred thousand rows
                    OR (v_digits <> '' AND strpos(p.mrn, right(ltrim(v_digits, '0'), 1)) > 0 AND ltrim(regexp_replace(p.mrn, '\D', '', 'g'), '0') = ltrim(v_digits, '0'))
                    -- a phone number is personal: a restricted record is not found by it
                    OR (length(v_digits) >= 4 AND NOT p.restricted AND strpos(p.phone_digits, v_digits) > 0))
            UNION ALL
            SELECT coalesce(p.merged_into, p.id), 0 FROM patient.identifiers i JOIN patient.patients p ON p.tenant_id = i.tenant_id AND p.id = i.patient_id
             WHERE i.tenant_id = v_t AND lower(i.value) = v_text AND NOT p.restricted),
        best AS (SELECT id, min(rank) AS rank FROM hit GROUP BY id),
        page AS (SELECT p, b.rank, lower(p.full_name) AS name FROM best b JOIN patient.patients p ON p.tenant_id = v_t AND p.id = b.id ORDER BY b.rank, lower(p.full_name), p.id LIMIT 25 OFFSET p_offset)
        SELECT jsonb_build_object('rows', coalesce(jsonb_agg(core.patient_line(page.p) ORDER BY rank, name, (page.p).id), '[]'), 'total', (SELECT count(*) FROM best)) FROM page);
END $$;

CREATE OR REPLACE FUNCTION app.patient_duplicates_find(p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_permission('patient.manage');
    RETURN (SELECT coalesce(jsonb_agg(core.patient_line(d)), '[]') FROM core.patient_duplicates(p_data) d);
END $$;

-- p_id NULL: registers, in the branch the person works in. A likely duplicate is refused
-- unless the person has seen it ("duplicateOk").
CREATE OR REPLACE FUNCTION app.patient_save(p_id uuid, p_version int, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
    v_t uuid := core.current_tenant(); v_id uuid := p_id; v_version int; v_constraint text;
    v_branch uuid := (p_data ->> 'branchId')::uuid; v_birth date := (p_data ->> 'birthDate')::date; v_old jsonb; v_fields text[] := '{}';
BEGIN
    IF v_birth > current_date + 1 THEN -- a clinic east of UTC may already have tomorrow's date
        RAISE EXCEPTION 'The date of birth is in the future' USING ERRCODE = 'RC400', HINT = 'invalid_input';
    END IF;
    IF p_id IS NULL THEN
        PERFORM core.assert_tenant_writable();
        PERFORM core.assert_permission('patient.manage');
        PERFORM core.assert_branch(v_branch);
        IF NOT coalesce((p_data ->> 'duplicateOk')::boolean, false) AND EXISTS (SELECT 1 FROM core.patient_duplicates(p_data)) THEN
            RAISE EXCEPTION 'This patient may already be registered' USING ERRCODE = 'RC409', HINT = 'possible_duplicate';
        END IF;
        INSERT INTO patient.patients (tenant_id, branch_id, mrn, full_name, sex, birth_date, birth_estimated, phone, email, address, wants_whatsapp, created_by)
        VALUES (v_t, v_branch, coalesce(p_data ->> 'mrn', core.next_number('patient')), btrim(p_data ->> 'fullName'), p_data ->> 'sex', v_birth, coalesce((p_data ->> 'birthEstimated')::boolean, false),
                btrim(p_data ->> 'phone'), lower(p_data ->> 'email'), p_data ->> 'address', coalesce((p_data ->> 'wantsWhatsapp')::boolean, false), core.current_user_id())
        RETURNING id, version INTO v_id, v_version;
    ELSE
        PERFORM core.assert_patient_change(p_id, 'patient.manage');
        SELECT to_jsonb(p) INTO v_old FROM patient.patients p WHERE p.tenant_id = v_t AND p.id = p_id;
        UPDATE patient.patients SET full_name = btrim(p_data ->> 'fullName'), sex = p_data ->> 'sex', birth_date = v_birth, birth_estimated = coalesce((p_data ->> 'birthEstimated')::boolean, false),
               phone = btrim(p_data ->> 'phone'), email = lower(p_data ->> 'email'), address = p_data ->> 'address', wants_whatsapp = coalesce((p_data ->> 'wantsWhatsapp')::boolean, wants_whatsapp), status = coalesce(p_data ->> 'status', status)
         WHERE tenant_id = v_t AND id = p_id AND version = p_version RETURNING version INTO v_version;
        IF NOT FOUND THEN PERFORM core.raise_stale(true, 'patient'); END IF;
        v_fields := ARRAY(SELECT x.key FROM patient.patients p CROSS JOIN jsonb_each(to_jsonb(p)) x
                           WHERE p.tenant_id = v_t AND p.id = p_id AND x.value IS DISTINCT FROM v_old -> x.key AND x.key NOT IN ('version', 'updated_at', 'phone_digits'));
        DELETE FROM patient.identifiers WHERE tenant_id = v_t AND patient_id = p_id;
        DELETE FROM patient.contacts WHERE tenant_id = v_t AND patient_id = p_id;
    END IF;
    INSERT INTO patient.identifiers (tenant_id, patient_id, kind, value)
    SELECT v_t, v_id, x ->> 'kind', btrim(x ->> 'value') FROM jsonb_array_elements(coalesce(p_data -> 'identifiers', '[]')) x;
    INSERT INTO patient.contacts (tenant_id, patient_id, position, full_name, relation, phone, guardian)
    SELECT v_t, v_id, n, btrim(x ->> 'fullName'), btrim(x ->> 'relation'), x ->> 'phone', coalesce((x ->> 'guardian')::boolean, false)
      FROM jsonb_array_elements(coalesce(p_data -> 'contacts', '[]')) WITH ORDINALITY AS c (x, n);
    -- Which fields, not their values: the audit log is read by people who may not see the patient.
    PERFORM core.audit(CASE WHEN p_id IS NULL THEN 'patient.registered' ELSE 'patient.updated' END, 'patient', v_id, jsonb_build_object('fields', v_fields), v_branch);
    RETURN jsonb_build_object('id', v_id, 'version', v_version);
EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint = 'patients_tenant_id_mrn_key' THEN
        RAISE EXCEPTION 'The next patient number is already in use. Change it under Settings, Billing and numbers.' USING ERRCODE = 'RC409', HINT = 'number_used';
    END IF;
    RAISE EXCEPTION 'Another patient already has this identity number. Search for it to find them.' USING ERRCODE = 'RC409', HINT = 'identifier_taken';
END $$;

-- ---- One patient --------------------------------------------------------------------------

-- The record as this person may see it. Every opening is logged (C-5).
CREATE OR REPLACE FUNCTION app.patient_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_clinical boolean;
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_permission('patient.view');
    PERFORM core.assert_patient_open(p_id);
    v_clinical := core.has_permission('emr.view');
    PERFORM core.log_access(p_id, 'record');
    RETURN (
        SELECT jsonb_build_object(
            'id', p.id, 'version', p.version, 'mrn', p.mrn, 'fullName', p.full_name, 'sex', p.sex, 'birthDate', p.birth_date, 'birthEstimated', p.birth_estimated,
            'phone', p.phone, 'email', p.email, 'address', p.address, 'wantsWhatsapp', p.wants_whatsapp, 'status', p.status, 'hasPhoto', p.photo_file_id IS NOT NULL,
            'registeredAt', p.created_at, 'branch', (SELECT b.name FROM core.branches b WHERE b.tenant_id = v_t AND b.id = p.branch_id),
            'noKnownAllergies', p.no_known_allergies, 'restricted', p.restricted,
            'mergedInto', (SELECT jsonb_build_object('id', m.id, 'mrn', m.mrn, 'fullName', m.full_name) FROM patient.patients m WHERE m.tenant_id = v_t AND m.id = p.merged_into),
            'identifiers', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', i.kind, 'value', i.value) ORDER BY i.kind), '[]') FROM patient.identifiers i WHERE i.tenant_id = v_t AND i.patient_id = p.id),
            'contacts', (SELECT coalesce(jsonb_agg(jsonb_build_object('fullName', c.full_name, 'relation', c.relation, 'phone', c.phone, 'guardian', c.guardian) ORDER BY c.position), '[]')
                           FROM patient.contacts c WHERE c.tenant_id = v_t AND c.patient_id = p.id),
            'clinical', v_clinical,
            'balance', CASE WHEN core.reads_bills() THEN core.patient_balance(p.id)::text END,
            'nextAppointment', (SELECT jsonb_build_object('day', (a.starts_at AT TIME ZONE b.timezone)::date, 'time', to_char(a.starts_at AT TIME ZONE b.timezone, 'HH24:MI'))
                                  FROM sched.appointments a JOIN core.branches b ON b.id = a.branch_id WHERE a.tenant_id = v_t AND a.patient_id = p.id AND a.starts_at > now()
                                   AND a.status IN ('booked', 'confirmed') AND core.has_feature('appointments') ORDER BY a.starts_at LIMIT 1),
            'health', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'kind', h.kind, 'name', h.name, 'detail', h.detail, 'severity', h.severity, 'ended', h.ended_at IS NOT NULL, 'version', h.version)
                                ORDER BY h.ended_at IS NOT NULL, h.severity = 'severe' DESC NULLS LAST, h.id), '[]')
                         FROM patient.health_items h WHERE h.tenant_id = v_t AND h.patient_id = p.id AND (v_clinical OR (h.kind IN ('allergy', 'alert') AND h.ended_at IS NULL))),
            'consents', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'givenOn', c.given_on, 'givenBy', c.given_by, 'withdrawnAt', c.withdrawn_at,
                                'document', (SELECT jsonb_build_object('id', d.id, 'title', d.title) FROM patient.documents d WHERE d.tenant_id = v_t AND d.id = c.document_id))
                                ORDER BY c.withdrawn_at IS NOT NULL, c.id DESC), '[]')
                           FROM patient.consents c WHERE c.tenant_id = v_t AND c.patient_id = p.id),
            -- Only owners decide who opens a restricted record.
            'restrictedTo', CASE WHEN core.is_owner() THEN (SELECT coalesce(jsonb_agg(r.user_id), '[]') FROM patient.restricted_to r WHERE r.tenant_id = v_t AND r.patient_id = p.id) END)
        FROM patient.patients p WHERE p.tenant_id = v_t AND p.id = p_id);
END $$;

-- What happened, newest first. 
CREATE OR REPLACE FUNCTION app.patient_timeline_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_clinical boolean;
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_permission('patient.view');
    PERFORM core.assert_patient_open(p_id);
    v_clinical := core.has_permission('emr.view');
    IF v_clinical THEN PERFORM core.log_access_once(p_id); END IF; -- it names diagnoses
    RETURN (
        SELECT coalesce(jsonb_agg(jsonb_build_object('kind', x.kind, 'at', x.at, 'title', x.title, 'by', u.full_name) ORDER BY x.at DESC), '[]')
        FROM (SELECT * FROM (
                SELECT 'registered' AS kind, created_at AS at, NULL::text AS title, created_by AS who FROM patient.patients WHERE tenant_id = v_t AND id = p_id
                UNION ALL SELECT 'document', created_at, title, created_by FROM patient.documents
                           WHERE tenant_id = v_t AND patient_id = p_id AND archived_at IS NULL AND (v_clinical OR NOT core.document_is_clinical(category))
                UNION ALL SELECT 'consent_given', created_at, kind, created_by FROM patient.consents WHERE tenant_id = v_t AND patient_id = p_id
                UNION ALL SELECT 'consent_withdrawn', withdrawn_at, kind, withdrawn_by FROM patient.consents WHERE tenant_id = v_t AND patient_id = p_id AND withdrawn_at IS NOT NULL
                UNION ALL SELECT 'visit', visit_at, (SELECT string_agg(d.name, ', ' ORDER BY d.position) FROM emr.diagnoses d WHERE d.tenant_id = v_t AND d.encounter_id = e.id),
                                 (SELECT p.user_id FROM clinic.practitioners p WHERE p.tenant_id = v_t AND p.id = e.practitioner_id)
                            FROM emr.encounters e WHERE v_clinical AND e.tenant_id = v_t AND e.patient_id = p_id AND e.status <> 'discarded'
                UNION ALL SELECT 'prescription', issued_at, number, (SELECT p.user_id FROM clinic.practitioners p WHERE p.tenant_id = v_t AND p.id = r.practitioner_id)
                            FROM emr.prescriptions r WHERE v_clinical AND r.tenant_id = v_t AND r.patient_id = p_id AND r.status NOT IN ('draft', 'cancelled')
                UNION ALL SELECT 'invoice', issued_at, number, issued_by FROM bill.invoices WHERE core.reads_bills() AND tenant_id = v_t AND patient_id = p_id AND status = 'issued'
                UNION ALL SELECT 'merged', m.created_at, s.mrn, m.created_by FROM patient.merges m JOIN patient.patients s ON s.tenant_id = v_t AND s.id = m.source_id
                           WHERE m.tenant_id = v_t AND m.target_id = p_id AND m.undone_at IS NULL) e
              ORDER BY at DESC LIMIT 100) x
        LEFT JOIN core.users u ON u.tenant_id = v_t AND u.id = x.who);
END $$;

-- p_file NULL: removes the photo.
CREATE OR REPLACE FUNCTION app.patient_photo_set(p_id uuid, p_file uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_patient_change(p_id, 'patient.manage');
    IF p_file IS NOT NULL THEN PERFORM core.file_use(p_file, 'photo'); END IF;
    UPDATE patient.patients SET photo_file_id = p_file WHERE tenant_id = core.current_tenant() AND id = p_id;
    PERFORM core.audit('patient.photo', 'patient', p_id, jsonb_build_object('file', p_file));
END $$;

CREATE OR REPLACE FUNCTION app.patient_photo_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_permission('patient.view');
    PERFORM core.assert_patient_open(p_id);
    RETURN (SELECT jsonb_build_object('id', f.id, 'mime', f.mime) FROM patient.patients p JOIN core.media_files f ON f.tenant_id = p.tenant_id AND f.id = p.photo_file_id
             WHERE p.tenant_id = core.current_tenant() AND p.id = p_id);
END $$;

-- ---- Medical background ----------------------------------------------------------------------

-- Alerts are for everyone at the desk, allergies for who prepares a patient; the rest is clinical and
-- recorded by nurses and doctors, who can also read it.
-- p_id NULL: adds. "ended": resolved, stopped, or entered by mistake.
CREATE OR REPLACE FUNCTION app.health_item_save(p_patient uuid, p_id uuid, p_version int, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE v_t uuid := core.current_tenant(); v_id uuid := p_id; v_version int; v_kind text := p_data ->> 'kind'; v_ended boolean := coalesce((p_data ->> 'ended')::boolean, false);
BEGIN
    PERFORM core.assert_tenant_writable();
    IF p_id IS NOT NULL THEN -- the kind cannot change: it decides who may see the entry
        SELECT kind INTO v_kind FROM patient.health_items WHERE tenant_id = v_t AND patient_id = p_patient AND id = p_id;
        IF NOT FOUND THEN PERFORM core.raise_stale(false, 'entry'); END IF;
    END IF;
    PERFORM core.assert_patient_change(p_patient, CASE WHEN v_kind = 'alert' THEN 'patient.manage' ELSE 'emr.vitals' END);
    -- An allergy that disappears is a danger: changing or ending one is for who reads the record.
    IF v_kind <> 'alert' AND (v_kind <> 'allergy' OR p_id IS NOT NULL) THEN PERFORM core.assert_permission('emr.view'); END IF;
    IF p_id IS NULL THEN
        INSERT INTO patient.health_items (tenant_id, patient_id, kind, name, detail, severity, created_by)
        VALUES (v_t, p_patient, v_kind, btrim(p_data ->> 'name'), p_data ->> 'detail', CASE WHEN v_kind = 'allergy' THEN coalesce(p_data ->> 'severity', 'unknown') END, core.current_user_id())
        RETURNING id, version INTO v_id, v_version;
    ELSE
        UPDATE patient.health_items SET name = btrim(p_data ->> 'name'), detail = p_data ->> 'detail',
               severity = CASE WHEN v_kind = 'allergy' THEN coalesce(p_data ->> 'severity', 'unknown') END,
               ended_at = CASE WHEN v_ended THEN coalesce(ended_at, now()) END
         WHERE tenant_id = v_t AND id = p_id AND version = p_version RETURNING version INTO v_version;
        IF NOT FOUND THEN PERFORM core.raise_stale(true, 'entry'); END IF;
    END IF;
    IF v_kind = 'allergy' AND NOT v_ended THEN
        UPDATE patient.patients SET no_known_allergies = false WHERE tenant_id = v_t AND id = p_patient AND no_known_allergies;
    END IF;
    PERFORM core.audit(CASE WHEN p_id IS NULL THEN 'health.added' WHEN v_ended THEN 'health.ended' ELSE 'health.updated' END, 'health_item', v_id, jsonb_build_object('patient', p_patient, 'kind', v_kind));
    RETURN jsonb_build_object('id', v_id, 'version', v_version);
END $$;

-- "Asked, and there are none" is not the same as "nobody asked".
CREATE OR REPLACE FUNCTION app.no_known_allergies_set(p_patient uuid, p_none boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_patient_change(p_patient, 'emr.vitals');
    IF p_none AND EXISTS (SELECT 1 FROM patient.health_items WHERE tenant_id = core.current_tenant() AND patient_id = p_patient AND kind = 'allergy' AND ended_at IS NULL) THEN
        RAISE EXCEPTION 'An allergy is recorded. End it first if it is wrong.' USING ERRCODE = 'RC422', HINT = 'has_allergies';
    END IF;
    UPDATE patient.patients SET no_known_allergies = p_none WHERE tenant_id = core.current_tenant() AND id = p_patient;
    PERFORM core.audit('patient.no_known_allergies', 'patient', p_patient, jsonb_build_object('none', p_none));
END $$;

-- ---- Documents and consents -------------------------------------------------------------------

-- Reception may scan a referral letter in, and then no longer sees it.
CREATE OR REPLACE FUNCTION app.document_add(p_patient uuid, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_id uuid; v_visit uuid := (p_data ->> 'encounterId')::uuid;
BEGIN
    PERFORM core.assert_patient_change(p_patient, 'patient.manage');
    IF jsonb_array_length(coalesce(p_data -> 'teeth', '[]')) > 0 THEN PERFORM core.assert_feature('dental'); END IF;
    IF v_visit IS NOT NULL AND NOT EXISTS (SELECT 1 FROM emr.encounters WHERE tenant_id = core.current_tenant() AND id = v_visit AND patient_id = p_patient AND status <> 'discarded') THEN PERFORM core.raise_stale(false, 'visit'); END IF;
    PERFORM core.file_use((p_data ->> 'fileId')::uuid, 'document');
    INSERT INTO patient.documents (tenant_id, patient_id, file_id, category, title, dated, teeth, encounter_id, created_by)
    VALUES (core.current_tenant(), p_patient, (p_data ->> 'fileId')::uuid, p_data ->> 'category', btrim(p_data ->> 'title'), (p_data ->> 'dated')::date,
            ARRAY(SELECT DISTINCT t::smallint FROM jsonb_array_elements_text(coalesce(p_data -> 'teeth', '[]')) t ORDER BY 1), v_visit, core.current_user_id())
    RETURNING id INTO v_id;
    PERFORM core.audit('document.added', 'document', v_id, jsonb_build_object('patient', p_patient, 'category', p_data ->> 'category'));
    RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION app.document_list(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_clinical boolean;
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_permission('patient.view');
    PERFORM core.assert_patient_open(p_patient);
    v_clinical := core.has_permission('emr.view');
    IF v_clinical THEN PERFORM core.log_access_once(p_patient); END IF;
    RETURN (
        SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'category', d.category, 'title', d.title, 'dated', d.dated, 'teeth', to_jsonb(d.teeth), 'mime', f.mime, 'sizeBytes', f.size_bytes, 'released', d.released_at IS NOT NULL,
                    'addedAt', d.created_at, 'addedBy', u.full_name) ORDER BY d.dated DESC, d.id DESC), '[]')
          FROM patient.documents d JOIN core.media_files f ON f.tenant_id = d.tenant_id AND f.id = d.file_id JOIN core.users u ON u.tenant_id = d.tenant_id AND u.id = d.created_by
         WHERE d.tenant_id = core.current_tenant() AND d.patient_id = p_patient AND d.archived_at IS NULL AND (v_clinical OR NOT core.document_is_clinical(d.category)));
END $$;

-- Which file to send. Logged before a single byte leaves.
CREATE OR REPLACE FUNCTION app.document_open(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE d patient.documents%ROWTYPE;
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_permission('patient.view');
    SELECT * INTO d FROM patient.documents WHERE tenant_id = core.current_tenant() AND id = p_id AND archived_at IS NULL;
    IF NOT FOUND OR (core.document_is_clinical(d.category) AND NOT core.has_permission('emr.view')) THEN PERFORM core.raise_stale(false, 'document'); END IF;
    PERFORM core.assert_patient_open(d.patient_id);
    PERFORM core.log_access(d.patient_id, 'document', d.id);
    RETURN (SELECT jsonb_build_object('id', f.id, 'mime', f.mime) FROM core.media_files f WHERE f.tenant_id = d.tenant_id AND f.id = d.file_id);
END $$;

-- For a wrong scan or the wrong patient. The file is kept.
CREATE OR REPLACE FUNCTION app.document_archive(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE d patient.documents%ROWTYPE;
BEGIN
    PERFORM core.assert_tenant_writable();
    SELECT * INTO d FROM patient.documents WHERE tenant_id = core.current_tenant() AND id = p_id AND archived_at IS NULL;
    IF NOT FOUND OR (core.document_is_clinical(d.category) AND NOT core.has_permission('emr.view')) THEN PERFORM core.raise_stale(false, 'document'); END IF;
    PERFORM core.assert_patient_change(d.patient_id, 'patient.manage');
    UPDATE patient.documents SET archived_at = now() WHERE tenant_id = d.tenant_id AND id = p_id;
    PERFORM core.audit('document.archived', 'document', p_id, jsonb_build_object('patient', d.patient_id));
END $$;

CREATE OR REPLACE FUNCTION app.consent_record(p_patient uuid, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_id uuid; v_document uuid := (p_data ->> 'documentId')::uuid;
BEGIN
    PERFORM core.assert_patient_change(p_patient, 'patient.manage');
    IF v_document IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM patient.documents WHERE tenant_id = core.current_tenant() AND id = v_document AND patient_id = p_patient AND category = 'consent' AND archived_at IS NULL) THEN
        PERFORM core.raise_stale(false, 'document');
    END IF;
    INSERT INTO patient.consents (tenant_id, patient_id, kind, given_on, given_by, document_id, created_by)
    VALUES (core.current_tenant(), p_patient, p_data ->> 'kind', (p_data ->> 'givenOn')::date, p_data ->> 'givenBy', v_document, core.current_user_id()) RETURNING id INTO v_id;
    PERFORM core.audit('consent.given', 'consent', v_id, jsonb_build_object('patient', p_patient, 'kind', p_data ->> 'kind'));
    RETURN v_id;
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'This consent is already recorded' USING ERRCODE = 'RC409', HINT = 'duplicate';
END $$;

CREATE OR REPLACE FUNCTION app.consent_withdraw(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_patient uuid;
BEGIN
    PERFORM core.assert_tenant_writable();
    SELECT patient_id INTO v_patient FROM patient.consents WHERE tenant_id = core.current_tenant() AND id = p_id AND withdrawn_at IS NULL;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'consent'); END IF;
    PERFORM core.assert_patient_change(v_patient, 'patient.manage');
    UPDATE patient.consents SET withdrawn_at = now(), withdrawn_by = core.current_user_id() WHERE tenant_id = core.current_tenant() AND id = p_id;
    PERFORM core.audit('consent.withdrawn', 'consent', p_id, jsonb_build_object('patient', v_patient));
END $$;

-- ---- Restricting and merging --------------------------------------------------------------------

-- Owners only: anyone else could lock colleagues out, or let themselves in.
CREATE OR REPLACE FUNCTION app.patient_restrict(p_id uuid, p_version int, p_restricted boolean, p_users uuid[]) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_users uuid[] := CASE WHEN p_restricted THEN ARRAY(SELECT DISTINCT unnest(p_users)) ELSE '{}' END;
BEGIN
    PERFORM core.assert_patient_change(p_id, 'patient.view');
    IF NOT core.is_owner() THEN RAISE EXCEPTION 'Only the clinic owner can restrict a record' USING ERRCODE = 'RC403', HINT = 'permission_denied'; END IF;
    IF (SELECT count(*) FROM core.users WHERE tenant_id = v_t AND id = ANY (v_users) AND archived_at IS NULL) <> cardinality(v_users) THEN
        PERFORM core.raise_stale(false, 'person');
    END IF;
    UPDATE patient.patients SET restricted = p_restricted WHERE tenant_id = v_t AND id = p_id AND version = p_version;
    IF NOT FOUND THEN PERFORM core.raise_stale(true, 'patient'); END IF;
    UPDATE patient.patients SET restricted = p_restricted WHERE tenant_id = v_t AND merged_into = p_id;
    DELETE FROM patient.restricted_to WHERE tenant_id = v_t AND patient_id = p_id;
    INSERT INTO patient.restricted_to (tenant_id, patient_id, user_id) SELECT v_t, p_id, unnest(v_users);
    PERFORM core.audit(CASE WHEN p_restricted THEN 'patient.restricted' ELSE 'patient.unrestricted' END, 'patient', p_id, jsonb_build_object('users', v_users));
END $$;

-- Moves everything of the source to the target. The source keeps its own details and number,
-- and leads to the target. Later modules add their rows to `moved`, here and in unmerge.
CREATE OR REPLACE FUNCTION app.patient_merge(p_source uuid, p_target uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_id uuid; v_health uuid[]; v_documents uuid[]; v_consents uuid[]; v_appointments uuid[]; v_tickets uuid[]; v_recalls uuid[]; v_visits uuid[]; v_vitals uuid[]; v_prescriptions uuid[]; v_invoices uuid[]; v_payments uuid[]; v_dispensations uuid[]; v_dental uuid[]; v_plans uuid[]; v_links uuid[]; v_reviews uuid[];
BEGIN
    IF p_source = p_target THEN RAISE EXCEPTION 'Choose another patient' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
    -- Always in the same order, so two merges cannot wait for each other.
    FOREACH v_id IN ARRAY ARRAY[least(p_source, p_target), greatest(p_source, p_target)] LOOP PERFORM core.assert_patient_change(v_id, 'patient.merge'); END LOOP;
    IF EXISTS (SELECT 1 FROM patient.patients WHERE tenant_id = v_t AND merged_into = p_source) THEN
        RAISE EXCEPTION 'Other records were merged into this one. Merge in the other direction.' USING ERRCODE = 'RC422', HINT = 'merge_direction';
    END IF;
    IF (SELECT restricted FROM patient.patients WHERE tenant_id = v_t AND id = p_source) <> (SELECT restricted FROM patient.patients WHERE tenant_id = v_t AND id = p_target) THEN
        RAISE EXCEPTION 'One of the two records is restricted. Make both the same first.' USING ERRCODE = 'RC422', HINT = 'record_restricted';
    END IF;
    WITH m AS (UPDATE patient.health_items SET patient_id = p_target WHERE tenant_id = v_t AND patient_id = p_source RETURNING id) SELECT array_agg(id) INTO v_health FROM m;
    WITH m AS (UPDATE patient.documents SET patient_id = p_target WHERE tenant_id = v_t AND patient_id = p_source RETURNING id) SELECT array_agg(id) INTO v_documents FROM m;
    -- A consent the target has already stays behind; so does a withdrawn one of the same kind.
    WITH m AS (UPDATE patient.consents c SET patient_id = p_target WHERE c.tenant_id = v_t AND c.patient_id = p_source
                  AND NOT EXISTS (SELECT 1 FROM patient.consents x WHERE x.tenant_id = v_t AND x.patient_id = p_target AND x.kind = c.kind) RETURNING id) SELECT array_agg(id) INTO v_consents FROM m;
    WITH m AS (UPDATE sched.appointments SET patient_id = p_target WHERE tenant_id = v_t AND patient_id = p_source RETURNING id) SELECT array_agg(id) INTO v_appointments FROM m;
    WITH m AS (UPDATE sched.queue_tickets SET patient_id = p_target WHERE tenant_id = v_t AND patient_id = p_source RETURNING id) SELECT array_agg(id) INTO v_tickets FROM m;
    WITH m AS (UPDATE sched.recalls SET patient_id = p_target WHERE tenant_id = v_t AND patient_id = p_source RETURNING id) SELECT array_agg(id) INTO v_recalls FROM m;
    WITH m AS (UPDATE emr.encounters SET patient_id = p_target WHERE tenant_id = v_t AND patient_id = p_source RETURNING id) SELECT array_agg(id) INTO v_visits FROM m;
    WITH m AS (UPDATE emr.vitals SET patient_id = p_target WHERE tenant_id = v_t AND patient_id = p_source RETURNING id) SELECT array_agg(id) INTO v_vitals FROM m;
    WITH m AS (UPDATE emr.prescriptions SET patient_id = p_target WHERE tenant_id = v_t AND patient_id = p_source RETURNING id) SELECT array_agg(id) INTO v_prescriptions FROM m;
    WITH m AS (UPDATE bill.invoices SET patient_id = p_target WHERE tenant_id = v_t AND patient_id = p_source RETURNING id) SELECT array_agg(id) INTO v_invoices FROM m;
    WITH m AS (UPDATE bill.payments SET patient_id = p_target WHERE tenant_id = v_t AND patient_id = p_source RETURNING id) SELECT array_agg(id) INTO v_payments FROM m;
    WITH m AS (UPDATE inv.dispensations SET patient_id = p_target WHERE tenant_id = v_t AND patient_id = p_source RETURNING id) SELECT array_agg(id) INTO v_dispensations FROM m;
    WITH m AS (UPDATE emr.dental_records SET patient_id = p_target WHERE tenant_id = v_t AND patient_id = p_source RETURNING id) SELECT array_agg(id) INTO v_dental FROM m;
    WITH m AS (UPDATE emr.treatment_plans SET patient_id = p_target WHERE tenant_id = v_t AND patient_id = p_source RETURNING id) SELECT array_agg(id) INTO v_plans FROM m;
    WITH m AS (UPDATE patient.reviews SET patient_id = p_target WHERE tenant_id = v_t AND patient_id = p_source RETURNING id) SELECT array_agg(id) INTO v_reviews FROM m;
    -- Portal accounts follow; one that sees both records keeps one of them.
    -- Who registered online made a record of their own, and was let in to that one only. Joined with another record
    -- it stays closed until staff confirm whose it is. The same when the other record is joined into theirs.
    UPDATE patient.portal_links l SET verified_at = NULL FROM patient.patients p
     WHERE l.tenant_id = v_t AND l.patient_id IN (p_source, p_target) AND l.ended_at IS NULL AND l.verified_by IS NULL AND p.tenant_id = v_t AND p.id = l.patient_id AND p.created_by IS NULL;
    UPDATE patient.portal_links l SET ended_at = now() WHERE l.tenant_id = v_t AND l.patient_id = p_source AND l.ended_at IS NULL
       AND EXISTS (SELECT 1 FROM patient.portal_links x WHERE x.tenant_id = v_t AND x.account_id = l.account_id AND x.patient_id = p_target AND x.ended_at IS NULL);
    WITH m AS (UPDATE patient.portal_links SET patient_id = p_target, needs_review = false WHERE tenant_id = v_t AND patient_id = p_source AND ended_at IS NULL RETURNING id) SELECT array_agg(id) INTO v_links FROM m;
    -- "No known allergies" does not survive an allergy that came along.
    UPDATE patient.patients SET no_known_allergies = false WHERE tenant_id = v_t AND id = p_target AND no_known_allergies
       AND EXISTS (SELECT 1 FROM patient.health_items WHERE tenant_id = v_t AND patient_id = p_target AND kind = 'allergy' AND ended_at IS NULL);
    UPDATE patient.patients SET merged_into = p_target WHERE tenant_id = v_t AND id = p_source;
    INSERT INTO patient.merges (tenant_id, source_id, target_id, moved, created_by)
    VALUES (v_t, p_source, p_target, jsonb_build_object('health', coalesce(v_health, '{}'), 'documents', coalesce(v_documents, '{}'), 'consents', coalesce(v_consents, '{}'),
            'appointments', coalesce(v_appointments, '{}'), 'tickets', coalesce(v_tickets, '{}'), 'recalls', coalesce(v_recalls, '{}'),
            'visits', coalesce(v_visits, '{}'), 'vitals', coalesce(v_vitals, '{}'), 'prescriptions', coalesce(v_prescriptions, '{}'), 'invoices', coalesce(v_invoices, '{}'), 'payments', coalesce(v_payments, '{}'), 'dispensations', coalesce(v_dispensations, '{}'),
            'dental', coalesce(v_dental, '{}'), 'plans', coalesce(v_plans, '{}'), 'links', coalesce(v_links, '{}'), 'reviews', coalesce(v_reviews, '{}')), core.current_user_id());
    PERFORM core.audit('patient.merged', 'patient', p_source, jsonb_build_object('into', p_target));
END $$;

-- Takes a merge back: what it moved returns; what was added since stays with the target.
CREATE OR REPLACE FUNCTION app.patient_unmerge(p_source uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); m patient.merges%ROWTYPE;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_permission('patient.merge');
    PERFORM core.assert_patient_open(p_source);
    SELECT * INTO m FROM patient.merges WHERE tenant_id = v_t AND source_id = p_source AND undone_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'merge'); END IF;
    PERFORM core.assert_patient_change(m.target_id, 'patient.merge');
    UPDATE patient.health_items SET patient_id = p_source WHERE tenant_id = v_t AND patient_id = m.target_id AND id IN (SELECT jsonb_array_elements_text(m.moved -> 'health')::uuid);
    UPDATE patient.documents    SET patient_id = p_source WHERE tenant_id = v_t AND patient_id = m.target_id AND id IN (SELECT jsonb_array_elements_text(m.moved -> 'documents')::uuid);
    UPDATE patient.consents     SET patient_id = p_source WHERE tenant_id = v_t AND patient_id = m.target_id AND id IN (SELECT jsonb_array_elements_text(m.moved -> 'consents')::uuid);
    UPDATE sched.appointments SET patient_id = p_source WHERE tenant_id = v_t AND patient_id = m.target_id AND id IN (SELECT jsonb_array_elements_text(m.moved -> 'appointments')::uuid);
    UPDATE sched.queue_tickets SET patient_id = p_source WHERE tenant_id = v_t AND patient_id = m.target_id AND id IN (SELECT jsonb_array_elements_text(m.moved -> 'tickets')::uuid);
    UPDATE sched.recalls SET patient_id = p_source WHERE tenant_id = v_t AND patient_id = m.target_id AND id IN (SELECT jsonb_array_elements_text(m.moved -> 'recalls')::uuid);
    UPDATE emr.encounters SET patient_id = p_source WHERE tenant_id = v_t AND patient_id = m.target_id AND id IN (SELECT jsonb_array_elements_text(m.moved -> 'visits')::uuid);
    UPDATE emr.vitals SET patient_id = p_source WHERE tenant_id = v_t AND patient_id = m.target_id AND id IN (SELECT jsonb_array_elements_text(m.moved -> 'vitals')::uuid);
    UPDATE emr.prescriptions SET patient_id = p_source WHERE tenant_id = v_t AND patient_id = m.target_id AND id IN (SELECT jsonb_array_elements_text(m.moved -> 'prescriptions')::uuid);
    UPDATE bill.invoices SET patient_id = p_source WHERE tenant_id = v_t AND patient_id = m.target_id AND id IN (SELECT jsonb_array_elements_text(m.moved -> 'invoices')::uuid);
    UPDATE inv.dispensations SET patient_id = p_source WHERE tenant_id = v_t AND patient_id = m.target_id AND id IN (SELECT jsonb_array_elements_text(m.moved -> 'dispensations')::uuid);
    UPDATE emr.dental_records SET patient_id = p_source WHERE tenant_id = v_t AND patient_id = m.target_id AND id IN (SELECT jsonb_array_elements_text(m.moved -> 'dental')::uuid);
    UPDATE emr.treatment_plans SET patient_id = p_source WHERE tenant_id = v_t AND patient_id = m.target_id AND id IN (SELECT jsonb_array_elements_text(m.moved -> 'plans')::uuid);
    UPDATE patient.reviews SET patient_id = p_source WHERE tenant_id = v_t AND patient_id = m.target_id AND id IN (SELECT jsonb_array_elements_text(m.moved -> 'reviews')::uuid);
    UPDATE patient.portal_links l SET patient_id = p_source,
           -- back to the record they made themselves: theirs again
           verified_at = CASE WHEN l.relation = 'self' AND p.created_by IS NULL THEN coalesce(l.verified_at, now()) ELSE l.verified_at END
      FROM patient.patients p WHERE p.tenant_id = v_t AND p.id = p_source AND l.tenant_id = v_t AND l.patient_id = m.target_id AND l.id IN (SELECT jsonb_array_elements_text(m.moved -> 'links')::uuid);
    -- Payments follow their invoices, also those taken since. One for invoices of both stays.
    UPDATE bill.payments p SET patient_id = p_source WHERE p.tenant_id = v_t AND p.patient_id = m.target_id AND p_source = ALL (
        SELECT i.patient_id FROM bill.payment_allocations a JOIN bill.invoices i ON i.tenant_id = v_t AND i.id = a.invoice_id WHERE a.tenant_id = v_t AND a.payment_id = p.id);
    UPDATE patient.patients SET merged_into = NULL WHERE tenant_id = v_t AND id = p_source;
    UPDATE patient.merges SET undone_at = now(), undone_by = core.current_user_id() WHERE tenant_id = v_t AND id = m.id;
    PERFORM core.audit('patient.unmerged', 'patient', p_source, jsonb_build_object('from', m.target_id));
END $$;
COMMIT;
