-- =============================================================================
-- Requests of the clinics, seen by our team (docs 6.7), and the emails that tell the team. Everybody on the team
-- answers; notes stay among us. Owned by rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

CREATE OR REPLACE FUNCTION auth.ticket_changed(p_tenant uuid) RETURNS void
LANGUAGE sql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$ INSERT INTO core.outbox (tenant_id, event, payload) VALUES (p_tenant, 'ticket.changed', '{}') $$;

-- p_filter: {"status": open|working|waiting|solved|unsolved, "mine": bool, "clinic": uuid, "q": text}, each may be missing.
CREATE OR REPLACE FUNCTION plat.ticket_list(p_filter jsonb, p_offset int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_me uuid := auth.require_admin(); v_q text := lower(nullif(btrim(p_filter ->> 'q'), '')); v_status text := p_filter ->> 'status';
BEGIN
    RETURN (WITH found AS (
                SELECT k.*, t.name AS clinic FROM core.tickets k JOIN core.tenants t ON t.id = k.tenant_id
                 WHERE (v_status IS NULL OR k.status = v_status OR (v_status = 'unsolved' AND k.status <> 'solved'))
                   AND (NOT coalesce((p_filter ->> 'mine')::boolean, false) OR k.assigned_to = v_me) AND (p_filter ->> 'clinic' IS NULL OR k.tenant_id = (p_filter ->> 'clinic')::uuid)
                   AND (v_q IS NULL OR strpos(lower(k.subject), v_q) > 0 OR strpos(lower(t.name), v_q) > 0 OR 't-' || k.number = v_q OR k.number::text = v_q))
            SELECT jsonb_build_object('total', (SELECT count(*) FROM found),
                       'counts', (SELECT jsonb_object_agg(s, (SELECT count(*) FROM core.tickets k WHERE k.status = s)) FROM unnest(ARRAY['open', 'working', 'waiting']) s),
                       'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'number', x.number, 'clinicId', x.tenant_id, 'clinic', x.clinic, 'subject', x.subject, 'category', x.category, 'urgent', x.urgent, 'status', x.status,
                                   'assignee', (SELECT a.full_name FROM core.platform_admins a WHERE a.id = x.assigned_to), 'lastAt', x.last_at) ORDER BY x.status = 'solved', x.status = 'waiting', x.urgent DESC, x.last_at DESC), '[]')
                                  FROM (SELECT * FROM found ORDER BY status = 'solved', status = 'waiting', urgent DESC, last_at DESC LIMIT 25 OFFSET greatest(p_offset, 0)) x)));
END $$;

CREATE OR REPLACE FUNCTION plat.ticket_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE k core.tickets%ROWTYPE;
BEGIN
    PERFORM auth.require_admin();
    SELECT * INTO k FROM core.tickets WHERE id = p_id;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'request'); END IF;
    RETURN (SELECT jsonb_build_object('id', k.id, 'number', k.number, 'version', k.version, 'clinicId', k.tenant_id, 'clinic', t.name, 'subject', k.subject, 'category', k.category, 'urgent', k.urgent, 'status', k.status,
                       'by', u.full_name, 'email', u.email, 'createdAt', k.created_at, 'lastAt', k.last_at, 'assignedTo', k.assigned_to,
                       'team', (SELECT jsonb_agg(jsonb_build_object('id', a.id, 'name', a.full_name) ORDER BY lower(a.full_name)) FROM core.platform_admins a WHERE a.status = 'active' OR a.id = k.assigned_to),
                       'messages', (SELECT jsonb_agg(jsonb_build_object('id', m.id, 'by', m.by, 'ours', m.ours, 'note', m.note, 'body', m.body, 'at', m.created_at) ORDER BY m.id)
                                      FROM (SELECT x.id, coalesce(x.admin_name, y.full_name) AS by, x.admin_name IS NOT NULL AS ours, false AS note, x.body, x.created_at FROM core.ticket_messages x LEFT JOIN core.users y ON y.id = x.user_id WHERE x.ticket_id = k.id
                                            UNION ALL SELECT id, admin_name, true, true, body, created_at FROM core.ticket_notes WHERE ticket_id = k.id) m))
              FROM core.tenants t, core.users u WHERE t.id = k.tenant_id AND u.id = k.created_by);
END $$;

-- An answer to the clinic, or with p_note a note among us. Whoever answers first takes the request.
CREATE OR REPLACE FUNCTION plat.ticket_reply(p_id uuid, p_body text, p_note boolean, p_status text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_me uuid := auth.require_admin(); v_name text; k core.tickets%ROWTYPE; v uuid;
BEGIN
    SELECT * INTO k FROM core.tickets WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'request'); END IF;
    SELECT full_name INTO v_name FROM core.platform_admins WHERE id = v_me;
    IF p_note THEN
        INSERT INTO core.ticket_notes (tenant_id, ticket_id, admin_name, body) VALUES (k.tenant_id, k.id, v_name, btrim(p_body));
        PERFORM auth.platform_note('ticket.noted', k.tenant_id, jsonb_build_object('number', k.number));
        RETURN;
    END IF;
    INSERT INTO core.ticket_messages (tenant_id, ticket_id, admin_name, body) VALUES (k.tenant_id, k.id, v_name, btrim(p_body)) RETURNING id INTO v;
    UPDATE core.tickets SET status = p_status, solved_at = CASE WHEN p_status = 'solved' THEN now() END, assigned_to = coalesce(assigned_to, v_me), last_at = now(), tell_at = NULL WHERE id = k.id;
    INSERT INTO core.owner_mails (tenant_id, user_id, kind, about, data)
    SELECT k.tenant_id, u.id, 'ticket_reply', v::text, jsonb_build_object('ticket', k.id, 'number', k.number) FROM core.users u WHERE u.id = k.created_by AND u.status = 'active' ON CONFLICT DO NOTHING;
    PERFORM auth.platform_log('ticket.answered', 'ticket', k.id, jsonb_build_object('number', k.number, 'status', p_status), k.tenant_id);
    PERFORM auth.ticket_changed(k.tenant_id);
END $$;

-- Who does it, how far it is, how urgent. A colleague who gets it is told by email.
CREATE OR REPLACE FUNCTION plat.ticket_update(p_id uuid, p_version int, p_data jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_me uuid := auth.require_admin(); k core.tickets%ROWTYPE; v_to uuid := (p_data ->> 'assignedTo')::uuid;
BEGIN
    SELECT * INTO k FROM core.tickets WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'request'); END IF;
    IF k.version <> p_version THEN PERFORM auth.conflict('request'); END IF;
    IF v_to IS NOT NULL AND v_to IS DISTINCT FROM k.assigned_to AND NOT EXISTS (SELECT 1 FROM core.platform_admins WHERE id = v_to AND status = 'active') THEN PERFORM core.raise_stale(false, 'person'); END IF;
    UPDATE core.tickets SET assigned_to = v_to, urgent = (p_data ->> 'urgent')::boolean, status = p_data ->> 'status', solved_at = CASE WHEN p_data ->> 'status' = 'solved' THEN coalesce(solved_at, now()) END,
           tell_at = CASE WHEN v_to IS NOT NULL AND v_to IS DISTINCT FROM k.assigned_to AND v_to <> v_me THEN now() WHEN v_to = v_me THEN NULL ELSE tell_at END WHERE id = k.id;
    PERFORM auth.platform_log('ticket.changed', 'ticket', k.id, jsonb_build_object('number', k.number, 'status', p_data ->> 'status', 'assigned', v_to IS NOT NULL), k.tenant_id);
    PERFORM auth.ticket_changed(k.tenant_id);
END $$;

-- The next request our team should hear about: whoever has it, otherwise everybody who does support. Comes back after five minutes if nobody reports that it was sent.
CREATE OR REPLACE FUNCTION sys.ticket_mail_claim() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE k core.tickets%ROWTYPE;
BEGIN
    SELECT * INTO k FROM core.tickets WHERE tell_at <= now() ORDER BY tell_at LIMIT 1 FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN RETURN NULL; END IF;
    -- Not for days: after a day the console is where it is seen.
    UPDATE core.tickets SET tell_at = CASE WHEN last_at > now() - interval '1 day' THEN now() + interval '5 minutes' END WHERE id = k.id;
    RETURN (SELECT jsonb_build_object('id', k.id, 'number', k.number, 'clinic', t.name, 'urgent', k.urgent, 'to', (
                       SELECT coalesce(jsonb_agg(a.email), '[]') FROM core.platform_admins a WHERE a.status = 'active' AND CASE WHEN EXISTS (SELECT 1 FROM core.platform_admins x WHERE x.id = k.assigned_to AND x.status = 'active') THEN a.id = k.assigned_to ELSE a.role IN ('super_admin', 'support') END))
              FROM core.tenants t WHERE t.id = k.tenant_id);
END $$;
CREATE OR REPLACE FUNCTION sys.ticket_mail_done(p_id uuid) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$ UPDATE core.tickets SET tell_at = NULL WHERE id = p_id AND tell_at > now() $$;

COMMIT;
