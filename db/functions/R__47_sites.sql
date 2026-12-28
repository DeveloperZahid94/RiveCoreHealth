-- =============================================================================
-- Websites of the clinics (docs 5.11). The platform keeps templates; a clinic chooses one and may
-- change its colours and words; the public page gets both, laid over each other.
-- Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

-- May this clinic choose the template?
CREATE OR REPLACE FUNCTION core.site_offered(p_tenant uuid, t core.site_templates) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT t.is_active AND (t.category_code IS NULL OR EXISTS (SELECT 1 FROM core.tenant_categories c WHERE c.tenant_id = p_tenant AND c.category_code = t.category_code)) $$;

-- The one it has: its choice, also when that is no longer offered; else the first that fits.
CREATE OR REPLACE FUNCTION core.site_template(p_tenant uuid) RETURNS core.site_templates
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT t FROM core.site_templates t, (SELECT core.tenant_settings(p_tenant) #>> '{site,template}' AS code) s
     WHERE t.code = s.code OR core.site_offered(p_tenant, t)
     ORDER BY t.code IS NOT DISTINCT FROM s.code DESC, t.position, t.code LIMIT 1
$$;

-- What the public page is made of. An empty word of the clinic leaves the template's.
CREATE OR REPLACE FUNCTION core.site_of(p_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('design', coalesce(t.design, 'simple'), 'look', coalesce(s ->> 'look', t.look, 'pearl'), 'team', s -> 'team',
                              'texts', coalesce(t.content, '{}') || jsonb_strip_nulls(s -> 'texts'))
      FROM (SELECT core.tenant_settings(p_tenant) -> 'site' AS s) x, core.site_template(p_tenant) t
$$;

SET LOCAL ROLE rivecore_exec;

-- For the settings page: what can be chosen, and what the clinic has when it chose nothing.
CREATE OR REPLACE FUNCTION app.site_template_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_t uuid := core.current_tenant(); v_now text;
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_feature('portal');
    PERFORM core.assert_permission('settings.manage');
    v_now := (core.site_template(v_t)).code;
    RETURN jsonb_build_object('current', v_now, 'templates', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', t.code, 'name', t.name, 'description', t.description, 'design', t.design, 'look', t.look, 'content', t.content) ORDER BY t.position, t.code), '[]')
                                                                FROM core.site_templates t WHERE t.code = v_now OR core.site_offered(v_t, t)));
END $$;

RESET ROLE;

-- ---- The platform's side ------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION plat.site_template_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin();
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('code', t.code, 'name', t.name, 'description', t.description, 'design', t.design, 'look', t.look, 'category', t.category_code, 'content', t.content,
                                                         'position', t.position, 'isActive', t.is_active, 'version', t.version, 'clinics', coalesce(u.n, 0)) ORDER BY t.position, t.code), '[]')
              FROM core.site_templates t LEFT JOIN (SELECT (core.site_template(x.id)).code, count(*) AS n FROM core.tenants x WHERE x.status <> 'closed' GROUP BY 1) u ON u.code = t.code);
END $$;

CREATE OR REPLACE FUNCTION plat.site_template_save(p_code text, p_version int, p_data jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin('super_admin');
    IF p_version IS NULL THEN
        INSERT INTO core.site_templates (code, name, description, design, look, category_code, content, position, is_active, edited_at)
        VALUES (p_code, btrim(p_data ->> 'name'), p_data ->> 'description', p_data ->> 'design', p_data ->> 'look', p_data ->> 'category', p_data -> 'content', (p_data ->> 'position')::int, (p_data ->> 'isActive')::boolean, now());
    ELSE
        UPDATE core.site_templates SET name = btrim(p_data ->> 'name'), description = p_data ->> 'description', design = p_data ->> 'design', look = p_data ->> 'look', category_code = p_data ->> 'category',
               content = p_data -> 'content', position = (p_data ->> 'position')::int, is_active = (p_data ->> 'isActive')::boolean, edited_at = now()
         WHERE code = p_code AND version = p_version;
        IF NOT FOUND THEN PERFORM auth.conflict('template'); END IF;
    END IF;
    -- A clinic of any kind always finds one.
    IF NOT EXISTS (SELECT 1 FROM core.site_templates WHERE is_active AND category_code IS NULL) THEN
        RAISE EXCEPTION 'Keep at least one template for every kind of clinic' USING ERRCODE = 'RC422', HINT = 'last_template';
    END IF;
    PERFORM auth.platform_log('site_template.saved', 'site_template', NULL, jsonb_build_object('code', p_code, 'name', p_data ->> 'name', 'isActive', p_data -> 'isActive'));
EXCEPTION
    WHEN unique_violation THEN RAISE EXCEPTION 'A template with this code already exists' USING ERRCODE = 'RC409', HINT = 'duplicate';
    WHEN foreign_key_violation THEN RAISE EXCEPTION 'Choose a kind of clinic from the list' USING ERRCODE = 'RC400', HINT = 'invalid_input';
END $$;

-- Give a clinic a template, also one that is not offered to all. Its own words stay. NULL: back to the first that fits.
CREATE OR REPLACE FUNCTION plat.tenant_site_set(p_id uuid, p_version int, p_template text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin('super_admin');
    IF p_template IS NOT NULL AND NOT EXISTS (SELECT 1 FROM core.site_templates WHERE code = p_template) THEN
        RAISE EXCEPTION 'Choose a template from the list' USING ERRCODE = 'RC400', HINT = 'invalid_input';
    END IF;
    UPDATE core.tenants SET settings = settings || jsonb_build_object('site', coalesce(settings -> 'site', '{}') || jsonb_build_object('template', p_template, 'look', NULL)) WHERE id = p_id AND version = p_version;
    IF NOT FOUND THEN PERFORM auth.conflict('clinic'); END IF;
    PERFORM auth.platform_log('clinic.website_given', 'tenant', p_id, jsonb_build_object('template', p_template), p_id);
END $$;

COMMIT;
