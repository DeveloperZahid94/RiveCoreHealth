-- =============================================================================
-- Super Admin console: the email and WhatsApp service of a clinic (docs 2.12). The key arrives
-- encrypted by the API and never leaves for a browser; the console sees its last characters.
-- And what the worker needs to send with it.
-- Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

CREATE OR REPLACE FUNCTION plat.channels_get(p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin();
    IF NOT EXISTS (SELECT 1 FROM core.tenants WHERE id = p_tenant) THEN RAISE EXCEPTION 'Clinic not found' USING ERRCODE = 'RC404', HINT = 'not_found'; END IF;
    RETURN (SELECT jsonb_object_agg(k.channel, jsonb_build_object(
            'version', c.version, 'provider', coalesce(c.provider, CASE k.channel WHEN 'email' THEN 'platform' ELSE 'meta' END), 'config', coalesce(c.config, '{}'), 'saved', c.sealed IS NOT NULL, 'hint', c.hint,
            'enabled', coalesce(c.enabled, k.channel = 'email'), 'signInCodes', k.channel = 'email' AND coalesce(c.sign_in_codes, true),
            'sentAt', c.sent_at, 'failedAt', c.failed_at, 'error', c.error,
            'sent', (SELECT count(*) FROM core.notifications n WHERE n.tenant_id = p_tenant AND n.channel = k.channel AND n.status = 'sent' AND n.created_at > now() - interval '30 days'),
            'failed', (SELECT count(*) FROM core.notifications n WHERE n.tenant_id = p_tenant AND n.channel = k.channel AND n.status = 'failed' AND n.created_at > now() - interval '30 days')))
        FROM unnest(ARRAY['email', 'whatsapp']) AS k (channel) LEFT JOIN core.message_channels c ON c.tenant_id = p_tenant AND c.channel = k.channel);
END $$;

-- p_version NULL: set up for the first time. p_sealed NULL: the key stays, unless it would now go to another service.
CREATE OR REPLACE FUNCTION plat.channel_save(p_tenant uuid, p_channel text, p_version int, p_data jsonb, p_sealed text, p_hint text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE c core.message_channels%ROWTYPE; v_provider text := p_data ->> 'provider'; v_config jsonb := coalesce(p_data -> 'config', '{}'); v_kinds text[]; v_sealed text; v_hint text;
BEGIN
    PERFORM auth.require_admin('super_admin');
    PERFORM 1 FROM core.tenants WHERE id = p_tenant AND status <> 'closed' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Clinic not found' USING ERRCODE = 'RC404', HINT = 'not_found'; END IF;
    SELECT * INTO c FROM core.message_channels WHERE tenant_id = p_tenant AND channel = p_channel;
    IF c.version IS DISTINCT FROM p_version THEN PERFORM auth.conflict('setting'); END IF;
    IF p_sealed IS NULL AND v_provider <> 'platform' THEN
        IF (c.sealed IS NULL AND v_provider <> 'smtp') OR (c.sealed IS NOT NULL AND (c.provider <> v_provider OR c.config ->> 'host' IS DISTINCT FROM v_config ->> 'host')) THEN
            RAISE EXCEPTION 'Enter the key or password of this service' USING ERRCODE = 'RC422', HINT = 'secret_required';
        END IF;
    END IF;
    IF v_provider <> 'platform' THEN v_sealed := coalesce(p_sealed, c.sealed); v_hint := CASE WHEN p_sealed IS NULL THEN c.hint ELSE p_hint END; END IF;
    IF p_channel = 'whatsapp' THEN v_kinds := ARRAY(SELECT jsonb_object_keys(coalesce(v_config -> 'templates', '{}'))); END IF;
    INSERT INTO core.message_channels (tenant_id, channel, provider, config, sealed, hint, enabled, kinds, sign_in_codes)
    VALUES (p_tenant, p_channel, v_provider, v_config, v_sealed, v_hint, (p_data ->> 'enabled')::boolean, v_kinds, coalesce((p_data ->> 'signInCodes')::boolean, false))
    ON CONFLICT (tenant_id, channel) DO UPDATE SET provider = excluded.provider, config = excluded.config, enabled = excluded.enabled, kinds = excluded.kinds, sign_in_codes = excluded.sign_in_codes,
        sealed = excluded.sealed, hint = excluded.hint,
        failed_at = NULL, error = NULL;
    PERFORM auth.platform_log('clinic.channel_saved', 'tenant', p_tenant, jsonb_build_object('channel', p_channel, 'provider', v_provider, 'on', p_data -> 'enabled', 'newKey', p_sealed IS NOT NULL), p_tenant);
END $$;

-- For a test message, also while the channel is off.
CREATE OR REPLACE FUNCTION plat.channel_open(p_tenant uuid, p_channel text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v jsonb;
BEGIN
    PERFORM auth.require_admin('super_admin');
    SELECT jsonb_build_object('clinic', t.name, 'provider', coalesce(c.provider, CASE p_channel WHEN 'email' THEN 'platform' END), 'config', coalesce(c.config, '{}'), 'sealed', c.sealed) INTO v
      FROM core.tenants t LEFT JOIN core.message_channels c ON c.tenant_id = t.id AND c.channel = p_channel WHERE t.id = p_tenant;
    IF v IS NULL THEN RAISE EXCEPTION 'Clinic not found' USING ERRCODE = 'RC404', HINT = 'not_found'; END IF;
    IF v ->> 'provider' IS NULL THEN RAISE EXCEPTION 'Save the settings first' USING ERRCODE = 'RC422', HINT = 'channel_missing'; END IF;
    PERFORM auth.platform_log('clinic.channel_tested', 'tenant', p_tenant, jsonb_build_object('channel', p_channel), p_tenant);
    RETURN v;
END $$;

-- ---- For the API itself ---------------------------------------------------------------------------------

-- How this clinic sends; NULL: with the platform's mail server, or not at all.
CREATE OR REPLACE FUNCTION sys.channel_get(p_tenant uuid, p_channel text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT jsonb_build_object('provider', provider, 'config', config, 'sealed', sealed) FROM core.message_channels WHERE tenant_id = p_tenant AND channel = p_channel AND enabled $$;

-- NULL: it went out. Otherwise a short code of ours, never what the service answered (P-1).
CREATE OR REPLACE FUNCTION sys.channel_result(p_tenant uuid, p_channel text, p_error text) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    UPDATE core.message_channels SET sent_at = CASE WHEN p_error IS NULL THEN now() ELSE sent_at END, failed_at = CASE WHEN p_error IS NOT NULL THEN now() END, error = left(p_error, 40)
     WHERE tenant_id = p_tenant AND channel = p_channel AND (p_error IS NOT NULL OR error IS NOT NULL OR sent_at IS NULL OR sent_at < now() - interval '1 minute')
$$;

COMMIT;
