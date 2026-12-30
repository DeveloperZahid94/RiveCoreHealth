-- =============================================================================
-- Websites of the clinics (docs 5.11): isolation (T-6) first, then templates, choices and words. Rolls back.
-- =============================================================================
BEGIN;
INSERT INTO core.platform_admins (id, email, full_name, role, status) VALUES
    ('00000000-0000-7000-8000-00000000014a', 'root@t014.test', 'Rita Root', 'super_admin', 'active'), ('00000000-0000-7000-8000-00000000014b', 'help@t014.test', 'Hugo Help', 'support', 'active');
INSERT INTO auth.accounts (admin_id) VALUES ('00000000-0000-7000-8000-00000000014a'), ('00000000-0000-7000-8000-00000000014b');
CREATE FUNCTION sys.t_fails(p_sql text, VARIADIC p_hints text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE h text;
BEGIN
    BEGIN EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS h = PG_EXCEPTION_HINT;
        IF h IS NULL OR h <> ALL (p_hints) THEN RAISE EXCEPTION 'FAIL: % gave % (%), expected %', p_sql, h, SQLERRM, p_hints; END IF;
        RETURN;
    END;
    RAISE EXCEPTION 'FAIL: % was accepted, expected %', p_sql, p_hints;
END $$;
CREATE FUNCTION sys.t_ok(p boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF p IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', p_what; END IF; END $$;
CREATE FUNCTION sys.t_is(p_got text, p_want text, p_what text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL: %: got %, expected %', p_what, p_got, p_want; END IF; END $$;
CREATE FUNCTION sys.t_as(p_tenant uuid, p_user uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('app.tenant_id', coalesce(p_tenant::text, ''), true), set_config('app.user_id', coalesce(p_user::text, ''), true), set_config('app.platform_admin_id', '', true) $$;
CREATE FUNCTION sys.t_admin(p_end text) RETURNS void LANGUAGE sql AS $$ SELECT sys.t_as(NULL, NULL); SELECT set_config('app.platform_admin_id', '00000000-0000-7000-8000-00000000014' || p_end, true) $$;
CREATE FUNCTION sys.t_owner(p_tenant uuid) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$ UPDATE core.users SET status = 'active' WHERE tenant_id = p_tenant AND email LIKE 'owner%' RETURNING id $$;
CREATE FUNCTION sys.t_choose(p jsonb) RETURNS void LANGUAGE sql AS $$ SELECT app.settings_update((app.settings_get() ->> 'version')::int, 'site', '{"template":null,"look":null,"team":true,"texts":{}}' || p) $$;
CREATE FUNCTION sys.t_open() RETURNS void LANGUAGE sql AS $$ SELECT app.settings_update((app.settings_get() ->> 'version')::int, 'portal', (app.settings_get() -> 'portal') || '{"open":true}') $$;

SET LOCAL ROLE rivecore_app;
DO $$
DECLARE
    base jsonb := '{"planCode":"multi_branch","currency":"USD","theme":"teal","trialDays":14,"branchName":"Main","timezone":"UTC","ownerName":"Olive Owner"}';
    own jsonb := '{"name":"Only by hand","description":"","design":"smile","look":"mint","category":"dental","content":{"headline":"By hand"},"position":1,"isActive":false}';
    pa uuid := gen_random_uuid(); pb uuid := gen_random_uuid(); pp uuid := gen_random_uuid(); va uuid := gen_random_uuid(); vb uuid := gen_random_uuid(); po uuid := gen_random_uuid(); vb2 uuid := gen_random_uuid(); svc uuid;
    a uuid; b uuid; ao uuid; bo uuid; s jsonb; t jsonb; f text;
BEGIN
    PERFORM sys.t_admin('a');
    a := plat.tenant_create(base || '{"name":"Alpha","slug":"t014-alpha","ownerEmail":"owner@t014a.test","categories":["dental"]}', sha256('a')) ->> 'id';
    b := plat.tenant_create(base || '{"name":"Beta","slug":"t014-beta","ownerEmail":"owner@t014b.test","categories":["general_practice"]}', sha256('b')) ->> 'id';
    ao := sys.t_owner(a); bo := sys.t_owner(b);

    -- ---- Isolation: a person of one clinic in the context of another; nobody signed in ------------------------------------------------
    PERFORM sys.t_as(a, bo); PERFORM sys.t_fails('SELECT app.site_template_list()', 'session_ended', 'permission_denied');
    PERFORM sys.t_as(a, ao);
    PERFORM sys.t_fails('SELECT plat.site_template_list()', 'session_ended', 'permission_denied', 'unauthenticated');
    PERFORM sys.t_open(); PERFORM sys.t_choose('{"texts":{"headline":"Only at Alpha"}}');
    PERFORM sys.t_as(b, bo); PERFORM sys.t_open();
    PERFORM sys.t_ok(app.settings_get()::text NOT LIKE '%Only at Alpha%' AND sys.public_clinic_get('t014-beta')::text NOT LIKE '%Only at Alpha%', 'words stay in their clinic');

    -- ---- What each kind of clinic starts with, and may choose ---------------------------------------------------------------------------
    s := app.site_template_list();
    PERFORM sys.t_is(s ->> 'current', 'simple', 'general practice starts with the simple page');
    PERFORM sys.t_ok(s::text NOT LIKE '%dental_%', 'and is not offered dental ones');
    PERFORM sys.t_fails('SELECT sys.t_choose(''{"template":"dental_midnight"}'')', 'invalid_input');
    PERFORM sys.t_as(a, ao); s := app.site_template_list();
    PERFORM sys.t_ok(s ->> 'current' = 'dental_signature' AND jsonb_array_length(s -> 'templates') >= 4, 'dental starts with 3D and may choose');
    s := sys.public_clinic_get('t014-alpha') -> 'site';
    PERFORM sys.t_ok(s ->> 'design' = 'smile' AND s ->> 'look' = 'pearl' AND s #>> '{texts,headline}' = 'Only at Alpha' AND s #>> '{texts,closing}' = 'Your smile. Our precision.', 'own words over those of the template');
    PERFORM sys.t_choose('{"template":"dental_midnight","team":false}'); s := sys.public_clinic_get('t014-alpha') -> 'site';
    PERFORM sys.t_ok(s ->> 'look' = 'midnight' AND s ->> 'team' = 'false' AND s #>> '{texts,headline}' = 'A better smile begins here.', 'another template');
    PERFORM sys.t_choose('{"template":"dental_midnight","look":"mint"}'); PERFORM sys.t_is(sys.public_clinic_get('t014-alpha') #>> '{site,look}', 'mint', 'own colours');
    PERFORM sys.t_fails('SELECT sys.t_choose(''{"template":"no_such"}'')', 'invalid_input');

    -- ---- The platform's templates --------------------------------------------------------------------------------------------------------
    PERFORM sys.t_admin('b');
    PERFORM sys.t_ok(jsonb_array_length(plat.site_template_list()) >= 4, 'support may look');
    PERFORM sys.t_fails(format('SELECT plat.site_template_save(''t_own'', NULL, %L)', own), 'permission_denied');
    PERFORM sys.t_fails(format('SELECT plat.tenant_site_set(%L, 1, NULL)', a), 'permission_denied');
    PERFORM sys.t_admin('a');
    PERFORM plat.site_template_save('t_own', NULL, own);
    PERFORM sys.t_fails(format('SELECT plat.site_template_save(''t_own'', NULL, %L)', own), 'duplicate');
    PERFORM sys.t_fails(format('SELECT plat.site_template_save(''t_two'', NULL, %L)', own || '{"category":"no_such"}'), 'invalid_input');
    PERFORM sys.t_as(a, ao); PERFORM sys.t_ok(app.site_template_list()::text NOT LIKE '%By hand%', 'not offered');
    PERFORM sys.t_fails('SELECT sys.t_choose(''{"template":"t_own"}'')', 'invalid_input');

    PERFORM sys.t_admin('a');
    f := format('SELECT plat.tenant_site_set(%L, %s, ''t_own'')', a, plat.tenant_get(a) ->> 'version');
    PERFORM sys.t_fails(format('SELECT plat.tenant_site_set(%L, %s, ''no_such'')', a, plat.tenant_get(a) ->> 'version'), 'invalid_input');
    EXECUTE f; PERFORM sys.t_fails(f, 'version_conflict');
    PERFORM sys.t_is(plat.tenant_get(a) ->> 'siteTemplate', 't_own', 'given by the platform');
    PERFORM sys.t_is((SELECT x ->> 'clinics' FROM jsonb_array_elements(plat.site_template_list()) x WHERE x ->> 'code' = 't_own'), '1', 'and counted');
    PERFORM sys.t_as(a, ao); s := app.site_template_list();
    PERFORM sys.t_ok(s ->> 'current' = 't_own' AND s::text LIKE '%By hand%' AND sys.public_clinic_get('t014-alpha') #>> '{site,texts,headline}' = 'By hand', 'the clinic sees and keeps it');
    PERFORM sys.t_choose('{"template":"t_own","look":"pearl"}');
    PERFORM sys.t_ok(sys.public_clinic_get('t014-alpha') #>> '{site,look}' = 'pearl', 'and may save its page with it');

    PERFORM sys.t_admin('a');
    SELECT x INTO t FROM jsonb_array_elements(plat.site_template_list()) x WHERE x ->> 'code' = 't_own';
    f := format('SELECT plat.site_template_save(''t_own'', %s, %L)', t ->> 'version', own || '{"content":{"headline":"Written again"}}');
    EXECUTE f; PERFORM sys.t_fails(f, 'version_conflict');
    PERFORM sys.t_is(sys.public_clinic_get('t014-alpha') #>> '{site,texts,headline}', 'Written again', 'a change shows at once');
    PERFORM plat.tenant_site_set(a, (plat.tenant_get(a) ->> 'version')::int, NULL);
    PERFORM sys.t_is(sys.public_clinic_get('t014-alpha') #>> '{site,look}', 'pearl', 'back to the first that fits');
    SELECT x INTO t FROM jsonb_array_elements(plat.site_template_list()) x WHERE x ->> 'code' = 'simple';
    PERFORM sys.t_fails(format('SELECT plat.site_template_save(''simple'', %s, %L)', t ->> 'version', t || '{"isActive":false}'), 'last_template');

    -- ---- Pictures and own parts: another clinic's ids and a forged context first ---------------------------------------------------------
    PERFORM sys.t_as(b, bo); PERFORM app.site_picture_add(pb, 'image/webp', 1000, sha256('b'));
    PERFORM sys.t_as(a, bo);
    FOREACH f IN ARRAY ARRAY['app.site_picture_list(false)', 'app.site_picture_list(true)', format('app.site_picture_add(%L, ''image/webp'', 1, ''x'')', gen_random_uuid()), format('app.site_picture_change(%L, ''x'')', pb), format('app.site_picture_get(%L)', pb), format('app.site_poster_add(%L, %L, ''image/webp'', 1, sha256(''x''))', pb, gen_random_uuid())] LOOP
        PERFORM sys.t_fails('SELECT ' || f, 'session_ended', 'permission_denied');
    END LOOP;
    PERFORM sys.t_as(a, ao); PERFORM app.site_picture_add(pa, 'image/webp', 1000, sha256('a'));
    PERFORM sys.t_ok(app.site_picture_get(pb) IS NULL AND app.site_picture_get(pa) ->> 'mime' = 'image/webp', 'only its own pictures');
    PERFORM sys.t_ok(app.site_picture_list(true) = jsonb_build_array(jsonb_build_object('id', pa, 'alt', '', 'video', false, 'poster', NULL, 'used', false)), 'and only those in its list');
    PERFORM sys.t_fails(format('SELECT app.site_picture_change(%L, ''x'')', pb), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.site_picture_change(%L, NULL)', pb), 'not_found');
    PERFORM sys.t_fails(format('SELECT sys.t_choose(%L)', jsonb_build_object('pictures', jsonb_build_object('hero', pb))), 'not_found');
    PERFORM sys.t_fails(format('SELECT sys.t_choose(%L)', jsonb_build_object('blocks', jsonb_build_array(jsonb_build_object('id', 'own-aaaa', 'pictures', jsonb_build_array(pb))))), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.site_picture_add(%L, ''application/pdf'', 1, ''x'')', gen_random_uuid()), 'file_type');

    PERFORM app.site_picture_change(pa, ' Our waiting room ');
    PERFORM sys.t_ok(sys.public_site_picture_get('t014-alpha', pa) IS NULL, 'nobody sees a picture that no page shows');
    PERFORM sys.t_choose(jsonb_build_object('sections', '[{"id":"team","on":false}]'::jsonb, 'pictures', jsonb_build_object('hero', pa), 'blocks', jsonb_build_array(jsonb_build_object('id', 'own-aaaa', 'kind', 'gallery', 'title', 'Our rooms', 'text', '', 'pictures', jsonb_build_array(pa), 'items', '[]'::jsonb))));
    s := sys.public_clinic_get('t014-alpha') -> 'site';
    PERFORM sys.t_ok(s #>> '{pictures,hero}' = pa::text AND s -> 'alts' = jsonb_build_object(pa, 'Our waiting room') AND s #>> '{blocks,0,title}' = 'Our rooms' AND s #>> '{sections,0,on}' = 'false', 'the page has them');
    PERFORM sys.t_ok(sys.public_site_picture_get('t014-alpha', pa) ->> 'tenantId' = a::text AND sys.public_site_picture_get('t014-beta', pa) IS NULL AND sys.public_site_picture_get('t014-alpha', pb) IS NULL, 'at the address of its clinic only');
    PERFORM sys.t_fails(format('SELECT app.site_picture_change(%L, NULL)', pa), 'in_use');

    -- ---- Our work: photos and videos in the clinic's order -----------------------------------------------------------------------------
    PERFORM sys.t_as(b, bo); PERFORM app.site_picture_add(vb, 'video/mp4', 5000, sha256('vb'));
    PERFORM sys.t_as(a, ao); PERFORM app.site_picture_add(va, 'video/mp4', 5000, sha256('va'));
    PERFORM sys.t_fails(format('SELECT app.site_poster_add(%L, %L, ''image/webp'', 1, sha256(''x''))', vb, gen_random_uuid()), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.site_poster_add(%L, %L, ''image/webp'', 1, sha256(''x''))', pa, gen_random_uuid()), 'not_found');
    PERFORM sys.t_fails(format('SELECT app.site_poster_add(%L, %L, ''video/mp4'', 1, sha256(''x''))', va, gen_random_uuid()), 'file_type');
    PERFORM app.site_poster_add(va, gen_random_uuid(), 'image/webp', 10, sha256('old')); PERFORM app.site_poster_add(va, po, 'image/webp', 10, sha256('po'));
    PERFORM sys.t_ok(jsonb_array_length(app.site_picture_list(false)) = 2 AND app.site_picture_get(po) ->> 'mime' = 'image/webp', 'the still picture belongs to its video');
    PERFORM sys.t_fails(format('SELECT sys.t_choose(%L)', jsonb_build_object('work', jsonb_build_array(vb))), 'not_found');
    PERFORM sys.t_fails(format('SELECT sys.t_choose(%L)', jsonb_build_object('work', jsonb_build_array(po))), 'not_found');
    PERFORM sys.t_fails(format('SELECT sys.t_choose(%L)', jsonb_build_object('pictures', jsonb_build_object('hero', va))), 'not_found');
    PERFORM sys.t_ok(sys.public_site_picture_get('t014-alpha', va) IS NULL AND sys.public_site_picture_get('t014-alpha', po) IS NULL, 'nobody sees a video that no page shows');
    PERFORM sys.t_choose(jsonb_build_object('pictures', jsonb_build_object('hero', pa), 'work', jsonb_build_array(va, pa)));
    PERFORM sys.t_ok(sys.public_clinic_get('t014-alpha') #> '{site,work}' = jsonb_build_array(jsonb_build_object('id', va, 'video', true, 'poster', po), jsonb_build_object('id', pa, 'video', false, 'poster', NULL)), 'in the order of the clinic');
    PERFORM sys.t_ok(sys.public_site_picture_get('t014-alpha', va) ->> 'mime' = 'video/mp4' AND sys.public_site_picture_get('t014-alpha', po) ->> 'mime' = 'image/webp' AND sys.public_site_picture_get('t014-beta', va) IS NULL, 'at the address of its clinic only');
    PERFORM sys.t_as(a, ao); PERFORM sys.t_fails(format('SELECT app.site_picture_change(%L, NULL)', va), 'in_use');
    PERFORM sys.t_choose(jsonb_build_object('pictures', jsonb_build_object('hero', pa))); PERFORM app.site_picture_change(va, NULL);
    PERFORM sys.t_ok(app.site_picture_get(va) IS NULL AND app.site_picture_get(po) IS NULL, 'both are gone');

    -- ---- The platform team writes it for them --------------------------------------------------------------------------------------------
    PERFORM sys.t_admin('b'); s := plat.tenant_site_get(a);
    PERFORM sys.t_ok(s #>> '{site,pictures,hero}' = pa::text AND s #>> '{pictures,0,used}' = 'true' AND s::text LIKE '%t_own%', 'support may look');
    FOREACH f IN ARRAY ARRAY[format('plat.tenant_site_save(%L, 1, ''{}'')', a), format('plat.tenant_site_picture_add(%L, %L, ''image/webp'', 1, ''x'')', a, pp), format('plat.tenant_site_picture_change(%L, %L, NULL)', a, pa), format('plat.tenant_site_poster_add(%L, %L, %L, ''image/webp'', 1, sha256(''x''))', a, pa, pp), format('plat.tenant_site_picture_get(%L, NULL)', a)] LOOP
        PERFORM sys.t_fails('SELECT ' || f, 'permission_denied');
    END LOOP;
    PERFORM sys.t_admin('a');
    PERFORM plat.tenant_site_picture_add(a, pp, 'image/webp', 1000, sha256('p')); PERFORM plat.tenant_site_picture_change(a, pp, 'Front door');
    PERFORM sys.t_ok(plat.tenant_site_picture_get(a, pp) ->> 'mime' = 'image/webp' AND plat.tenant_site_picture_get(b, pp) IS NULL, 'belongs to that clinic');
    PERFORM plat.tenant_site_picture_add(a, vb2, 'video/mp4', 1000, sha256('v')); PERFORM plat.tenant_site_poster_add(a, vb2, gen_random_uuid(), 'image/webp', 1, sha256('w')); PERFORM plat.tenant_site_picture_change(a, vb2, NULL);
    t := (s -> 'site') || jsonb_build_object('pictures', jsonb_build_object('hero', pp), 'blocks', '[]'::jsonb);
    PERFORM sys.t_fails(format('SELECT plat.tenant_site_save(%L, %s, %L)', a, (plat.tenant_site_get(a) ->> 'version')::int - 1, t), 'version_conflict');
    PERFORM sys.t_fails(format('SELECT plat.tenant_site_save(%L, %s, %L)', a, plat.tenant_site_get(a) ->> 'version', t || jsonb_build_object('pictures', jsonb_build_object('hero', pb))), 'not_found');
    PERFORM plat.tenant_site_save(a, (plat.tenant_site_get(a) ->> 'version')::int, t);
    PERFORM sys.t_is(sys.public_clinic_get('t014-alpha') #>> '{site,pictures,hero}', pp::text, 'written by the platform team');
    PERFORM sys.t_as(a, ao); PERFORM app.site_picture_change(pa, NULL);
    PERFORM sys.t_ok(jsonb_array_length(app.site_picture_list(false)) = 1 AND app.site_picture_get(pa) IS NULL, 'gone, now that nothing shows it');
    RAISE NOTICE 'ALL CHECKS PASSED';
END $$;
ROLLBACK;
