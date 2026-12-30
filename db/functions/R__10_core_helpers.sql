-- =============================================================================
-- core helpers used by every app and portal function (docs 4.4).
-- SECURITY INVOKER: they run as the calling function's owner, so RLS still applies.
-- Repeatable. Run as rivecore_owner.
--
-- Errors: RC400 invalid · RC401 no session · RC403 not allowed · RC404 not found
--         RC409 conflict · RC422 business rule. HINT carries the machine code.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

CREATE OR REPLACE FUNCTION core.tenant_status() RETURNS text
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v text;
BEGIN
    IF core.current_tenant() IS NULL THEN
        RAISE EXCEPTION 'Please sign in' USING ERRCODE = 'RC401', HINT = 'session_ended';
    END IF;
    SELECT status INTO v FROM core.tenants WHERE id = core.current_tenant();
    IF v IS NULL THEN
        RAISE EXCEPTION 'Please sign in' USING ERRCODE = 'RC401', HINT = 'session_ended';
    END IF;
    RETURN v;
END $$;

-- Reading stops only when the clinic is suspended or closed (docs 10.3).
CREATE OR REPLACE FUNCTION core.assert_tenant_readable() RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF core.tenant_status() IN ('suspended', 'closed') THEN
        RAISE EXCEPTION 'This clinic''s account is suspended' USING ERRCODE = 'RC403', HINT = 'tenant_suspended';
    END IF;
END $$;

-- Somebody of the platform team who may look for a while (docs 6.6)?
CREATE OR REPLACE FUNCTION core.is_guest() RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT EXISTS (SELECT 1 FROM core.users WHERE id = core.current_user_id() AND tenant_id = core.current_tenant() AND support_until IS NOT NULL) $$;

-- A guest looks: no change, no file with the clinic's data.
CREATE OR REPLACE FUNCTION core.assert_not_guest() RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF core.is_guest() THEN
        RAISE EXCEPTION 'Support access can look but not change anything or save files' USING ERRCODE = 'RC403', HINT = 'support_read_only';
    END IF;
END $$;

CREATE OR REPLACE FUNCTION core.assert_tenant_writable() RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    IF core.tenant_status() = 'read_only' THEN
        RAISE EXCEPTION 'This clinic''s account is read-only until the subscription is renewed'
            USING ERRCODE = 'RC403', HINT = 'tenant_read_only';
    END IF;
    PERFORM core.assert_not_guest();
END $$;

-- What the calendar does next with a clinic's account, and when (docs 10.3). Nothing: NULL.
CREATE OR REPLACE FUNCTION core.next_step(p_tenant uuid, OUT status text, OUT at timestamptz)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE WHEN x.at IS NOT NULL THEN x.status END, x.at FROM (
        SELECT CASE t.status WHEN 'trial' THEN CASE WHEN t.paid_until >= (t.trial_ends_at AT TIME ZONE 'UTC')::date THEN 'active' ELSE 'read_only' END
                             WHEN 'active' THEN 'past_due' WHEN 'past_due' THEN 'read_only' WHEN 'read_only' THEN 'suspended' END AS status,
               CASE t.status WHEN 'trial' THEN t.trial_ends_at WHEN 'active' THEN (t.paid_until + 1)::timestamp AT TIME ZONE 'UTC'
                             WHEN 'past_due' THEN t.status_changed_at + interval '14 days'
                             WHEN 'read_only' THEN CASE WHEN NOT t.status_by_hand THEN t.status_changed_at + interval '30 days' END END AS at
          FROM core.tenants t WHERE t.id = p_tenant AND NOT t.is_demo) x
$$;

-- A clinic's own setting wins over its plan. A module also needs the module it builds on
-- (Pharmacy needs Inventory).
CREATE OR REPLACE FUNCTION core.tenant_has_feature(p_tenant uuid, p_code text) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce(bool_and(coalesce(
        (SELECT tf.enabled FROM core.tenant_features tf WHERE tf.tenant_id = p_tenant AND tf.feature_code = need.code),
        EXISTS (SELECT 1 FROM core.tenants t JOIN core.plan_features pf ON pf.plan_code = t.plan_code
                 WHERE t.id = p_tenant AND pf.feature_code = need.code))), false)
    FROM core.features f CROSS JOIN LATERAL unnest(array_remove(ARRAY[f.code, f.requires], NULL)) AS need (code)
    WHERE f.code = p_code
$$;

CREATE OR REPLACE FUNCTION core.has_feature(p_code text) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT core.tenant_has_feature(core.current_tenant(), p_code) $$;

-- The clinic's own limits, or those of its plan.
CREATE OR REPLACE FUNCTION core.tenant_limits(p_tenant uuid, OUT max_branches int, OUT max_staff int, OUT max_storage_mb int)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce(t.max_branches, p.max_branches), coalesce(t.max_staff, p.max_staff), coalesce(t.max_storage_mb, p.max_storage_mb)
    FROM core.tenants t JOIN core.subscription_plans p ON p.code = t.plan_code WHERE t.id = p_tenant
$$;

CREATE OR REPLACE FUNCTION core.assert_feature(p_code text) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NOT core.has_feature(p_code) THEN
        RAISE EXCEPTION 'This module is not part of the clinic''s plan' USING ERRCODE = 'RC403', HINT = 'feature_disabled';
    END IF;
END $$;

-- What the roles of a person bring, less the modules taken away, plus the modules added. A permission of two
-- modules (prescriptions: visits and pharmacy) stays while one of them is open.
CREATE OR REPLACE FUNCTION core.user_permissions(p_user uuid) RETURNS SETOF text
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    WITH mine AS (SELECT DISTINCT rp.permission_code AS code FROM core.user_roles ur JOIN core.role_permissions rp ON rp.role_code = ur.role_code
                   WHERE ur.tenant_id = core.current_tenant() AND ur.user_id = p_user),
         modules AS (SELECT m.code, coalesce(um.allowed, false) AS added,
                            coalesce(um.allowed, EXISTS (SELECT 1 FROM core.module_permissions x JOIN mine ON mine.code = x.permission_code WHERE x.module_code = m.code AND x.opens)) AS open
                       FROM core.modules m LEFT JOIN core.user_modules um ON um.tenant_id = core.current_tenant() AND um.user_id = p_user AND um.module_code = m.code)
    SELECT mine.code FROM mine
     WHERE NOT EXISTS (SELECT 1 FROM core.module_permissions x WHERE x.permission_code = mine.code)
        OR EXISTS (SELECT 1 FROM core.module_permissions x JOIN modules m ON m.code = x.module_code WHERE x.permission_code = mine.code AND m.open)
    UNION
    SELECT x.permission_code FROM modules m JOIN core.module_permissions x ON x.module_code = m.code WHERE m.added AND x.given
$$;

-- Live data, not the token: a disabled user, a removed role or a module taken away stops at once.
CREATE OR REPLACE FUNCTION core.has_permission(p_code text) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM core.users u
        WHERE u.id = core.current_user_id() AND u.tenant_id = core.current_tenant()
          AND u.status = 'active' AND u.archived_at IS NULL AND (u.support_until IS NULL OR u.support_until > now())
          -- Most people have just what their roles bring: the short way.
          AND CASE WHEN EXISTS (SELECT 1 FROM core.user_modules um WHERE um.tenant_id = u.tenant_id AND um.user_id = u.id)
                   THEN p_code IN (SELECT core.user_permissions(u.id))
                   ELSE EXISTS (SELECT 1 FROM core.user_roles ur JOIN core.role_permissions rp ON rp.role_code = ur.role_code
                                 WHERE ur.tenant_id = u.tenant_id AND ur.user_id = u.id AND rp.permission_code = p_code) END)
$$;

CREATE OR REPLACE FUNCTION core.assert_permission(p_code text) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF core.current_tenant() IS NULL OR core.current_user_id() IS NULL THEN
        RAISE EXCEPTION 'Please sign in' USING ERRCODE = 'RC401', HINT = 'session_ended';
    END IF;
    IF NOT core.has_permission(p_code) THEN
        RAISE EXCEPTION 'You do not have permission to do this' USING ERRCODE = 'RC403', HINT = 'permission_denied';
    END IF;
END $$;

-- Any active member of the clinic, whatever the role.
CREATE OR REPLACE FUNCTION core.assert_staff() RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM core.users u
                    WHERE u.id = core.current_user_id() AND u.tenant_id = core.current_tenant()
                      AND u.status = 'active' AND u.archived_at IS NULL AND (u.support_until IS NULL OR u.support_until > now())) THEN
        RAISE EXCEPTION 'Please sign in' USING ERRCODE = 'RC401', HINT = 'session_ended';
    END IF;
END $$;

-- Branches the current user may work in. Use as a set, never once per row.
CREATE OR REPLACE FUNCTION core.my_branch_ids() RETURNS uuid[]
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_all boolean := core.has_permission('branch.all');
BEGIN
    RETURN ARRAY(
        SELECT b.id FROM core.branches b
        WHERE b.tenant_id = core.current_tenant()
          AND (v_all OR EXISTS (SELECT 1 FROM core.user_branches ub
                                 WHERE ub.tenant_id = b.tenant_id AND ub.branch_id = b.id
                                   AND ub.user_id = core.current_user_id())));
END $$;

-- "Not found", never "forbidden": do not reveal that the branch exists (T-8).
CREATE OR REPLACE FUNCTION core.assert_branch(p_branch_id uuid) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_branch_id IS NULL OR NOT p_branch_id = ANY (core.my_branch_ids()) THEN
        RAISE EXCEPTION 'Branch not found' USING ERRCODE = 'RC404', HINT = 'not_found';
    END IF;
END $$;

-- Has the clinic written down any money yet?
CREATE OR REPLACE FUNCTION core.currency_in_use() RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (SELECT 1 FROM bill.invoices WHERE tenant_id = core.current_tenant()) OR EXISTS (SELECT 1 FROM bill.payments WHERE tenant_id = core.current_tenant())
        OR EXISTS (SELECT 1 FROM bill.expenses WHERE tenant_id = core.current_tenant()) OR EXISTS (SELECT 1 FROM inv.purchase_orders WHERE tenant_id = core.current_tenant())
        OR EXISTS (SELECT 1 FROM hr.pay_runs WHERE tenant_id = core.current_tenant())
$$;

-- People who take a place of the plan: also who is invited; not who is disabled, and not a guest of the platform team.
CREATE OR REPLACE FUNCTION core.staff_count() RETURNS int
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT count(*)::int FROM core.users WHERE tenant_id = core.current_tenant() AND archived_at IS NULL AND status <> 'disabled' AND support_until IS NULL $$;

-- Locks the clinic's row, so two requests cannot both take the last free place.
CREATE OR REPLACE FUNCTION core.assert_limit(p_kind text) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_max int; v_used int;
BEGIN
    PERFORM 1 FROM core.tenants WHERE id = core.current_tenant() FOR UPDATE;
    IF p_kind = 'branches' THEN
        SELECT l.max_branches INTO v_max FROM core.tenant_limits(core.current_tenant()) l;
        SELECT count(*) INTO v_used FROM core.branches WHERE tenant_id = core.current_tenant() AND archived_at IS NULL;
    ELSIF p_kind = 'staff' THEN
        SELECT l.max_staff INTO v_max FROM core.tenant_limits(core.current_tenant()) l;
        v_used := core.staff_count();
    ELSE
        RAISE EXCEPTION 'Unknown limit %', p_kind;
    END IF;
    IF v_used >= v_max THEN
        RAISE EXCEPTION 'Your plan includes % %. Upgrade the plan to add more.', v_max, p_kind
            USING ERRCODE = 'RC403', HINT = 'plan_limit';
    END IF;
END $$;

-- Settings that belong to the clinic as a whole: a branch manager may see but not change them.
CREATE OR REPLACE FUNCTION core.assert_clinic_settings() RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_writable();
    PERFORM core.assert_permission('settings.manage');
    PERFORM core.assert_permission('branch.all');
END $$;

-- What the clinic chose, over the defaults. Sections: see settingsSchema in the contracts.
CREATE OR REPLACE FUNCTION core.tenant_settings(p_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_object_agg(d.key, d.value || coalesce(t.settings -> d.key, '{}'))
    FROM core.tenants t CROSS JOIN jsonb_each('{
        "profile":  {"legalName": null, "taxNumber": null, "phone": null, "email": null, "website": null},
        "questions": {"steps": [], "practitioner": true, "note": true, "sex": true, "service": null, "words": {}},
        "security": {"idleMinutes": 30, "twoStepRoles": [], "supportBy": "owner", "oneDevice": true},
        "booking":  {"slotMinutes": 15, "reminderHours": [24], "emails": true, "whatsapp": true, "recallEmails": false, "daySheet": false, "noShow": false},
        "portal":   {"open": false, "approval": false, "prices": false, "noticeHours": 2, "daysAhead": 60, "cancelHours": 24, "dailyLimit": 2, "guardianAge": 18, "policy": null},
        "site":     {"template": null, "look": null, "team": true, "texts": {}, "sections": [], "blocks": [], "pictures": {}, "work": []},
        "paper":    {"design": "classic", "color": "teal", "teeth": true, "plan": true, "prices": true},
        "clinical": {"backdateHours": 48, "rxValidDays": 30, "prescriptionNote": null},
        "billing":  {"discountLimit": 10, "taxesIncluded": false, "invoiceNote": null},
        "inventory": {"expiryDays": 90, "digest": false},
        "dental":   {"numbering": "fdi"},
        "attendance": {"selfie": true, "location": true, "ask": true, "keepDays": 90, "weeklyOff": [7], "from": "09:00", "to": "18:00", "lateMinutes": 10, "halfBelow": 4, "overtimeAfter": 9, "dayRate": "working"},
        "setup":    {"done": false}}') d
    WHERE t.id = p_tenant
$$;

-- Has the Super Admin set up WhatsApp for this clinic?
CREATE OR REPLACE FUNCTION core.has_whatsapp(p_tenant uuid) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT EXISTS (SELECT 1 FROM core.message_channels c WHERE c.tenant_id = p_tenant AND c.channel = 'whatsapp' AND c.enabled) $$;

-- How a patient hears about this: 'email', 'whatsapp', both or neither. The Super Admin sets the channels up, the clinic
-- chooses what it sends, the patient agrees to WhatsApp.
CREATE OR REPLACE FUNCTION core.reach(p_tenant uuid, p_kind text, p_email text, p_whatsapp boolean) RETURNS SETOF text
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT x.channel
      FROM (SELECT core.tenant_settings(p_tenant) -> 'booking' AS b) s
     CROSS JOIN (VALUES ('email', 'emails'), ('whatsapp', 'whatsapp')) AS x (channel, setting)
      LEFT JOIN core.message_channels c ON c.tenant_id = p_tenant AND c.channel = x.channel
     WHERE CASE x.channel WHEN 'email' THEN p_email IS NOT NULL AND coalesce(c.enabled, true) ELSE p_whatsapp AND c.enabled AND p_kind = ANY (c.kinds) END
       AND CASE WHEN p_kind = 'recall' THEN (s.b ->> 'recallEmails')::boolean AND (x.channel = 'email' OR (s.b ->> 'whatsapp')::boolean) ELSE (s.b ->> x.setting)::boolean END
$$;

-- Teeth are stored in FDI numbers. "Universal" is 1 to 32 and A to T.
CREATE OR REPLACE FUNCTION core.tooth_label(p_tooth int) RETURNS text
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE WHEN core.tenant_settings(core.current_tenant()) #>> '{dental,numbering}' IS DISTINCT FROM 'universal' THEN p_tooth::text
        ELSE (SELECT CASE p_tooth / 10 WHEN 1 THEN (9 - n)::text WHEN 2 THEN (8 + n)::text WHEN 3 THEN (25 - n)::text WHEN 4 THEN (24 + n)::text
                          WHEN 5 THEN chr(70 - n) WHEN 6 THEN chr(69 + n) WHEN 7 THEN chr(80 - n) ELSE chr(79 + n) END FROM (SELECT p_tooth % 10 AS n) x) END
$$;
-- "16 MOD". The biting surface of a front tooth is its edge (incisal).
CREATE OR REPLACE FUNCTION core.tooth_text(p_tooth int, p_surfaces text[]) RETURNS text
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT core.tooth_label(p_tooth) || coalesce(' ' || (SELECT string_agg(CASE WHEN s = 'O' AND p_tooth % 10 <= 3 THEN 'I' ELSE s END, '' ORDER BY strpos('MODBL', s)) FROM unnest(p_surfaces) s), '')
$$;

-- After an UPDATE that matched nothing: the row is not there, or someone else changed it.
CREATE OR REPLACE FUNCTION core.raise_stale(p_exists boolean, p_what text) RETURNS void
LANGUAGE plpgsql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_exists THEN
        RAISE EXCEPTION 'Someone else changed this %. Reload to see the latest version.', p_what USING ERRCODE = 'RC409', HINT = 'version_conflict';
    END IF;
    RAISE EXCEPTION '% not found', upper(left(p_what, 1)) || substr(p_what, 2) USING ERRCODE = 'RC404', HINT = 'not_found';
END $$;

-- The next patient, invoice, receipt or order number. Holds the row until the transaction
-- ends, so a rolled-back document leaves no gap (F-5).
CREATE OR REPLACE FUNCTION core.next_number(p_kind text) RETURNS text
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE s core.number_sequences%ROWTYPE; v_used text;
BEGIN
    UPDATE core.number_sequences SET next_value = next_value + 1 WHERE tenant_id = core.current_tenant() AND kind = p_kind RETURNING * INTO STRICT s;
    v_used := (s.next_value - 1)::text;
    RETURN s.prefix || lpad(v_used, greatest(s.digits, length(v_used)), '0');
END $$;

-- The signed-in patient account (docs 5.5). Never set together with a user.
CREATE OR REPLACE FUNCTION core.current_account() RETURNS uuid
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT nullif(current_setting('app.patient_account_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION core.audit(p_action text, p_entity_type text, p_entity_id uuid,
                                      p_changes jsonb DEFAULT '{}', p_branch_id uuid DEFAULT NULL) RETURNS void
LANGUAGE sql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
    INSERT INTO core.audit_log (tenant_id, branch_id, actor_type, actor_id, action, entity_type, entity_id, changes, ip, request_id)
    VALUES (core.current_tenant(), p_branch_id, CASE WHEN core.current_account() IS NULL THEN 'user' ELSE 'patient' END, coalesce(core.current_account(), core.current_user_id()), p_action, p_entity_type, p_entity_id,
            coalesce(p_changes, '{}'), core.current_ip(), core.current_request_id())
$$;

CREATE OR REPLACE FUNCTION core.emit(p_event text, p_payload jsonb DEFAULT '{}', p_branch_id uuid DEFAULT NULL) RETURNS void
LANGUAGE sql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
    INSERT INTO core.outbox (tenant_id, branch_id, event, payload)
    VALUES (core.current_tenant(), p_branch_id, p_event, coalesce(p_payload, '{}'))
$$;

-- A moment as a day and a time on the branch's clock.
CREATE OR REPLACE FUNCTION core.local_time(p_at timestamptz, p_timezone text) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT jsonb_build_object('day', (p_at AT TIME ZONE p_timezone)::date, 'time', to_char(p_at AT TIME ZONE p_timezone, 'HH24:MI')) $$;

COMMIT;
