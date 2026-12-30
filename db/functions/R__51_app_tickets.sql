-- =============================================================================
-- Requests of a clinic to our support team (docs 6.7). Everybody sees their own, who manages the clinic sees all.
-- Also in a clinic whose account is read-only: that is when people need to ask. Owned by rivecore_exec.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DROP FUNCTION IF EXISTS core.ticket_open(uuid, boolean);
CREATE OR REPLACE FUNCTION core.ticket_open(p_id uuid) RETURNS core.tickets
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE k core.tickets%ROWTYPE;
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_staff();
    SELECT * INTO k FROM core.tickets WHERE tenant_id = core.current_tenant() AND id = p_id AND (created_by = core.current_user_id() OR core.has_permission('settings.manage'));
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'request'); END IF;
    RETURN k;
END $$;

SET LOCAL ROLE rivecore_exec;

CREATE OR REPLACE FUNCTION app.ticket_list(p_open boolean, p_offset int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_all boolean;
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_staff();
    v_all := core.has_permission('settings.manage');
    RETURN (WITH mine AS (SELECT k.* FROM core.tickets k WHERE k.tenant_id = core.current_tenant() AND (v_all OR k.created_by = core.current_user_id()) AND (NOT p_open OR k.status <> 'solved'))
            SELECT jsonb_build_object('total', (SELECT count(*) FROM mine), 'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                       'id', x.id, 'number', x.number, 'subject', x.subject, 'category', x.category, 'urgent', x.urgent, 'status', x.status, 'by', core.actor_name('user', x.created_by), 'lastAt', x.last_at) ORDER BY x.status = 'solved', x.last_at DESC), '[]')
                      FROM (SELECT * FROM mine ORDER BY status = 'solved', last_at DESC LIMIT 25 OFFSET greatest(p_offset, 0)) x)));
END $$;

CREATE OR REPLACE FUNCTION app.ticket_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE k core.tickets%ROWTYPE := core.ticket_open(p_id);
BEGIN
    RETURN jsonb_build_object('id', k.id, 'number', k.number, 'subject', k.subject, 'category', k.category, 'urgent', k.urgent, 'status', k.status, 'by', core.actor_name('user', k.created_by), 'lastAt', k.last_at, 'createdAt', k.created_at,
        'messages', (SELECT jsonb_agg(jsonb_build_object('id', m.id, 'by', coalesce(m.admin_name, core.actor_name('user', m.user_id)), 'ours', m.admin_name IS NOT NULL, 'body', m.body, 'at', m.created_at) ORDER BY m.id)
                       FROM core.ticket_messages m WHERE m.tenant_id = k.tenant_id AND m.ticket_id = k.id));
END $$;

-- The same key always gives the same request (A-4).
CREATE OR REPLACE FUNCTION app.ticket_create(p_key uuid, p_data jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v uuid;
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_staff();
    PERFORM core.assert_not_guest();
    PERFORM pg_advisory_xact_lock(hashtextextended(p_key::text, 0));
    SELECT id INTO v FROM core.tickets WHERE tenant_id = v_t AND idempotency_key = p_key AND created_by = core.current_user_id();
    IF FOUND THEN RETURN v; END IF;
    IF (SELECT count(*) FROM core.tickets WHERE tenant_id = v_t AND created_at > now() - interval '1 hour') >= 20 THEN
        RAISE EXCEPTION 'Your clinic sent many requests in the last hour. Please add to one of them.' USING ERRCODE = 'RC429', HINT = 'too_many';
    END IF;
    INSERT INTO core.tickets (tenant_id, created_by, subject, category, urgent, idempotency_key)
    VALUES (v_t, core.current_user_id(), btrim(p_data ->> 'subject'), p_data ->> 'category', (p_data ->> 'urgent')::boolean, p_key) RETURNING id INTO v;
    INSERT INTO core.ticket_messages (tenant_id, ticket_id, user_id, body) VALUES (v_t, v, core.current_user_id(), btrim(p_data ->> 'body'));
    PERFORM core.audit('ticket.created', 'ticket', v, jsonb_build_object('category', p_data ->> 'category', 'urgent', p_data -> 'urgent'));
    PERFORM core.emit('ticket.changed', '{}');
    RETURN v;
END $$;

-- A word more opens a solved request again. p_solved: "it works now", with or without a word.
CREATE OR REPLACE FUNCTION app.ticket_reply(p_id uuid, p_body text, p_solved boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE k core.tickets%ROWTYPE := core.ticket_open(p_id);
BEGIN
    PERFORM core.assert_not_guest();
    IF nullif(btrim(p_body), '') IS NOT NULL THEN
        INSERT INTO core.ticket_messages (tenant_id, ticket_id, user_id, body) VALUES (k.tenant_id, k.id, core.current_user_id(), btrim(p_body));
    ELSIF NOT p_solved THEN RAISE EXCEPTION 'Write something first' USING ERRCODE = 'RC400', HINT = 'invalid_input'; END IF;
    UPDATE core.tickets SET status = CASE WHEN p_solved THEN 'solved' WHEN status = 'working' THEN status ELSE 'open' END, solved_at = CASE WHEN p_solved THEN coalesce(solved_at, now()) END,
           last_at = CASE WHEN nullif(btrim(p_body), '') IS NULL THEN last_at ELSE now() END, tell_at = CASE WHEN p_solved THEN tell_at ELSE now() END
     WHERE tenant_id = k.tenant_id AND id = k.id;
    PERFORM core.audit(CASE WHEN p_solved THEN 'ticket.solved' ELSE 'ticket.written' END, 'ticket', k.id);
    PERFORM core.emit('ticket.changed', '{}');
END $$;

COMMIT;
