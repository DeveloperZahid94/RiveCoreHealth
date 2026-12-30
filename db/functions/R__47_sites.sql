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
                              'texts', coalesce(t.content, '{}') || jsonb_strip_nulls(s -> 'texts'), 'sections', s -> 'sections', 'blocks', s -> 'blocks', 'pictures', s -> 'pictures',
                              'work', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'video', f.mime = 'video/mp4', 'poster', p.poster_id) ORDER BY w.n), '[]') FROM jsonb_array_elements_text(s -> 'work') WITH ORDINALITY AS w (id, n)
                                         JOIN core.site_pictures p ON p.tenant_id = p_tenant AND p.file_id = w.id::uuid JOIN core.media_files f ON f.tenant_id = p_tenant AND f.id = p.file_id),
                              'alts', (SELECT coalesce(jsonb_object_agg(p.file_id, p.alt), '{}') FROM core.site_pictures p WHERE p.tenant_id = p_tenant AND strpos(s::text, p.file_id::text) > 0))
      FROM (SELECT core.tenant_settings(p_tenant) -> 'site' AS s) x, core.site_template(p_tenant) t
$$;

-- What a clinic can choose from; the platform team also sees what is not offered.
CREATE OR REPLACE FUNCTION core.site_choice(p_tenant uuid, p_all boolean) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('current', n.code, 'templates', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', t.code, 'name', t.name, 'description', t.description, 'design', t.design, 'look', t.look, 'content', t.content) ORDER BY t.position, t.code), '[]')
                                                                 FROM core.site_templates t WHERE p_all OR t.code = n.code OR core.site_offered(p_tenant, t)),
                              'services', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) ORDER BY lower(s.name)), '[]') FROM clinic.services s WHERE s.tenant_id = p_tenant AND s.archived_at IS NULL AND s.portal_bookable))
      FROM (SELECT (core.site_template(p_tenant)).code) n
$$;

-- A website shows only what is in the clinic's own collection. A video stands only among the work.
CREATE OR REPLACE FUNCTION core.site_check(p_tenant uuid, p_site jsonb) RETURNS void
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM (SELECT v AS id FROM jsonb_each_text(coalesce(p_site -> 'pictures', '{}')) e (k, v)
                              UNION SELECT q FROM jsonb_array_elements(coalesce(p_site -> 'blocks', '[]')) b, jsonb_array_elements_text(b -> 'pictures') q) x
                WHERE NOT EXISTS (SELECT 1 FROM core.site_pictures p JOIN core.media_files f ON f.tenant_id = p.tenant_id AND f.id = p.file_id WHERE p.tenant_id = p_tenant AND p.file_id = x.id::uuid AND f.mime LIKE 'image/%'))
       OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(p_site -> 'work', '[]')) w (id) WHERE NOT EXISTS (SELECT 1 FROM core.site_pictures p WHERE p.tenant_id = p_tenant AND p.file_id = w.id::uuid)) THEN
        PERFORM core.raise_stale(false, 'picture');
    END IF;
END $$;

CREATE OR REPLACE FUNCTION core.site_picture_list(p_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.file_id, 'alt', p.alt, 'video', f.mime = 'video/mp4', 'poster', p.poster_id, 'used', strpos((core.tenant_settings(p_tenant) -> 'site')::text, p.file_id::text) > 0) ORDER BY p.created_at DESC, p.file_id), '[]')
      FROM core.site_pictures p JOIN core.media_files f ON f.tenant_id = p.tenant_id AND f.id = p.file_id WHERE p.tenant_id = p_tenant
$$;

-- The file itself, if the plan has room for it.
CREATE OR REPLACE FUNCTION core.site_file_add(p_tenant uuid, p_by uuid, p_id uuid, p_mime text, p_size int, p_sha256 bytea) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_max int;
BEGIN
    PERFORM 1 FROM core.tenants WHERE id = p_tenant FOR UPDATE; -- two uploads cannot both take the last space
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'clinic'); END IF;
    SELECT l.max_storage_mb INTO v_max FROM core.tenant_limits(p_tenant) l;
    IF (SELECT coalesce(sum(size_bytes), 0) FROM core.media_files WHERE tenant_id = p_tenant) + p_size > v_max * 1048576::bigint THEN
        RAISE EXCEPTION 'The storage of the plan (% MB) is full. Upgrade the plan to add more files.', v_max USING ERRCODE = 'RC403', HINT = 'plan_limit';
    END IF;
    INSERT INTO core.media_files (id, tenant_id, mime, size_bytes, sha256, created_by, used_as) VALUES (p_id, p_tenant, p_mime, p_size, p_sha256, p_by, 'site');
END $$;

CREATE OR REPLACE FUNCTION core.site_picture_add(p_tenant uuid, p_by uuid, p_id uuid, p_mime text, p_size int, p_sha256 bytea) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_mime NOT LIKE 'image/%' AND p_mime <> 'video/mp4' THEN RAISE EXCEPTION 'Choose a picture or a video' USING ERRCODE = 'RC400', HINT = 'file_type'; END IF;
    PERFORM core.site_file_add(p_tenant, p_by, p_id, p_mime, p_size, p_sha256);
    IF (SELECT count(*) FROM core.site_pictures WHERE tenant_id = p_tenant) >= 200 THEN
        RAISE EXCEPTION 'There are 200 pictures already. Remove some that are not used.' USING ERRCODE = 'RC422', HINT = 'too_many';
    END IF;
    IF p_mime = 'video/mp4' AND (SELECT count(*) FROM core.site_pictures p JOIN core.media_files f ON f.tenant_id = p.tenant_id AND f.id = p.file_id WHERE p.tenant_id = p_tenant AND f.mime = p_mime) >= 20 THEN
        RAISE EXCEPTION 'There are 20 videos already. Remove some that are not used.' USING ERRCODE = 'RC422', HINT = 'too_many';
    END IF;
    INSERT INTO core.site_pictures (tenant_id, file_id) VALUES (p_tenant, p_id);
END $$;

-- What is seen of a video before it plays. A new one takes the place of the old one.
CREATE OR REPLACE FUNCTION core.site_poster_add(p_tenant uuid, p_by uuid, p_video uuid, p_id uuid, p_mime text, p_size int, p_sha256 bytea) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_old uuid;
BEGIN
    IF p_mime NOT LIKE 'image/%' THEN RAISE EXCEPTION 'Choose a picture' USING ERRCODE = 'RC400', HINT = 'file_type'; END IF;
    PERFORM core.site_file_add(p_tenant, p_by, p_id, p_mime, p_size, p_sha256);
    SELECT p.poster_id INTO v_old FROM core.site_pictures p JOIN core.media_files f ON f.tenant_id = p.tenant_id AND f.id = p.file_id WHERE p.tenant_id = p_tenant AND p.file_id = p_video AND f.mime = 'video/mp4';
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'video'); END IF;
    UPDATE core.site_pictures SET poster_id = p_id WHERE tenant_id = p_tenant AND file_id = p_video;
    UPDATE core.media_files SET used_as = NULL WHERE tenant_id = p_tenant AND id = v_old;
END $$;

-- p_alt NULL: takes it out of the collection. The nightly job deletes the file.
CREATE OR REPLACE FUNCTION core.site_picture_change(p_tenant uuid, p_id uuid, p_alt text) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_poster uuid;
BEGIN
    PERFORM 1 FROM core.tenants WHERE id = p_tenant FOR UPDATE; -- nobody puts it on a page meanwhile
    IF p_alt IS NOT NULL THEN
        UPDATE core.site_pictures SET alt = btrim(p_alt) WHERE tenant_id = p_tenant AND file_id = p_id;
        IF NOT FOUND THEN PERFORM core.raise_stale(false, 'picture'); END IF;
        RETURN;
    END IF;
    IF strpos((core.tenant_settings(p_tenant) -> 'site')::text, p_id::text) > 0 THEN
        RAISE EXCEPTION 'The website still shows this picture. Choose another one there first.' USING ERRCODE = 'RC422', HINT = 'in_use';
    END IF;
    DELETE FROM core.site_pictures WHERE tenant_id = p_tenant AND file_id = p_id RETURNING poster_id INTO v_poster;
    IF NOT FOUND THEN PERFORM core.raise_stale(false, 'picture'); END IF;
    UPDATE core.media_files SET used_as = NULL WHERE tenant_id = p_tenant AND id IN (p_id, v_poster);
END $$;

SET LOCAL ROLE rivecore_exec;

-- For the settings page: what can be chosen, and what the clinic has when it chose nothing.
CREATE OR REPLACE FUNCTION app.site_template_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_feature('portal');
    PERFORM core.assert_permission('settings.manage');
    RETURN core.site_choice(core.current_tenant(), false);
END $$;

-- ---- The clinic's collection of pictures. Before the bytes are taken in: p_write.
CREATE OR REPLACE FUNCTION app.site_picture_list(p_write boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_write THEN PERFORM core.assert_clinic_settings(); ELSE PERFORM core.assert_tenant_readable(); END IF;
    PERFORM core.assert_feature('portal');
    PERFORM core.assert_permission('settings.manage');
    RETURN core.site_picture_list(core.current_tenant());
END $$;

CREATE OR REPLACE FUNCTION app.site_picture_add(p_id uuid, p_mime text, p_size int, p_sha256 bytea) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_clinic_settings();
    PERFORM core.assert_feature('portal');
    PERFORM core.site_picture_add(core.current_tenant(), core.current_user_id(), p_id, p_mime, p_size, p_sha256);
    PERFORM core.audit('settings.site_picture', 'tenant', core.current_tenant(), jsonb_build_object('file', p_id));
END $$;

CREATE OR REPLACE FUNCTION app.site_poster_add(p_video uuid, p_id uuid, p_mime text, p_size int, p_sha256 bytea) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_clinic_settings();
    PERFORM core.assert_feature('portal');
    PERFORM core.site_poster_add(core.current_tenant(), core.current_user_id(), p_video, p_id, p_mime, p_size, p_sha256);
    PERFORM core.audit('settings.site_picture', 'tenant', core.current_tenant(), jsonb_build_object('file', p_id, 'video', p_video));
END $$;

CREATE OR REPLACE FUNCTION app.site_picture_change(p_id uuid, p_alt text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_clinic_settings();
    PERFORM core.assert_feature('portal');
    PERFORM core.site_picture_change(core.current_tenant(), p_id, p_alt);
    PERFORM core.audit('settings.site_picture', 'tenant', core.current_tenant(), jsonb_build_object('file', p_id, 'alt', p_alt));
END $$;

CREATE OR REPLACE FUNCTION app.site_picture_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM core.assert_tenant_readable();
    PERFORM core.assert_permission('settings.manage');
    RETURN (SELECT jsonb_build_object('id', f.id, 'mime', f.mime) FROM core.site_pictures s JOIN core.media_files f ON f.tenant_id = s.tenant_id AND f.id = p_id WHERE s.tenant_id = core.current_tenant() AND p_id IN (s.file_id, s.poster_id));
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

-- The whole website of a clinic, for the platform team: what it chose, what there is to choose, its pictures.
CREATE OR REPLACE FUNCTION plat.tenant_site_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin();
    IF NOT EXISTS (SELECT 1 FROM core.tenants WHERE id = p_id) THEN RAISE EXCEPTION 'Clinic not found' USING ERRCODE = 'RC404', HINT = 'not_found'; END IF;
    RETURN (SELECT jsonb_build_object('version', t.version, 'name', t.name, 'slug', t.slug, 'open', core.portal_is_open(t.id), 'site', core.tenant_settings(t.id) -> 'site', 'choice', core.site_choice(t.id, true), 'pictures', core.site_picture_list(t.id))
              FROM core.tenants t WHERE t.id = p_id);
END $$;

CREATE OR REPLACE FUNCTION plat.tenant_site_save(p_id uuid, p_version int, p_data jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_old jsonb;
BEGIN
    PERFORM auth.require_admin('super_admin');
    IF p_data ->> 'template' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM core.site_templates WHERE code = p_data ->> 'template') THEN
        RAISE EXCEPTION 'Choose a template from the list' USING ERRCODE = 'RC400', HINT = 'invalid_input';
    END IF;
    PERFORM 1 FROM core.tenants WHERE id = p_id FOR UPDATE; -- no picture leaves the collection meanwhile
    SELECT core.tenant_settings(p_id) -> 'site' INTO v_old;
    PERFORM core.site_check(p_id, p_data);
    UPDATE core.tenants SET settings = settings || jsonb_build_object('site', p_data) WHERE id = p_id AND version = p_version AND status <> 'closed';
    IF NOT FOUND THEN PERFORM auth.conflict('clinic'); END IF;
    PERFORM auth.platform_log('clinic.website_changed', 'tenant', p_id, jsonb_build_object('from', v_old, 'to', p_data), p_id);
END $$;

CREATE OR REPLACE FUNCTION plat.tenant_site_picture_add(p_tenant uuid, p_id uuid, p_mime text, p_size int, p_sha256 bytea) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin('super_admin');
    PERFORM core.site_picture_add(p_tenant, NULL, p_id, p_mime, p_size, p_sha256);
    PERFORM auth.platform_log('clinic.website_picture', 'tenant', p_tenant, jsonb_build_object('file', p_id), p_tenant);
END $$;

CREATE OR REPLACE FUNCTION plat.tenant_site_poster_add(p_tenant uuid, p_video uuid, p_id uuid, p_mime text, p_size int, p_sha256 bytea) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin('super_admin');
    PERFORM core.site_poster_add(p_tenant, NULL, p_video, p_id, p_mime, p_size, p_sha256);
    PERFORM auth.platform_log('clinic.website_picture', 'tenant', p_tenant, jsonb_build_object('file', p_id, 'video', p_video), p_tenant);
END $$;

CREATE OR REPLACE FUNCTION plat.tenant_site_picture_change(p_tenant uuid, p_id uuid, p_alt text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    PERFORM auth.require_admin('super_admin');
    PERFORM core.site_picture_change(p_tenant, p_id, p_alt);
    PERFORM auth.platform_log('clinic.website_picture', 'tenant', p_tenant, jsonb_build_object('file', p_id, 'alt', p_alt), p_tenant);
END $$;

-- p_id NULL: may this admin add one? Asked before the bytes are taken in.
CREATE OR REPLACE FUNCTION plat.tenant_site_picture_get(p_tenant uuid, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_id IS NULL THEN PERFORM auth.require_admin('super_admin'); ELSE PERFORM auth.require_admin(); END IF;
    RETURN (SELECT jsonb_build_object('id', f.id, 'mime', f.mime, 'tenantId', f.tenant_id) FROM core.site_pictures s JOIN core.media_files f ON f.tenant_id = s.tenant_id AND f.id = p_id WHERE s.tenant_id = p_tenant AND p_id IN (s.file_id, s.poster_id));
END $$;

COMMIT;
