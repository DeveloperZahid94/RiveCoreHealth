-- =============================================================================
-- Structural rules, checked against the catalogue so that no future table or
-- function can forget them: T-2, T-3, T-4, D-4, D-6. Changes nothing.
-- =============================================================================
BEGIN;
DO $$
DECLARE
    v text; v_safe text[]; v_more text[];
    table_schemas text[] := ARRAY['auth','core','clinic','patient','sched','emr','inv','bill','hr'];
    api_schemas   text[] := ARRAY['app','portal','plat','sys'];
BEGIN
    -- T-2: every table with tenant_id (and tenants itself) has enabled + forced RLS and both policies.
    SELECT string_agg(c.oid::regclass::text, ', ') INTO v
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r','p') AND n.nspname = ANY (table_schemas)
      AND (c.oid = 'core.tenants'::regclass OR EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped))
      AND NOT (c.relrowsecurity AND c.relforcerowsecurity
               AND (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname IN ('tenant_isolation','owner_access')) = 2
               AND (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid AND p.polpermissive) = 2); -- a restrictive one only narrows
    IF v IS NOT NULL THEN RAISE EXCEPTION 'FAIL T-2: tables without tenant isolation: %', v; END IF;

    -- T-2: tenant_id is NOT NULL and leads an index; tables with an id have UNIQUE (tenant_id, id).
    SELECT string_agg(c.oid::regclass::text, ', ') INTO v
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute t ON t.attrelid = c.oid AND t.attname = 'tenant_id' AND NOT t.attisdropped
    LEFT JOIN pg_attribute i ON i.attrelid = c.oid AND i.attname = 'id' AND NOT i.attisdropped
    WHERE c.relkind IN ('r','p') AND n.nspname = ANY (table_schemas)
      AND (NOT t.attnotnull
           OR NOT EXISTS (SELECT 1 FROM pg_index x WHERE x.indrelid = c.oid AND x.indkey[0] = t.attnum AND x.indpred IS NULL)
           OR (i.attnum IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM pg_index x WHERE x.indrelid = c.oid AND x.indisunique AND x.indpred IS NULL
                   AND x.indkey::text = t.attnum || ' ' || i.attnum)));
    IF v IS NOT NULL THEN RAISE EXCEPTION 'FAIL T-2: tenant_id nullable, not indexed, or no UNIQUE (tenant_id, id): %', v; END IF;

    -- T-3: a foreign key from one tenant table to another includes tenant_id.
    SELECT string_agg(k.conname, ', ') INTO v
    FROM pg_constraint k
    JOIN pg_attribute a ON a.attrelid = k.conrelid  AND a.attname = 'tenant_id' AND NOT a.attisdropped
    JOIN pg_attribute b ON b.attrelid = k.confrelid AND b.attname = 'tenant_id' AND NOT b.attisdropped
    WHERE k.contype = 'f' AND NOT a.attnum = ANY (k.conkey);
    IF v IS NOT NULL THEN RAISE EXCEPTION 'FAIL T-3: foreign keys that ignore the tenant: %', v; END IF;

    -- T-4: the API role has no right on any table, sequence or non-API schema.
    SELECT string_agg(c.oid::regclass::text, ', ') INTO v
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r','p','v','m') AND n.nspname = ANY (table_schemas || api_schemas || ARRAY['meta','public'])
      AND (has_table_privilege('rivecore_app', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
           OR has_any_column_privilege('rivecore_app', c.oid, 'SELECT,INSERT,UPDATE,REFERENCES'));
    IF v IS NOT NULL THEN RAISE EXCEPTION 'FAIL T-4: the API role can reach tables: %', v; END IF;

    SELECT string_agg(n.nspname, ', ') INTO v FROM pg_namespace n
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      AND (has_schema_privilege('rivecore_app', n.oid, 'CREATE')
           OR (has_schema_privilege('rivecore_app', n.oid, 'USAGE') AND NOT n.nspname = ANY (api_schemas)));
    IF v IS NOT NULL THEN RAISE EXCEPTION 'FAIL T-4: the API role can use or create in schemas: %', v; END IF;

    SELECT string_agg(p.oid::regprocedure::text, ', ') INTO v
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = ANY (table_schemas || 'meta'::text) AND has_function_privilege('rivecore_app', p.oid, 'EXECUTE');
    IF v IS NOT NULL THEN RAISE EXCEPTION 'FAIL T-4: the API role can execute internal functions: %', v; END IF;

    -- Credentials are out of reach of every clinic and portal function.
    IF has_schema_privilege('rivecore_exec', 'auth', 'USAGE') THEN RAISE EXCEPTION 'FAIL T-4: rivecore_exec can use the auth schema'; END IF;
    -- A clinic function cannot change the clinic's plan, status or limits.
    SELECT string_agg(a.attname, ', ') INTO v FROM pg_attribute a
    WHERE a.attrelid = 'core.tenants'::regclass AND a.attnum > 0 AND NOT a.attisdropped
      AND a.attname NOT IN ('name', 'locale', 'theme', 'settings', 'logo_file_id', 'currency') AND has_column_privilege('rivecore_exec', a.attrelid, a.attnum, 'UPDATE');
    IF v IS NOT NULL THEN RAISE EXCEPTION 'FAIL T-10: clinic functions can change tenants.%', v; END IF;

    SELECT string_agg(rolname, ', ') INTO v FROM pg_roles
    WHERE rolname IN ('rivecore_owner','rivecore_exec','rivecore_app') AND (rolsuper OR rolbypassrls OR rolcreaterole);
    IF v IS NOT NULL THEN RAISE EXCEPTION 'FAIL T-4: over-powerful roles: %', v; END IF;
    IF pg_has_role('rivecore_app', 'rivecore_exec', 'MEMBER') OR pg_has_role('rivecore_app', 'rivecore_owner', 'MEMBER')
       OR pg_has_role('rivecore_exec', 'rivecore_owner', 'MEMBER') THEN
        RAISE EXCEPTION 'FAIL T-4: a runtime role is a member of a stronger role';
    END IF;

    -- D-4: API functions are SECURITY DEFINER with the right owner.
    SELECT string_agg(p.oid::regprocedure::text, ', ') INTO v
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = ANY (api_schemas)
      AND NOT (p.prosecdef AND p.proowner::regrole::text =
               CASE WHEN n.nspname IN ('app','portal') THEN 'rivecore_exec' ELSE 'rivecore_owner' END);
    IF v IS NOT NULL THEN RAISE EXCEPTION 'FAIL D-4: wrong owner or not SECURITY DEFINER: %', v; END IF;

    -- D-3: every function of ours pins its search_path.
    SELECT string_agg(p.oid::regprocedure::text, ', ') INTO v
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = ANY (table_schemas || api_schemas)
      AND NOT coalesce(p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp'], false);
    IF v IS NOT NULL THEN RAISE EXCEPTION 'FAIL D-3: search_path not pinned: %', v; END IF;

    -- D-6: the application deletes nothing except links and lists that are replaced as a whole.
    SELECT string_agg(c.oid::regclass::text, ', ') INTO v
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r','p') AND n.nspname = ANY (table_schemas)
      AND c.oid NOT IN ('core.user_roles'::regclass, 'core.user_branches'::regclass, 'core.user_modules'::regclass, 'hr.rejected_days'::regclass, 'core.branch_hours'::regclass, 'core.branch_holidays'::regclass,
                        'clinic.practitioner_specialties'::regclass, 'clinic.practitioner_services'::regclass, 'clinic.schedules'::regclass,
                        'patient.identifiers'::regclass, 'patient.contacts'::regclass, 'patient.restricted_to'::regclass,
                        'emr.diagnoses'::regclass, 'emr.encounter_procedures'::regclass, 'emr.prescription_items'::regclass, 'emr.treatment_plan_items'::regclass, 'bill.invoice_items'::regclass, 'hr.places'::regclass, 'hr.leave_allowances'::regclass, 'inv.purchase_order_items'::regclass, 'core.import_rows'::regclass, 'core.site_pictures'::regclass)
      -- Undoing an import: only rows that an import brought.
      AND NOT EXISTS (SELECT 1 FROM pg_policy y WHERE y.polrelid = c.oid AND y.polname = 'imported_only' AND NOT y.polpermissive AND y.polcmd = 'd' AND NOT has_table_privilege('rivecore_exec', c.oid, 'TRUNCATE'))
      AND has_table_privilege('rivecore_exec', c.oid, 'DELETE,TRUNCATE');
    IF v IS NOT NULL THEN RAISE EXCEPTION 'FAIL D-6: functions could delete from: %', v; END IF;

    -- A clinic can be deleted and restored as a whole: its foreign keys can wait until the end.
    SELECT string_agg(k.conrelid::regclass || '.' || k.conname, ', ') INTO v FROM pg_constraint k
     WHERE k.contype = 'f' AND NOT k.condeferrable
       AND (k.conrelid = 'core.tenants'::regclass OR EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = k.conrelid AND a.attname = 'tenant_id' AND NOT a.attisdropped));
    IF v IS NOT NULL THEN RAISE EXCEPTION 'FAIL D-6: foreign keys that would stop the deletion of a clinic (call core.isolate_table last): %', v; END IF;

    SELECT string_agg(tg.tgrelid::regclass || '.' || tg.tgname, ', ') INTO v FROM pg_trigger tg
     WHERE NOT tg.tgisinternal AND tg.tgqual IS NULL AND (tg.tgtype & 8) > 0 AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = tg.tgrelid AND a.attname = 'tenant_id' AND NOT a.attisdropped);
    IF v IS NOT NULL THEN RAISE EXCEPTION 'FAIL D-6: triggers that would stop the deletion of a clinic (WHEN (NOT core.moving_clinic())): %', v; END IF;

    -- T-13: a function that writes checks that the clinic may write, itself or in a helper. That also keeps support guests from changing anything.
    v_safe := '{core.assert_tenant_writable}';
    LOOP
        SELECT array_agg(n.nspname || '.' || p.proname) INTO v_more FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = ANY (table_schemas || 'app'::text) AND NOT n.nspname || '.' || p.proname = ANY (v_safe) AND EXISTS (SELECT 1 FROM unnest(v_safe) s WHERE strpos(p.prosrc, s || '(') > 0);
        EXIT WHEN v_more IS NULL;
        v_safe := v_safe || v_more;
    END LOOP;
    SELECT string_agg(p.proname, ', ' ORDER BY p.proname) INTO v FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'app' AND p.provolatile = 'v' AND NOT 'app.' || p.proname = ANY (v_safe)
       -- Reading that leaves a trace in the access log or the audit log:
       AND p.proname <> ALL ('{preparation_get,patient_timeline_get,document_list,patient_visits_get,encounter_get,patient_get,document_open,dental_chart_get,treatment_plan_get,prescription_get,dispense_get,report_export,log_export}'::text[])
       -- The owner's own decisions, also while the clinic is limited; a guest is never the owner:
       AND p.proname <> ALL ('{support_answer,export_request,export_open}'::text[])
       -- Asking our support for help is possible while the account is read-only; these refuse a guest themselves:
       AND p.proname <> ALL ('{ticket_create,ticket_reply}'::text[]);
    IF v IS NOT NULL THEN RAISE EXCEPTION 'FAIL T-13: functions that write without core.assert_tenant_writable(): %', v; END IF;

    RAISE NOTICE 'ALL CHECKS PASSED';
END $$;
ROLLBACK;
