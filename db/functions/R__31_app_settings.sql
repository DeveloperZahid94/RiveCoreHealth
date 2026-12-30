-- =============================================================================
-- Clinic setup: settings, hours, rooms, services, taxes, payment methods, checklist.
-- Clinic-wide things need settings.manage AND branch.all; a branch manager changes only
-- their own branches. Owned by rivecore_exec, so bound by RLS. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE rivecore_exec;

CREATE OR REPLACE FUNCTION app.settings_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_permission('settings.manage');
    RETURN (SELECT core.tenant_settings(t.id) || jsonb_build_object(
        'version', t.version, 'name', t.name, 'theme', t.theme, 'currency', t.currency, 'currencyInUse', core.currency_in_use(),
        'numbers', (SELECT jsonb_agg(jsonb_build_object('kind', n.kind, 'prefix', n.prefix, 'digits', n.digits, 'nextValue', n.next_value)
                                     ORDER BY array_position(ARRAY['patient', 'prescription', 'invoice', 'receipt', 'credit_note', 'purchase_order'], n.kind))
                      FROM core.number_sequences n WHERE n.tenant_id = t.id),
        'taxes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'rate', x.rate::text, 'version', x.version) ORDER BY lower(x.name)), '[]')
                    FROM bill.tax_rates x WHERE x.tenant_id = t.id AND x.archived_at IS NULL),
        'paymentMethods', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'kind', m.kind, 'version', m.version) ORDER BY m.id), '[]')
                    FROM bill.payment_methods m WHERE m.tenant_id = t.id AND m.archived_at IS NULL))
        FROM core.tenants t WHERE t.id = core.current_tenant());
END $$;

-- One section at a time, so two people on different tabs do not undo each other's work.
-- `profile` also carries the clinic's name and theme. The API has checked the values.
-- The currency is a label: no amount is converted. Once money was written down, a second yes is needed,
-- because earlier invoices, payments and expenses will show the new currency too.
CREATE OR REPLACE FUNCTION app.currency_set(p_version int, p_currency text, p_confirmed boolean) RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_version int; v_old text;
BEGIN
    PERFORM core.assert_clinic_settings();
    IF p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' THEN RAISE EXCEPTION 'Choose a currency from the list' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
    SELECT currency INTO v_old FROM core.tenants WHERE id = core.current_tenant() FOR UPDATE;
    IF v_old <> p_currency AND NOT coalesce(p_confirmed, false) AND core.currency_in_use() THEN
        RAISE EXCEPTION 'Amounts were already recorded. They are not converted; confirm the change.' USING ERRCODE = 'RC409', HINT = 'currency_in_use';
    END IF;
    UPDATE core.tenants SET currency = p_currency WHERE id = core.current_tenant() AND version = p_version RETURNING version INTO v_version;
    IF NOT FOUND THEN PERFORM core.raise_stale(true, 'setting'); END IF;
    PERFORM core.audit('settings.currency', 'tenant', core.current_tenant(), jsonb_build_object('from', v_old, 'to', p_currency));
    RETURN v_version;
END $$;

CREATE OR REPLACE FUNCTION app.settings_update(p_version int, p_section text, p_data jsonb) RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_version int; v_old jsonb;
BEGIN
    PERFORM core.assert_clinic_settings();
    v_old := core.tenant_settings(core.current_tenant()) -> p_section;
    IF v_old IS NULL THEN RAISE EXCEPTION 'Unknown setting' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
    IF p_section = 'security' AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_data -> 'twoStepRoles') r WHERE NOT EXISTS (SELECT 1 FROM core.roles x WHERE x.code = r)) THEN
        RAISE EXCEPTION 'Choose roles that exist' USING ERRCODE = 'RC400', HINT = 'invalid_input';
    END IF;
    -- Without the step "service" every online booking is for this one.
    IF p_section = 'questions' AND p_data ->> 'service' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM clinic.services s WHERE s.tenant_id = core.current_tenant() AND s.id = (p_data ->> 'service')::uuid AND s.archived_at IS NULL AND s.portal_bookable) THEN
        RAISE EXCEPTION 'Choose a service that patients can book online' USING ERRCODE = 'RC400', HINT = 'invalid_input';
    END IF;
    IF p_section = 'site' THEN PERFORM core.site_check(core.current_tenant(), p_data); END IF;
    IF p_section = 'site' AND p_data ->> 'template' IS DISTINCT FROM v_old ->> 'template' AND p_data ->> 'template' IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM core.site_templates t WHERE t.code = p_data ->> 'template' AND core.site_offered(core.current_tenant(), t)) THEN
        RAISE EXCEPTION 'Choose a template from the list' USING ERRCODE = 'RC400', HINT = 'invalid_input';
    END IF;
    -- Who lets the platform team in, and how well the owner's own sign-in is protected, is the owner's to decide.
    IF p_section = 'security' AND NOT core.is_owner() AND (p_data ->> 'supportBy' IS DISTINCT FROM v_old ->> 'supportBy' OR (v_old -> 'twoStepRoles' ? 'owner' AND NOT p_data -> 'twoStepRoles' ? 'owner')) THEN
        RAISE EXCEPTION 'Only an owner can change this' USING ERRCODE = 'RC403', HINT = 'forbidden';
    END IF;
    UPDATE core.tenants
       SET settings = settings || jsonb_build_object(p_section, p_data - 'name' - 'theme'),
           name  = CASE p_section WHEN 'profile' THEN btrim(p_data ->> 'name') ELSE name END,
           theme = CASE p_section WHEN 'profile' THEN p_data ->> 'theme' ELSE theme END
     WHERE id = core.current_tenant() AND version = p_version
    RETURNING version INTO v_version;
    IF NOT FOUND THEN PERFORM core.raise_stale(true, 'setting'); END IF;
    PERFORM core.audit('settings.updated', 'tenant', core.current_tenant(), jsonb_build_object('section', p_section, 'from', v_old, 'to', p_data));
    RETURN v_version;
END $$;

-- The next number can only go up: a number is never given twice.
CREATE OR REPLACE FUNCTION app.number_format_set(p_kind text, p_prefix text, p_digits int, p_next bigint) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_next bigint;
BEGIN
    PERFORM core.assert_clinic_settings();
    SELECT next_value INTO v_next FROM core.number_sequences WHERE tenant_id = core.current_tenant() AND kind = p_kind FOR UPDATE;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'number format'); END IF;
    IF p_next < v_next THEN
        RAISE EXCEPTION 'The next number cannot be lower than %, or a number would be used twice', v_next USING ERRCODE = 'RC422', HINT = 'number_used';
    END IF;
    UPDATE core.number_sequences SET prefix = p_prefix, digits = p_digits, next_value = p_next WHERE tenant_id = core.current_tenant() AND kind = p_kind;
    PERFORM core.audit('settings.number_format', 'tenant', core.current_tenant(),
                       jsonb_build_object('kind', p_kind, 'prefix', p_prefix, 'digits', p_digits, 'next', p_next));
END $$;

-- A tax rate that documents may refer to is never changed, only renamed or archived: a new
-- percentage is a new rate.
CREATE OR REPLACE FUNCTION app.tax_rate_save(p_id uuid, p_version int, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE v_id uuid := p_id; v_version int;
BEGIN
    PERFORM core.assert_clinic_settings();
    IF p_id IS NULL THEN
        INSERT INTO bill.tax_rates (tenant_id, name, rate) VALUES (core.current_tenant(), btrim(p_data ->> 'name'), (p_data ->> 'rate')::numeric)
        RETURNING id, version INTO v_id, v_version;
    ELSE
        IF (p_data ->> 'archived')::boolean AND EXISTS (SELECT 1 FROM clinic.services WHERE tenant_id = core.current_tenant() AND tax_rate_id = p_id AND archived_at IS NULL) THEN
            RAISE EXCEPTION 'Services still use this tax rate. Give them another one first.' USING ERRCODE = 'RC422', HINT = 'in_use';
        END IF;
        UPDATE bill.tax_rates SET name = btrim(p_data ->> 'name'), archived_at = CASE WHEN (p_data ->> 'archived')::boolean THEN now() END
         WHERE tenant_id = core.current_tenant() AND id = p_id AND version = p_version AND archived_at IS NULL RETURNING version INTO v_version;
        IF NOT FOUND THEN PERFORM core.raise_stale(EXISTS (SELECT 1 FROM bill.tax_rates WHERE id = p_id), 'tax rate'); END IF;
    END IF;
    PERFORM core.audit('tax_rate.saved', 'tax_rate', v_id, p_data);
    RETURN jsonb_build_object('id', v_id, 'version', v_version);
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'A tax rate with this name already exists' USING ERRCODE = 'RC409', HINT = 'duplicate';
END $$;

CREATE OR REPLACE FUNCTION app.payment_method_save(p_id uuid, p_version int, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE v_id uuid := p_id; v_version int;
BEGIN
    PERFORM core.assert_clinic_settings();
    IF p_id IS NULL THEN
        INSERT INTO bill.payment_methods (tenant_id, name, kind) VALUES (core.current_tenant(), btrim(p_data ->> 'name'), p_data ->> 'kind')
        RETURNING id, version INTO v_id, v_version;
    ELSE
        PERFORM 1 FROM bill.payment_methods WHERE tenant_id = core.current_tenant() AND archived_at IS NULL ORDER BY id FOR UPDATE;
        IF (p_data ->> 'archived')::boolean AND NOT EXISTS (SELECT 1 FROM bill.payment_methods WHERE tenant_id = core.current_tenant() AND archived_at IS NULL AND id <> p_id) THEN
            RAISE EXCEPTION 'Keep at least one payment method' USING ERRCODE = 'RC422', HINT = 'last_one';
        END IF;
        UPDATE bill.payment_methods SET name = btrim(p_data ->> 'name'), kind = p_data ->> 'kind', archived_at = CASE WHEN (p_data ->> 'archived')::boolean THEN now() END
         WHERE tenant_id = core.current_tenant() AND id = p_id AND version = p_version AND archived_at IS NULL RETURNING version INTO v_version;
        IF NOT FOUND THEN PERFORM core.raise_stale(EXISTS (SELECT 1 FROM bill.payment_methods WHERE id = p_id), 'payment method'); END IF;
    END IF;
    PERFORM core.audit('payment_method.saved', 'payment_method', v_id, p_data);
    RETURN jsonb_build_object('id', v_id, 'version', v_version);
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'A payment method with this name already exists' USING ERRCODE = 'RC409', HINT = 'duplicate';
END $$;

-- ---- Branches ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.branch_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v jsonb;
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_staff();
    PERFORM core.assert_branch(p_id);
    SELECT jsonb_build_object(
        'id', b.id, 'name', b.name, 'timezone', b.timezone, 'phone', b.phone, 'email', b.email, 'address', b.address, 'portalOpen', b.portal_open, 'version', b.version,
        'hours', (SELECT coalesce(jsonb_agg(jsonb_build_object('weekday', h.weekday, 'from', to_char(h.opens, 'HH24:MI'), 'to', to_char(h.closes, 'HH24:MI')) ORDER BY h.weekday, h.opens), '[]')
                    FROM core.branch_hours h WHERE h.branch_id = b.id),
        'holidays', (SELECT coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'name', d.name) ORDER BY d.day), '[]') FROM core.branch_holidays d WHERE d.branch_id = b.id),
        'rooms', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'kind', r.kind, 'version', r.version) ORDER BY lower(r.name)), '[]')
                    FROM clinic.rooms r WHERE r.branch_id = b.id AND r.archived_at IS NULL))
      INTO v FROM core.branches b WHERE b.id = p_id AND b.archived_at IS NULL;
    IF v IS NULL THEN PERFORM core.raise_stale(false, 'branch'); END IF;
    RETURN v;
END $$;

-- Replaces the opening hours and holidays as a whole.
CREATE OR REPLACE FUNCTION app.branch_hours_set(p_id uuid, p_version int, p_hours jsonb, p_holidays jsonb) RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_version int;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_permission('settings.manage');
    PERFORM core.assert_branch(p_id);
    UPDATE core.branches SET updated_by = core.current_user_id() WHERE id = p_id AND version = p_version AND archived_at IS NULL RETURNING version INTO v_version;
    IF NOT FOUND THEN PERFORM core.raise_stale(EXISTS (SELECT 1 FROM core.branches WHERE id = p_id AND archived_at IS NULL), 'branch'); END IF;
    DELETE FROM core.branch_hours WHERE tenant_id = core.current_tenant() AND branch_id = p_id;
    INSERT INTO core.branch_hours (tenant_id, branch_id, weekday, opens, closes)
    SELECT core.current_tenant(), p_id, h.weekday, h."from", h."to" FROM jsonb_to_recordset(p_hours) h (weekday smallint, "from" time, "to" time);
    IF EXISTS (SELECT 1 FROM core.branch_hours a JOIN core.branch_hours b USING (tenant_id, branch_id, weekday)
                WHERE a.branch_id = p_id AND a.opens < b.opens AND a.closes > b.opens) THEN
        RAISE EXCEPTION 'Two opening times on the same day overlap' USING ERRCODE = 'RC422', HINT = 'overlap';
    END IF;
    DELETE FROM core.branch_holidays WHERE tenant_id = core.current_tenant() AND branch_id = p_id;
    INSERT INTO core.branch_holidays (tenant_id, branch_id, day, name)
    SELECT core.current_tenant(), p_id, d.day, btrim(d.name) FROM jsonb_to_recordset(p_holidays) d (day date, name text);
    PERFORM core.audit('branch.hours_changed', 'branch', p_id, jsonb_build_object('hours', p_hours, 'holidays', p_holidays), p_id);
    PERFORM core.emit('branch.changed', jsonb_build_object('id', p_id), p_id);
    RETURN v_version;
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'The same day or time is there twice' USING ERRCODE = 'RC422', HINT = 'overlap';
END $$;

-- Its records stay. The last branch cannot go.
CREATE OR REPLACE FUNCTION app.branch_archive(p_id uuid, p_version int) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_clinic_settings();
    PERFORM core.assert_branch(p_id);
    PERFORM 1 FROM core.branches WHERE tenant_id = core.current_tenant() AND archived_at IS NULL ORDER BY id FOR UPDATE;
    IF NOT EXISTS (SELECT 1 FROM core.branches WHERE tenant_id = core.current_tenant() AND archived_at IS NULL AND id <> p_id) THEN
        RAISE EXCEPTION 'A clinic needs at least one branch' USING ERRCODE = 'RC422', HINT = 'last_one';
    END IF;
    IF EXISTS (SELECT 1 FROM sched.appointments WHERE tenant_id = core.current_tenant() AND branch_id = p_id AND starts_at > now() AND status IN ('booked', 'confirmed')) THEN
        RAISE EXCEPTION 'This branch still has appointments. Move or cancel them first.' USING ERRCODE = 'RC422', HINT = 'has_appointments';
    END IF;
    UPDATE core.branches SET archived_at = now(), updated_by = core.current_user_id() WHERE id = p_id AND version = p_version AND archived_at IS NULL;
    IF NOT FOUND THEN PERFORM core.raise_stale(EXISTS (SELECT 1 FROM core.branches WHERE id = p_id AND archived_at IS NULL), 'branch'); END IF;
    DELETE FROM clinic.schedules WHERE tenant_id = core.current_tenant() AND branch_id = p_id;
    PERFORM core.audit('branch.archived', 'branch', p_id, '{}', p_id);
    PERFORM core.emit('branch.changed', jsonb_build_object('id', p_id), p_id);
END $$;

CREATE OR REPLACE FUNCTION app.room_save(p_id uuid, p_version int, p_branch uuid, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE v_id uuid := p_id; v_version int;
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_permission('settings.manage');
    PERFORM core.assert_branch(p_branch);
    IF p_id IS NULL THEN
        INSERT INTO clinic.rooms (tenant_id, branch_id, name, kind) VALUES (core.current_tenant(), p_branch, btrim(p_data ->> 'name'), p_data ->> 'kind')
        RETURNING id, version INTO v_id, v_version;
    ELSE
        IF (p_data ->> 'archived')::boolean AND EXISTS (SELECT 1 FROM clinic.schedules WHERE tenant_id = core.current_tenant() AND room_id = p_id) THEN
            RAISE EXCEPTION 'A schedule still uses this room. Change the schedule first.' USING ERRCODE = 'RC422', HINT = 'in_use';
        END IF;
        IF (p_data ->> 'archived')::boolean AND EXISTS (SELECT 1 FROM sched.appointments WHERE tenant_id = core.current_tenant() AND room_id = p_id AND starts_at > now() AND status IN ('booked', 'confirmed')) THEN
            RAISE EXCEPTION 'Appointments are planned in this room. Move or cancel them first.' USING ERRCODE = 'RC422', HINT = 'has_appointments';
        END IF;
        UPDATE clinic.rooms SET name = btrim(p_data ->> 'name'), kind = p_data ->> 'kind', archived_at = CASE WHEN (p_data ->> 'archived')::boolean THEN now() END
         WHERE tenant_id = core.current_tenant() AND branch_id = p_branch AND id = p_id AND version = p_version AND archived_at IS NULL RETURNING version INTO v_version;
        IF NOT FOUND THEN PERFORM core.raise_stale(EXISTS (SELECT 1 FROM clinic.rooms WHERE id = p_id AND branch_id = p_branch), 'room'); END IF;
    END IF;
    PERFORM core.audit('room.saved', 'room', v_id, p_data, p_branch);
    RETURN jsonb_build_object('id', v_id, 'version', v_version);
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'This branch already has a room with this name' USING ERRCODE = 'RC409', HINT = 'duplicate';
END $$;

-- ---- Services ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.service_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_staff();
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
                'id', s.id, 'name', s.name, 'category', c.name, 'durationMin', s.duration_min, 'bufferMin', s.buffer_min, 'price', s.price::text, 'taxRateId', s.tax_rate_id,
                'portalBookable', s.portal_bookable, 'chartCode', s.chart_code, 'version', s.version,
                'practitioners', (SELECT count(*) FROM clinic.practitioner_services ps JOIN clinic.practitioners p ON p.tenant_id = ps.tenant_id AND p.id = ps.practitioner_id
                                   WHERE ps.tenant_id = s.tenant_id AND ps.service_id = s.id AND p.archived_at IS NULL))
                ORDER BY c.id, s.id), '[]')
            FROM clinic.services s JOIN clinic.service_categories c ON c.tenant_id = s.tenant_id AND c.id = s.category_id
            WHERE s.tenant_id = core.current_tenant() AND s.archived_at IS NULL);
END $$;

-- The category is given by name and made if it is new. Everyone who sees patients offers a
-- new service; that is changed on the person's page.
CREATE OR REPLACE FUNCTION app.service_save(p_id uuid, p_version int, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE v_id uuid := p_id; v_version int; v_category uuid; v_name text := btrim(p_data ->> 'category'); v_tax uuid := (p_data ->> 'taxRateId')::uuid;
BEGIN
    PERFORM core.assert_clinic_settings();
    IF p_data ->> 'chartCode' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM emr.dental_conditions WHERE code = p_data ->> 'chartCode' AND treatment) THEN PERFORM core.raise_stale(false, 'chart mark'); END IF;
    IF v_tax IS NOT NULL AND NOT EXISTS (SELECT 1 FROM bill.tax_rates WHERE tenant_id = core.current_tenant() AND id = v_tax AND archived_at IS NULL) THEN
        PERFORM core.raise_stale(false, 'tax rate');
    END IF;
    INSERT INTO clinic.service_categories (tenant_id, name) VALUES (core.current_tenant(), v_name) ON CONFLICT DO NOTHING;
    SELECT id INTO STRICT v_category FROM clinic.service_categories WHERE tenant_id = core.current_tenant() AND lower(name) = lower(v_name);
    IF p_id IS NULL THEN
        INSERT INTO clinic.services (tenant_id, category_id, name, duration_min, buffer_min, price, tax_rate_id, portal_bookable, chart_code)
        VALUES (core.current_tenant(), v_category, btrim(p_data ->> 'name'), (p_data ->> 'durationMin')::int, coalesce((p_data ->> 'bufferMin')::int, 0), (p_data ->> 'price')::numeric, v_tax, (p_data ->> 'portalBookable')::boolean, p_data ->> 'chartCode')
        RETURNING id, version INTO v_id, v_version;
        INSERT INTO clinic.practitioner_services (tenant_id, practitioner_id, service_id)
        SELECT tenant_id, id, v_id FROM clinic.practitioners WHERE tenant_id = core.current_tenant() AND archived_at IS NULL;
    ELSE
        UPDATE clinic.services
           SET category_id = v_category, name = btrim(p_data ->> 'name'), duration_min = (p_data ->> 'durationMin')::int, buffer_min = coalesce((p_data ->> 'bufferMin')::int, 0), price = (p_data ->> 'price')::numeric,
               tax_rate_id = v_tax, portal_bookable = (p_data ->> 'portalBookable')::boolean, chart_code = p_data ->> 'chartCode', archived_at = CASE WHEN (p_data ->> 'archived')::boolean THEN now() END
         WHERE tenant_id = core.current_tenant() AND id = p_id AND version = p_version AND archived_at IS NULL RETURNING version INTO v_version;
        IF NOT FOUND THEN PERFORM core.raise_stale(EXISTS (SELECT 1 FROM clinic.services WHERE id = p_id), 'service'); END IF;
    END IF;
    PERFORM core.audit('service.saved', 'service', v_id, p_data);
    RETURN jsonb_build_object('id', v_id, 'version', v_version);
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'A service with this name already exists' USING ERRCODE = 'RC409', HINT = 'duplicate';
END $$;

-- ---- First-run checklist (CS-9): what is there, counted live, not ticked by hand ------------

CREATE OR REPLACE FUNCTION app.setup_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); s jsonb;
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_permission('settings.manage');
    PERFORM core.assert_permission('branch.all');
    s := core.tenant_settings(v_t);
    RETURN jsonb_build_object(
        'version', (SELECT version FROM core.tenants WHERE id = v_t),
        'done', s #> '{setup,done}',
        'steps', jsonb_build_object(
            'profile', (s #>> '{profile,phone}') IS NOT NULL OR (s #>> '{profile,email}') IS NOT NULL,
            'hours', NOT EXISTS (SELECT 1 FROM core.branches b WHERE b.tenant_id = v_t AND b.archived_at IS NULL
                                    AND NOT EXISTS (SELECT 1 FROM core.branch_hours h WHERE h.tenant_id = v_t AND h.branch_id = b.id)),
            'practitioner', EXISTS (SELECT 1 FROM clinic.practitioners WHERE tenant_id = v_t AND archived_at IS NULL),
            'schedule', EXISTS (SELECT 1 FROM clinic.schedules x JOIN clinic.practitioners p ON p.tenant_id = x.tenant_id AND p.id = x.practitioner_id
                                 WHERE x.tenant_id = v_t AND p.archived_at IS NULL),
            'prices', EXISTS (SELECT 1 FROM clinic.services WHERE tenant_id = v_t AND archived_at IS NULL AND price IS NOT NULL),
            'staff', (SELECT count(*) > 1 FROM core.users WHERE tenant_id = v_t AND archived_at IS NULL)));
END $$;

COMMIT;
