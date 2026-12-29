-- =============================================================================
-- What a demo clinic starts with (SA-15): invented people, ten weeks of visits, invoices and
-- payments to report on, and a full week ahead. Made with the functions the clinic uses, then
-- moved into the past. Only what the plan includes. Nothing here is a real person (P-8).
-- Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

CREATE OR REPLACE FUNCTION auth.fill_demo(p_tenant uuid, p_owner uuid) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_main uuid; v_tz text; v_today date; v_now timestamptz := now(); r jsonb; s record; x record; d date; i int; n int := 0; v uuid; v_at timestamptz; v_version int; v_total numeric; v_paid numeric;
    v_people uuid[] := '{}'; v_doctors uuid[] := '{}'; v_users uuid[] := '{}'; v_services uuid[]; v_methods uuid[]; v_patient uuid; v_template record; v_answers jsonb; v_place uuid; v_supplier uuid; v_lines jsonb := '[]';
    v_week jsonb := (SELECT jsonb_agg(jsonb_build_object('weekday', w, 'from', f, 'to', t) ORDER BY w, f) FROM generate_series(1, 5) w, (VALUES ('09:00', '13:00'), ('14:00', '18:00')) h (f, t));
    v_times text[] := '{09:00,10:15,11:30,14:00,15:30,16:45}';
    v_names jsonb := '[["Maria Lopez","female","1990-05-01"],["Omar Hassan","male","1958-11-23"],["John Smith","male","1975-02-28"],["Aisha Khan","female","1984-07-09"],["Paul Dupont","male","1949-01-30"],["Nora Okafor","female","2001-12-05"],
                       ["Elena Petrova","female","1967-03-17"],["Kenji Sato","male","1992-09-02"],["Grace Mbeki","female","1979-06-21"],["Tom Fischer","male","1988-10-11"],["Priya Nair","female","1996-04-26"],["Carlos Mendes","male","1954-08-08"],
                       ["Hannah Berg","female","2004-02-13"],["Ali Demir","male","1971-12-19"],["Sofia Rossi","female","1963-01-05"],["Ben Carter","male","1999-07-30"]]';
    v_reasons text[] := '{Regular check,Pain for three days,Follow-up,Check of blood pressure,Sensitive to cold,Sore throat}';
    v_findings text[] := '{Healthy,Inflammation,Improving,High blood pressure,Sensitive teeth,Sore throat}';
BEGIN
    UPDATE core.users SET status = 'active' WHERE id = p_owner; -- for this transaction: the owner is still invited
    PERFORM set_config('app.tenant_id', p_tenant::text, true), set_config('app.user_id', p_owner::text, true);
    SELECT id, timezone INTO STRICT v_main, v_tz FROM core.branches WHERE tenant_id = p_tenant;
    v_today := core.branch_today(v_main);

    -- The clinic.
    r := app.settings_get();
    PERFORM app.settings_update((r ->> 'version')::int, 'profile', (r -> 'profile') || jsonb_build_object('name', (SELECT name FROM core.tenants WHERE id = p_tenant), 'theme', (SELECT theme FROM core.tenants WHERE id = p_tenant), 'phone', '+1 555 0100', 'email', 'hello@demo.invalid'));
    PERFORM app.branch_hours_set(v_main, 1, v_week, '[]');
    IF (SELECT max_branches FROM core.tenant_limits(p_tenant)) > 1 THEN
        r := app.branch_save(NULL, NULL, jsonb_build_object('name', 'West', 'timezone', v_tz, 'phone', '+1 555 0101'));
        PERFORM app.branch_hours_set((r ->> 'id')::uuid, 1, v_week, '[]');
    END IF;
    UPDATE clinic.services SET price = 25 + 5 * (duration_min / 5), portal_bookable = duration_min <= 30 WHERE tenant_id = p_tenant;
    v_services := ARRAY(SELECT id FROM clinic.services WHERE tenant_id = p_tenant AND archived_at IS NULL ORDER BY duration_min, name LIMIT 6);

    -- Who treats: the owner, and one invented colleague.
    PERFORM app.staff_save(p_owner, (SELECT version FROM core.users WHERE id = p_owner), jsonb_build_object('fullName', (SELECT full_name FROM core.users WHERE id = p_owner), 'roles', '["owner","doctor"]'::jsonb, 'branchIds', '[]'::jsonb), NULL);
    v_users := ARRAY[p_owner];
    IF (SELECT max_staff FROM core.tenant_limits(p_tenant)) > 1 THEN
        PERFORM app.staff_save(NULL, NULL, jsonb_build_object('fullName', 'Dana Demo', 'email', 'dana.' || p_tenant || '@demo.invalid', 'roles', '["doctor"]'::jsonb, 'branchIds', jsonb_build_array(v_main)), sha256(gen_random_uuid()::text::bytea));
        UPDATE core.users SET status = 'active' WHERE tenant_id = p_tenant AND id <> p_owner RETURNING id INTO v;
        v_users := v_users || v;
    END IF;
    FOREACH v IN ARRAY v_users LOOP
        r := app.practitioner_save(v, NULL, '{"title":"Dr","registrationNo":"DEMO","portalVisible":true,"about":null,"active":true,"specialties":[],"services":null}');
        PERFORM app.schedule_set((r ->> 'id')::uuid, (r ->> 'version')::int, v_main, v_week);
        v_doctors := v_doctors || (r ->> 'id')::uuid;
    END LOOP;

    -- Patients, registered over the last months.
    FOR i IN 0 .. jsonb_array_length(v_names) - 1 LOOP
        r := app.patient_save(NULL, NULL, jsonb_build_object('branchId', v_main, 'fullName', v_names -> i ->> 0, 'sex', v_names -> i ->> 1, 'birthDate', v_names -> i ->> 2, 'birthEstimated', false, 'phone', '+1 555 02' || lpad(i::text, 2, '0'),
                                                               'email', NULL, 'address', (10 + i) || ' Example Street', 'contacts', '[]'::jsonb));
        v_people := v_people || (r ->> 'id')::uuid;
        IF i % 3 = 0 THEN PERFORM app.no_known_allergies_set((r ->> 'id')::uuid, true); END IF;
    END LOOP;
    PERFORM app.health_item_save(v_people[1], NULL, NULL, '{"kind":"allergy","name":"Penicillin","detail":"Rash","severity":"severe"}');
    PERFORM app.health_item_save(v_people[2], NULL, NULL, '{"kind":"condition","name":"High blood pressure","detail":null,"severity":null}');
    PERFORM app.health_item_save(v_people[5], NULL, NULL, '{"kind":"alert","name":"Needs a wheelchair","detail":null,"severity":null}');
    UPDATE patient.patients p SET created_at = v_now - make_interval(days => 76 - 4 * o.n::int) FROM unnest(v_people) WITH ORDINALITY o (id, n) WHERE p.tenant_id = p_tenant AND p.id = o.id;

    -- What happened: at most three appointments on each working day.
    IF core.has_feature('emr') THEN
        SELECT f.id, f.current_number AS number, t.definition INTO v_template FROM emr.form_templates f JOIN emr.form_template_versions t ON t.tenant_id = f.tenant_id AND t.template_id = f.id AND t.number = f.current_number
         WHERE f.tenant_id = p_tenant AND f.archived_at IS NULL ORDER BY f.id LIMIT 1;
    END IF;
    v_methods := ARRAY(SELECT id FROM bill.payment_methods WHERE tenant_id = p_tenant ORDER BY id);
    PERFORM set_config('app.moving_clinic', 'on', true); -- signed and issued, then moved into the past
    FOR d IN SELECT g::date FROM generate_series(v_today - 70, v_today - 1, interval '1 day') g WHERE extract(isodow FROM g) < 6 LOOP
        FOR i IN 1 .. 2 + (d - v_today + 700) % 2 LOOP
            n := n + 1;
            v_patient := v_people[1 + (n * 7) % least(cardinality(v_people), 3 + (70 - (v_today - d)) / 4)]; -- only who was registered by then
            v_at := (d + v_times[2 * i - n % 2]::time) AT TIME ZONE v_tz;
            CONTINUE WHEN (SELECT created_at FROM patient.patients WHERE id = v_patient) > v_at;
            SELECT p.id, p.duration_min INTO s FROM clinic.services p WHERE p.id = v_services[1 + n % cardinality(v_services)];
            IF core.has_feature('appointments') THEN
                INSERT INTO sched.appointments (tenant_id, branch_id, patient_id, practitioner_id, service_id, starts_at, ends_at, busy, status, source, created_by, created_at)
                VALUES (p_tenant, v_main, v_patient, v_doctors[1 + n % cardinality(v_doctors)], s.id, v_at, v_at + make_interval(mins => s.duration_min), tstzrange(v_at, v_at + make_interval(mins => s.duration_min)),
                        CASE WHEN n % 11 = 0 THEN 'no_show' WHEN n % 13 = 0 THEN 'cancelled' ELSE 'completed' END, CASE WHEN n % 4 = 0 THEN 'portal' ELSE 'staff' END, p_owner, v_at - interval '6 days');
            END IF;
            CONTINUE WHEN n % 11 = 0 OR n % 13 = 0 OR v_template.id IS NULL;

            -- Seen by the doctor of the appointment.
            PERFORM set_config('app.user_id', v_users[1 + n % cardinality(v_users)]::text, true);
            v := app.encounter_start(jsonb_build_object('patientId', v_patient, 'branchId', v_main, 'day', to_char(v_now AT TIME ZONE v_tz - interval '1 hour', 'YYYY-MM-DD'), 'time', to_char(v_now AT TIME ZONE v_tz - interval '1 hour', 'HH24:MI')));
            SELECT coalesce(jsonb_object_agg(f ->> 'key', CASE f ->> 'type' WHEN 'choice' THEN f -> 'options' -> 0 WHEN 'number' THEN '1' WHEN 'yes_no' THEN 'false' WHEN 'date' THEN to_jsonb(d) ELSE to_jsonb(v_reasons[1 + n % 6]) END), '{}') INTO v_answers
              FROM jsonb_array_elements(v_template.definition -> 'sections') g, jsonb_array_elements(g -> 'fields') f WHERE (f ->> 'required')::boolean;
            v_version := app.encounter_save(v, 1, jsonb_build_object('templateId', v_template.id, 'answers', v_answers, 'diagnoses', jsonb_build_array(jsonb_build_object('name', v_findings[1 + n % 6], 'icd10', NULL)),
                                                                     'procedures', jsonb_build_array(jsonb_build_object('serviceId', s.id, 'quantity', 1, 'note', NULL))));
            PERFORM app.encounter_sign(v, v_version);
            UPDATE emr.encounters SET visit_at = v_at, signed_at = v_at + interval '20 minutes', created_at = v_at WHERE id = v;

            PERFORM set_config('app.user_id', p_owner::text, true);
            IF core.has_feature('billing') THEN
                v := app.invoice_draft_from_encounter(v);
                PERFORM app.invoice_issue(v, (SELECT version FROM bill.invoices WHERE id = v));
                SELECT total INTO v_total FROM bill.invoices WHERE id = v;
                v_paid := CASE WHEN n % 9 = 0 THEN 0 WHEN n % 7 = 0 THEN round(v_total / 2, 2) ELSE v_total END;
                IF v_paid > 0 THEN
                    PERFORM app.payment_record(gen_random_uuid(), jsonb_build_object('branchId', v_main, 'patientId', v_patient, 'amount', v_paid::text, 'methodId', v_methods[1 + n % cardinality(v_methods)], 'reference', NULL,
                                                                                     'allocations', jsonb_build_array(jsonb_build_object('invoiceId', v, 'amount', v_paid::text))));
                    UPDATE bill.payments p SET day = d, created_at = v_at + interval '30 minutes' FROM bill.payment_allocations a WHERE a.tenant_id = p_tenant AND a.invoice_id = v AND p.tenant_id = p_tenant AND p.id = a.payment_id;
                END IF;
                UPDATE bill.invoices SET day = d, issued_at = v_at + interval '25 minutes', created_at = v_at + interval '22 minutes' WHERE id = v;
            END IF;
        END LOOP;
    END LOOP;
    IF core.has_feature('expenses') THEN
        FOR i IN 0 .. 2 LOOP
            d := greatest((date_trunc('month', v_today::timestamp) - make_interval(months => i))::date, v_today - 80);
            FOR x IN SELECT * FROM (VALUES ('rent', 420, 'Main branch'), ('utilities', 60 + 7 * i, 'Electricity'), ('supplies', 45 + 12 * i, 'Gloves and paper')) y (category, amount, note) LOOP
                PERFORM app.expense_record(gen_random_uuid(), jsonb_build_object('branchId', v_main, 'day', d, 'category', x.category, 'amount', x.amount::text, 'methodId', v_methods[1], 'note', x.note));
            END LOOP;
        END LOOP;
    END IF;

    -- Shelves with something low and something about to expire.
    IF core.has_feature('inventory') THEN
        SELECT id INTO v_place FROM inv.stock_locations WHERE tenant_id = p_tenant AND branch_id = v_main ORDER BY id LIMIT 1;
        FOR x IN SELECT * FROM (VALUES ('medicine', 'Paracetamol', '500 mg', 'tablet', 'paracetamol-500-mg-tablet', 'tablets', 20, '0.10', '200', '120', '4.80', 430), ('medicine', 'Ibuprofen', '400 mg', 'tablet', 'ibuprofen-400-mg-tablet', 'tablets', 20, '0.20', '100', '300', '21', 25),
                                       ('consumable', 'Nitrile gloves', 'M', NULL, NULL, 'pairs', 50, NULL, '200', '400', '36', 900)) y (kind, name, strength, form, code, unit, pack, price, reorder, quantity, cost, days) LOOP
            r := app.item_save(NULL, NULL, jsonb_build_object('kind', x.kind, 'name', x.name, 'genericName', CASE WHEN x.kind = 'medicine' THEN x.name END, 'strength', x.strength, 'form', x.form, 'medicineCode', x.code, 'prescriptionOnly', false,
                                                              'unit', x.unit, 'packSize', x.pack, 'price', x.price, 'reorderLevel', x.reorder, 'barcode', NULL));
            v_lines := v_lines || jsonb_build_object('itemId', r ->> 'id', 'quantity', x.quantity, 'cost', x.cost, 'number', 'D' || jsonb_array_length(v_lines), 'expiresOn', v_today + x.days, 'price', NULL, 'orderItemId', NULL);
        END LOOP;
        v_supplier := app.supplier_save(NULL, NULL, '{"name":"Demo Medical Supply","contact":null,"phone":"+1 555 0300","email":null,"address":null}') ->> 'id';
        PERFORM app.goods_receipt_post(gen_random_uuid(), jsonb_build_object('locationId', v_place, 'supplierId', v_supplier, 'orderId', NULL, 'reference', 'DN-1001', 'note', NULL, 'lines', v_lines));
    END IF;

    -- What comes: the next working days.
    IF core.has_feature('appointments') THEN
        FOR d IN SELECT g::date FROM generate_series(v_today + 1, v_today + 9, interval '1 day') g WHERE extract(isodow FROM g) < 6 LOOP
            FOR i IN 1 .. 4 LOOP
                n := n + 1;
                PERFORM app.appointment_book(gen_random_uuid(), jsonb_build_object('branchId', v_main, 'patientId', v_people[1 + (n * 5) % cardinality(v_people)], 'practitionerId', v_doctors[1 + n % cardinality(v_doctors)],
                    'serviceId', v_services[1 + n % cardinality(v_services)], 'roomId', NULL, 'day', d, 'time', v_times[i], 'note', NULL, 'overbook', true));
            END LOOP;
        END LOOP;
        PERFORM app.recall_save(NULL, NULL, jsonb_build_object('branchId', v_main, 'patientId', v_people[4], 'practitionerId', NULL, 'reason', 'Six-month check', 'dueOn', v_today + 3));
    END IF;
    IF core.has_feature('portal') THEN
        r := app.settings_get();
        PERFORM app.settings_update((r ->> 'version')::int, 'portal', (r -> 'portal') || '{"open":true,"prices":true,"policy":"Please come ten minutes early."}');
    END IF;
    PERFORM app.settings_update((app.setup_get() ->> 'version')::int, 'setup', '{"done":true}');

    -- The log and the events are about filling, not about the clinic.
    DELETE FROM core.audit_log WHERE tenant_id = p_tenant;
    DELETE FROM core.access_log WHERE tenant_id = p_tenant;
    DELETE FROM core.outbox WHERE tenant_id = p_tenant;
    PERFORM set_config('app.moving_clinic', '', true);
    UPDATE core.users SET status = 'invited' WHERE id = p_owner;
    PERFORM set_config('app.tenant_id', '', true), set_config('app.user_id', '', true);
END $$;

COMMIT;
