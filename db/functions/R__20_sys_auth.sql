-- =============================================================================
-- Sign-in for staff, platform admins and patients (docs 2.8, 5.5, 6.3). Runs before a context exists.
--   * Passwords and codes are checked in the API; the database keeps the state.
--   * Tokens arrive as SHA-256 hashes. Raw tokens never reach the database.
--   * p_realm is a constant of the route. p_subject comes from a verified token.
--   * After a write that must be kept, these functions return NULL instead of raising (D-8).
-- Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

-- Has the clinic opened its patient portal? Suspended and closed clinics have none.
CREATE OR REPLACE FUNCTION core.portal_is_open(p_tenant uuid) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (SELECT 1 FROM core.tenants WHERE id = p_tenant AND status NOT IN ('suspended', 'closed')) AND core.tenant_has_feature(p_tenant, 'portal')
       AND (core.tenant_settings(p_tenant) #>> '{portal,open}')::boolean
$$;

-- Who an account belongs to, and whether they may sign in.
CREATE OR REPLACE VIEW auth.people AS
SELECT a.id AS account_id, 'staff'::text AS realm, u.id AS subject_id, u.tenant_id, u.email, u.full_name,
       t.name AS organisation, u.status,
       -- A guest of the platform team: only until the time the clinic agreed to.
       u.status = 'active' AND u.archived_at IS NULL AND (u.support_until IS NULL OR u.support_until > now())
           AND NOT EXISTS (SELECT 1 FROM core.platform_admins g WHERE g.id = u.support_admin AND g.status <> 'active') AS active,
       -- A suspended clinic's owner may still sign in, to see the notice (docs 10.3).
       CASE WHEN t.status = 'closed' THEN 'tenant_closed'
            WHEN t.status = 'suspended' AND NOT EXISTS (
                 SELECT 1 FROM core.user_roles r WHERE r.tenant_id = u.tenant_id AND r.user_id = u.id AND r.role_code = 'owner')
            THEN 'tenant_suspended' END AS blocked,
       -- Has a password somebody else gave: good for choosing their own, and for nothing else.
       a.password_temporary_until IS NOT NULL AND u.status IN ('invited', 'active') AND u.archived_at IS NULL AND u.support_until IS NULL AS temporary
FROM auth.accounts a JOIN core.users u ON u.id = a.user_id JOIN core.tenants t ON t.id = u.tenant_id
UNION ALL
SELECT a.id, 'platform', p.id, NULL, p.email, p.full_name, 'RiveCoreHealth', p.status, p.status = 'active', NULL, false
FROM auth.accounts a JOIN core.platform_admins p ON p.id = a.admin_id
UNION ALL
SELECT a.id, 'patient', p.id, p.tenant_id, p.email, coalesce(p.full_name, p.email), t.name, 'active', true, CASE WHEN NOT core.portal_is_open(t.id) THEN 'portal_closed' END, false
FROM auth.accounts a JOIN patient.portal_accounts p ON p.id = a.patient_account_id JOIN core.tenants t ON t.id = p.tenant_id;

-- ---- Internal helpers -------------------------------------------------------------

CREATE OR REPLACE FUNCTION auth.account_of(p_realm text, p_subject uuid) RETURNS uuid
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v uuid;
BEGIN
    SELECT account_id INTO v FROM auth.people WHERE realm = p_realm AND subject_id = p_subject AND active;
    IF v IS NULL THEN
        RAISE EXCEPTION 'Please sign in' USING ERRCODE = 'RC401', HINT = 'session_ended';
    END IF;
    RETURN v;
END $$;

-- The clinic's audit log for staff and patients, the platform's for admins.
CREATE OR REPLACE FUNCTION auth.log(p_account uuid, p_action text, p_changes jsonb DEFAULT '{}') RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p auth.people%ROWTYPE;
BEGIN
    SELECT * INTO p FROM auth.people WHERE account_id = p_account;
    IF p.realm IN ('staff', 'patient') THEN
        INSERT INTO core.audit_log (tenant_id, actor_type, actor_id, action, entity_type, entity_id, changes, ip, request_id)
        VALUES (p.tenant_id, CASE p.realm WHEN 'staff' THEN 'user' ELSE 'patient' END, p.subject_id, p_action, CASE p.realm WHEN 'staff' THEN 'user' ELSE 'portal_account' END, p.subject_id, p_changes, core.current_ip(), core.current_request_id());
    ELSE
        INSERT INTO core.platform_audit (admin_id, action, entity_type, entity_id, changes, ip, request_id)
        VALUES (p.subject_id, p_action, 'platform_admin', p.subject_id, p_changes, core.current_ip(), core.current_request_id());
    END IF;
END $$;

-- Has the clinic made two-step sign-in a must for one of this person's roles?
CREATE OR REPLACE FUNCTION auth.clinic_requires_two_step(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (SELECT 1 FROM core.user_roles r
                    WHERE r.user_id = p_user AND core.tenant_settings(r.tenant_id) #> '{security,twoStepRoles}' ? r.role_code)
$$;

CREATE OR REPLACE FUNCTION auth.end_sessions(p_account uuid, p_reason text, p_keep uuid DEFAULT NULL) RETURNS void
LANGUAGE sql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
    UPDATE auth.sessions SET ended_at = now(), ended_reason = p_reason
     WHERE account_id = p_account AND ended_at IS NULL AND id IS DISTINCT FROM p_keep
$$;

-- A new link replaces the earlier ones of its kind.
CREATE OR REPLACE FUNCTION auth.issue_token(p_account uuid, p_kind text, p_hash bytea, p_valid interval) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    -- A link to reset a password does not cancel the one before: anybody can ask for one. Using one ends them all.
    IF p_kind = 'invitation' THEN
        UPDATE auth.one_time_tokens SET used_at = now() WHERE account_id = p_account AND kind = p_kind AND used_at IS NULL;
    END IF;
    INSERT INTO auth.one_time_tokens (token_hash, account_id, kind, expires_at) VALUES (p_hash, p_account, p_kind, now() + p_valid);
END $$;

-- Staff: 12 hours unused, 30 days in all. Platform: 1 hour unused, 12 hours in all. Patients: 30 days unused, 180 in all.
CREATE OR REPLACE FUNCTION auth.idle_time(p_realm text) RETURNS interval
LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$ SELECT CASE p_realm WHEN 'staff' THEN interval '12 hours' WHEN 'patient' THEN interval '30 days' ELSE interval '1 hour' END $$;

CREATE OR REPLACE FUNCTION auth.session_json(p_session uuid) RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('sessionId', s.id, 'subjectId', p.subject_id, 'tenantId', p.tenant_id,
                              'fullName', p.full_name, 'email', p.email, 'expiresAt', s.expires_at, 'codeAt', s.code_at)
    FROM auth.sessions s JOIN auth.people p ON p.account_id = s.account_id WHERE s.id = p_session
$$;

CREATE OR REPLACE FUNCTION auth.open_session(p_account uuid, p_refresh_hash bytea, p_device text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_id uuid; v_realm text;
BEGIN
    SELECT realm INTO STRICT v_realm FROM auth.people WHERE account_id = p_account;
    INSERT INTO auth.sessions (account_id, device, ip, code_at, expires_at, ends_at)
    SELECT p_account, left(p_device, 300), core.current_ip(), CASE v_realm WHEN 'patient' THEN now() END, least(now() + auth.idle_time(v_realm), u.support_until),
           least(now() + CASE v_realm WHEN 'staff' THEN interval '30 days' WHEN 'patient' THEN interval '180 days' ELSE interval '12 hours' END, u.support_until)
      FROM auth.accounts a LEFT JOIN core.users u ON u.id = a.user_id WHERE a.id = p_account
    RETURNING id INTO v_id;
    INSERT INTO auth.refresh_tokens (token_hash, session_id) VALUES (p_refresh_hash, v_id);
    -- One person, one device: the newest sign-in counts. Patients may use their phone and their computer.
    IF v_realm = 'platform' OR (v_realm = 'staff' AND (SELECT (core.tenant_settings(tenant_id) #>> '{security,oneDevice}')::boolean FROM auth.people WHERE account_id = p_account)) THEN
        PERFORM auth.end_sessions(p_account, 'replaced', v_id);
    END IF;
    UPDATE auth.accounts SET failed_count = 0, locked_until = NULL, last_sign_in_at = now() WHERE id = p_account;
    PERFORM auth.log(p_account, 'auth.signed_in');
    RETURN auth.session_json(v_id);
END $$;

-- ---- Password ------------------------------------------------------------------------

-- NULL for an unknown email; the API then checks a dummy hash, so the timing is the same.
CREATE OR REPLACE FUNCTION sys.auth_password_get(p_realm text, p_email text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('accountId', a.id, 'hash', a.password_hash)
    FROM auth.people p JOIN auth.accounts a ON a.id = p.account_id
    WHERE p.realm = p_realm AND p.email = lower(btrim(p_email)) AND (p.active OR p.temporary)
$$;

CREATE OR REPLACE FUNCTION sys.auth_password_of(p_realm text, p_subject uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('accountId', a.id, 'hash', a.password_hash, 'email', p.email)
    FROM auth.accounts a JOIN auth.people p ON p.account_id = a.id WHERE a.id = auth.account_of(p_realm, p_subject)
$$;

-- A wrong password or code. Five in a row lock the account for 15 minutes.
CREATE OR REPLACE FUNCTION sys.auth_failed(p_account uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a auth.accounts%ROWTYPE; v_count int;
BEGIN
    SELECT * INTO a FROM auth.accounts WHERE id = p_account FOR UPDATE;
    IF NOT FOUND OR a.locked_until > now() THEN RETURN; END IF;
    v_count := CASE WHEN a.locked_until IS NULL THEN a.failed_count + 1 ELSE 1 END;
    UPDATE auth.accounts SET failed_count = v_count,
           locked_until = CASE WHEN v_count >= 5 THEN now() + interval '15 minutes' END
     WHERE id = p_account;
    PERFORM auth.log(p_account, CASE WHEN v_count >= 5 THEN 'auth.locked' ELSE 'auth.sign_in_failed' END);
END $$;

-- The password was right. Returns { step }:
--   signed_in  the session is open and p_token_hash is its refresh token
--   code       p_token_hash is the challenge; a two-step code must follow
--   setup      the same, and two-step sign-in must be set up first (platform admins,
--              unless p_platform_two_step is false; staff, if the clinic requires it). Who has it set up is always asked for a code.
--   new_password  the password was a temporary one: p_token_hash is the token to choose an own password with
-- The failure count is NOT reset before the last step, or knowing the password would
-- give unlimited tries at the code.
DROP FUNCTION IF EXISTS sys.auth_begin(uuid, bytea, text); -- it had no last parameter before
CREATE OR REPLACE FUNCTION sys.auth_begin(p_account uuid, p_token_hash bytea, p_device text, p_platform_two_step boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE a auth.accounts%ROWTYPE; p auth.people%ROWTYPE;
BEGIN
    SELECT * INTO a FROM auth.accounts WHERE id = p_account FOR UPDATE;
    SELECT * INTO p FROM auth.people WHERE account_id = p_account;
    IF a.id IS NULL OR NOT (p.active OR p.temporary) OR a.locked_until > now() THEN
        RAISE EXCEPTION 'Incorrect email or password' USING ERRCODE = 'RC401', HINT = 'invalid_credentials';
    END IF;
    IF p.blocked IS NOT NULL THEN
        RAISE EXCEPTION '%', CASE p.blocked WHEN 'tenant_closed' THEN 'This clinic''s account is closed.'
                             ELSE 'This clinic''s account is suspended. Please ask the clinic owner.' END
              USING ERRCODE = 'RC403', HINT = p.blocked;
    END IF;
    IF p.temporary THEN -- never a session
        IF a.password_temporary_until <= now() THEN
            RAISE EXCEPTION 'This temporary password has expired. Please ask whoever gave it to you for a new one.' USING ERRCODE = 'RC403', HINT = 'temporary_password_expired';
        END IF;
        PERFORM auth.issue_token(p_account, 'new_password', p_token_hash, interval '30 minutes');
        RETURN jsonb_build_object('step', 'new_password', 'email', p.email, 'fullName', p.full_name);
    END IF;
    IF a.totp_confirmed_at IS NULL AND NOT (CASE p.realm WHEN 'staff' THEN auth.clinic_requires_two_step(p.subject_id)
                                                         ELSE coalesce(p_platform_two_step, true) END) THEN
        RETURN jsonb_build_object('step', 'signed_in', 'session', auth.open_session(p_account, p_token_hash, p_device));
    END IF;
    PERFORM auth.issue_token(p_account, 'sign_in', p_token_hash, interval '10 minutes');
    RETURN jsonb_build_object('step', CASE WHEN a.totp_confirmed_at IS NULL THEN 'setup' ELSE 'code' END, 'email', p.email);
END $$;

-- ---- A code by email instead of the password -----------------------------------------------
-- For staff, where the clinic's email is on. As strong as a password link by email, which everybody has
-- already; where two-step sign-in is on it is still asked for afterwards.

-- Who to send the code to, or NULL. The API answers the same either way (P-5).
CREATE OR REPLACE FUNCTION sys.auth_email_code_request(p_email text, p_code bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p auth.people%ROWTYPE;
BEGIN
    SELECT * INTO p FROM auth.people x WHERE realm = 'staff' AND email = lower(btrim(p_email)) AND active AND blocked IS NULL AND NOT temporary
       AND NOT EXISTS (SELECT 1 FROM core.users u WHERE u.id = x.subject_id AND u.support_until IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM core.message_channels c WHERE c.tenant_id = x.tenant_id AND c.channel = 'email' AND NOT (c.enabled AND c.sign_in_codes));
    IF NOT FOUND THEN RETURN NULL; END IF;
    PERFORM 1 FROM auth.accounts WHERE id = p.account_id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM auth.sign_in_codes WHERE account_id = p.account_id AND created_at > now() - interval '30 seconds')
       OR (SELECT count(*) FROM auth.sign_in_codes WHERE account_id = p.account_id AND created_at > now() - interval '1 hour') >= 6 THEN RETURN NULL; END IF;
    INSERT INTO auth.sign_in_codes (account_id, code_hash, expires_at) VALUES (p.account_id, p_code, now() + interval '5 minutes');
    RETURN jsonb_build_object('email', p.email, 'clinic', p.organisation, 'tenantId', p.tenant_id);
END $$;

-- The account whose code this is; NULL: wrong, used or too old. A wrong one counts like a wrong password.
CREATE OR REPLACE FUNCTION sys.auth_email_code_use(p_email text, p_code bytea) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v uuid;
BEGIN
    SELECT p.account_id INTO v FROM auth.people p WHERE p.realm = 'staff' AND p.email = lower(btrim(p_email)) AND p.active AND NOT p.temporary;
    IF v IS NULL THEN RETURN NULL; END IF;
    PERFORM 1 FROM auth.accounts WHERE id = v AND (locked_until IS NULL OR locked_until <= now()) FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF EXISTS (SELECT 1 FROM auth.sign_in_codes WHERE account_id = v AND code_hash = p_code AND used_at IS NULL AND expires_at > now() AND attempts < 5) THEN
        UPDATE auth.sign_in_codes SET used_at = now() WHERE account_id = v AND used_at IS NULL;
        RETURN v;
    END IF;
    UPDATE auth.sign_in_codes SET attempts = attempts + 1 WHERE account_id = v AND used_at IS NULL AND expires_at > now();
    PERFORM sys.auth_failed(v);
    RETURN NULL;
END $$;

-- ---- Two-step sign-in -------------------------------------------------------------------

-- The account behind an open challenge, for the API to check the code against.
CREATE OR REPLACE FUNCTION sys.auth_challenge_get(p_realm text, p_challenge bytea) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v jsonb;
BEGIN
    SELECT jsonb_build_object('accountId', a.id, 'secret', a.totp_secret, 'confirmed', a.totp_confirmed_at IS NOT NULL)
      INTO v
      FROM auth.one_time_tokens t JOIN auth.accounts a ON a.id = t.account_id JOIN auth.people p ON p.account_id = a.id
     WHERE t.token_hash = p_challenge AND t.kind = 'sign_in' AND t.used_at IS NULL AND t.expires_at > now()
       AND p.realm = p_realm AND p.active AND p.blocked IS NULL AND (a.locked_until IS NULL OR a.locked_until <= now());
    IF v IS NULL THEN
        RAISE EXCEPTION 'Please sign in again' USING ERRCODE = 'RC401', HINT = 'challenge_expired';
    END IF;
    RETURN v;
END $$;

-- Stores a secret that is not confirmed yet. Never replaces a confirmed one.
CREATE OR REPLACE FUNCTION sys.auth_totp_start(p_account uuid, p_secret text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    UPDATE auth.accounts SET totp_secret = p_secret, totp_last_step = 0 WHERE id = p_account AND totp_confirmed_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Two-step sign-in is already on' USING ERRCODE = 'RC409', HINT = 'totp_active';
    END IF;
END $$;

-- Accepts a code the API has verified (p_step: its time step), or a recovery code.
-- False if it was used before. p_recovery_codes: the new set, when this confirms the setup.
CREATE OR REPLACE FUNCTION auth.accept_code(p_account uuid, p_step bigint, p_recovery bytea, p_recovery_codes bytea[]) RETURNS boolean
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_confirmed boolean;
BEGIN
    SELECT totp_confirmed_at IS NOT NULL INTO v_confirmed FROM auth.accounts WHERE id = p_account FOR UPDATE;
    IF p_step IS NULL THEN
        UPDATE auth.recovery_codes SET used_at = now() WHERE account_id = p_account AND code_hash = p_recovery AND used_at IS NULL;
        IF NOT FOUND OR NOT v_confirmed THEN RETURN false; END IF;
        PERFORM auth.log(p_account, 'auth.recovery_code_used');
        RETURN true;
    END IF;
    UPDATE auth.accounts SET totp_last_step = p_step WHERE id = p_account AND totp_secret IS NOT NULL AND totp_last_step < p_step;
    IF NOT FOUND THEN RETURN false; END IF;
    IF NOT v_confirmed THEN
        IF coalesce(cardinality(p_recovery_codes), 0) = 0 THEN
            RAISE EXCEPTION 'Recovery codes are missing';
        END IF;
        UPDATE auth.accounts SET totp_confirmed_at = now() WHERE id = p_account;
        DELETE FROM auth.recovery_codes WHERE account_id = p_account;
        INSERT INTO auth.recovery_codes (account_id, code_hash) SELECT p_account, unnest(p_recovery_codes);
        PERFORM auth.log(p_account, 'auth.two_step_on');
    END IF;
    RETURN true;
END $$;

-- The same code or recovery code, asked for again before something that cannot be undone. Also works only once.
CREATE OR REPLACE FUNCTION sys.auth_code_use(p_realm text, p_subject uuid, p_step bigint, p_recovery bytea) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce((SELECT auth.accept_code(a.id, p_step, p_recovery, NULL) FROM auth.accounts a WHERE a.id = auth.account_of(p_realm, p_subject) AND a.totp_confirmed_at IS NOT NULL), false)
$$;

-- Last step of a sign-in with a code. NULL: the code was used before.
CREATE OR REPLACE FUNCTION sys.auth_challenge_passed(p_challenge bytea, p_step bigint, p_recovery bytea, p_recovery_codes bytea[],
                                                     p_refresh_hash bytea, p_device text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_account uuid;
BEGIN
    SELECT account_id INTO v_account FROM auth.one_time_tokens
     WHERE token_hash = p_challenge AND kind = 'sign_in' AND used_at IS NULL AND expires_at > now() FOR UPDATE;
    IF v_account IS NULL OR NOT auth.accept_code(v_account, p_step, p_recovery, p_recovery_codes) THEN RETURN NULL; END IF;
    UPDATE auth.one_time_tokens SET used_at = now() WHERE token_hash = p_challenge;
    RETURN auth.open_session(v_account, p_refresh_hash, p_device);
END $$;

CREATE OR REPLACE FUNCTION sys.auth_totp_get(p_realm text, p_subject uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT jsonb_build_object('accountId', a.id, 'secret', a.totp_secret, 'confirmed', a.totp_confirmed_at IS NOT NULL,
             'required', p_realm = 'platform' OR auth.clinic_requires_two_step(p_subject),
             'recoveryCodesLeft', (SELECT count(*) FROM auth.recovery_codes c WHERE c.account_id = a.id AND c.used_at IS NULL))
    FROM auth.accounts a WHERE a.id = auth.account_of(p_realm, p_subject)
$$;

CREATE OR REPLACE FUNCTION sys.auth_totp_confirm(p_realm text, p_subject uuid, p_step bigint, p_recovery_codes bytea[]) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$ SELECT auth.accept_code(auth.account_of(p_realm, p_subject), p_step, NULL, p_recovery_codes) $$;

CREATE OR REPLACE FUNCTION auth.clear_totp(p_account uuid) RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    UPDATE auth.accounts SET totp_secret = NULL, totp_confirmed_at = NULL, totp_last_step = 0 WHERE id = p_account;
    DELETE FROM auth.recovery_codes WHERE account_id = p_account;
END $$;

-- Staff only: platform admins cannot be without it.
CREATE OR REPLACE FUNCTION sys.auth_totp_off(p_subject uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v uuid := auth.account_of('staff', p_subject);
BEGIN
    IF auth.clinic_requires_two_step(p_subject) THEN
        RAISE EXCEPTION 'Your clinic requires two-step sign-in for your role' USING ERRCODE = 'RC403', HINT = 'two_step_required';
    END IF;
    PERFORM auth.clear_totp(v);
    PERFORM auth.log(v, 'auth.two_step_off');
END $$;

-- ---- Sessions ------------------------------------------------------------------------------

-- Swaps a refresh token for a new one. NULL: sign in again. Using a token that was
-- already swapped means it was copied, so the whole session ends. One exception: a page
-- reloaded at the wrong moment never receives its new token, so for 10 seconds the old
-- one still works, and the token it never received stops working.
CREATE OR REPLACE FUNCTION sys.auth_session_rotate(p_realm text, p_old bytea, p_new bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE t auth.refresh_tokens%ROWTYPE; s auth.sessions%ROWTYPE;
BEGIN
    SELECT s2.* INTO s FROM auth.sessions s2 JOIN auth.refresh_tokens r ON r.session_id = s2.id
      JOIN auth.people p ON p.account_id = s2.account_id
     WHERE r.token_hash = p_old AND p.realm = p_realm AND p.active AND p.blocked IS NULL FOR UPDATE OF s2;
    IF NOT FOUND OR s.ended_at IS NOT NULL OR s.expires_at <= now() THEN RETURN NULL; END IF;
    -- Read after the session is locked: another request may just have swapped it.
    SELECT * INTO t FROM auth.refresh_tokens WHERE token_hash = p_old;
    IF t.rotated_at <= now() - interval '10 seconds' THEN
        UPDATE auth.sessions SET ended_at = now(), ended_reason = 'token_reused' WHERE id = s.id;
        PERFORM auth.log(s.account_id, 'auth.token_reused');
        RETURN NULL;
    END IF;
    UPDATE auth.refresh_tokens SET rotated_at = CASE WHEN token_hash = p_old THEN coalesce(rotated_at, now()) ELSE '-infinity' END
     WHERE session_id = s.id AND (rotated_at IS NULL OR token_hash = p_old);
    INSERT INTO auth.refresh_tokens (token_hash, session_id) VALUES (p_new, s.id);
    UPDATE auth.sessions SET last_seen_at = now(), ip = core.current_ip(), expires_at = least(now() + auth.idle_time(p_realm), ends_at)
     WHERE id = s.id;
    RETURN auth.session_json(s.id);
END $$;

-- Asked on every request (with a short cache): sign-out, suspension and disabling act at once.
CREATE OR REPLACE FUNCTION sys.auth_session_active(p_realm text, p_session uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT EXISTS (SELECT 1 FROM auth.sessions s JOIN auth.people p ON p.account_id = s.account_id
                    WHERE s.id = p_session AND s.ended_at IS NULL AND s.expires_at > now()
                      AND p.realm = p_realm AND p.active AND p.blocked IS NULL)
$$;

-- Why a session is over, for the sign-in page of the device that still holds its token. Only what that person may read.
CREATE OR REPLACE FUNCTION sys.auth_session_why(p_realm text, p_refresh bytea) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE WHEN s.ended_reason = 'replaced' THEN 'replaced' ELSE 'ended' END FROM auth.refresh_tokens r JOIN auth.sessions s ON s.id = r.session_id JOIN auth.people p ON p.account_id = s.account_id
     WHERE r.token_hash = p_refresh AND p.realm = p_realm
$$;

CREATE OR REPLACE FUNCTION sys.auth_sign_out(p_realm text, p_refresh_hash bytea) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_account uuid;
BEGIN
    UPDATE auth.sessions s SET ended_at = now(), ended_reason = 'signed_out'
      FROM auth.refresh_tokens r, auth.people p
     WHERE r.token_hash = p_refresh_hash AND s.id = r.session_id AND p.account_id = s.account_id AND p.realm = p_realm AND s.ended_at IS NULL
    RETURNING s.account_id INTO v_account;
    IF FOUND THEN PERFORM auth.log(v_account, 'auth.signed_out'); END IF;
END $$;

CREATE OR REPLACE FUNCTION sys.auth_session_list(p_realm text, p_subject uuid, p_current uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'device', s.device, 'ip', host(s.ip), 'createdAt', s.created_at,
                                                 'lastSeenAt', s.last_seen_at, 'current', s.id = p_current) ORDER BY s.id = p_current DESC, s.last_seen_at DESC), '[]')
    FROM auth.sessions s WHERE s.account_id = auth.account_of(p_realm, p_subject) AND s.ended_at IS NULL AND s.expires_at > now()
$$;

CREATE OR REPLACE FUNCTION sys.auth_sessions_end_all(p_realm text, p_subject uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v uuid := auth.account_of(p_realm, p_subject);
BEGIN
    PERFORM auth.end_sessions(v, 'signed_out');
    PERFORM auth.log(v, 'auth.signed_out_everywhere');
END $$;

CREATE OR REPLACE FUNCTION sys.auth_session_end(p_realm text, p_subject uuid, p_session uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v uuid := auth.account_of(p_realm, p_subject);
BEGIN
    UPDATE auth.sessions SET ended_at = now(), ended_reason = 'ended_by_user' WHERE id = p_session AND account_id = v AND ended_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Session not found' USING ERRCODE = 'RC404', HINT = 'not_found';
    END IF;
    PERFORM auth.log(v, 'auth.session_ended');
END $$;

-- ---- Invitations and password reset ------------------------------------------------------------

-- Returns who to write to, or NULL. The API answers the same either way (P-5).
CREATE OR REPLACE FUNCTION sys.auth_reset_request(p_realm text, p_email text, p_token_hash bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p auth.people%ROWTYPE;
BEGIN
    SELECT * INTO p FROM auth.people x WHERE realm = p_realm AND email = lower(btrim(p_email)) AND active AND blocked IS NULL
       AND NOT EXISTS (SELECT 1 FROM core.users u WHERE u.id = x.subject_id AND u.support_until IS NOT NULL); -- a guest never has a password
    IF NOT FOUND THEN RETURN NULL; END IF;
    PERFORM 1 FROM auth.accounts WHERE id = p.account_id FOR UPDATE;
    IF (SELECT count(*) FROM auth.one_time_tokens WHERE account_id = p.account_id AND kind = 'password_reset' AND created_at > now() - interval '1 hour') >= 3 THEN RETURN NULL; END IF;
    PERFORM auth.issue_token(p.account_id, 'password_reset', p_token_hash, interval '30 minutes');
    RETURN jsonb_build_object('email', p.email, 'fullName', p.full_name);
END $$;

CREATE OR REPLACE FUNCTION auth.link_account(p_realm text, p_token_hash bytea, OUT account_id uuid, OUT kind text) RETURNS record
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    SELECT t.account_id, t.kind INTO account_id, kind
      FROM auth.one_time_tokens t JOIN auth.people p ON p.account_id = t.account_id
     WHERE t.token_hash = p_token_hash AND t.kind IN ('invitation', 'password_reset', 'new_password') AND t.used_at IS NULL AND t.expires_at > now()
       AND p.realm = p_realm AND CASE t.kind WHEN 'invitation' THEN p.status = 'invited' WHEN 'new_password' THEN p.temporary ELSE p.status = 'active' END
       FOR UPDATE OF t;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'This link has expired or was already used' USING ERRCODE = 'RC404', HINT = 'link_expired';
    END IF;
END $$;

CREATE OR REPLACE FUNCTION sys.auth_link_get(p_realm text, p_token_hash bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE l record;
BEGIN
    l := auth.link_account(p_realm, p_token_hash);
    RETURN (SELECT jsonb_build_object('kind', l.kind, 'email', p.email, 'fullName', p.full_name, 'organisation', p.organisation)
              FROM auth.people p WHERE p.account_id = l.account_id);
END $$;

-- Sets the password behind an invitation, a reset link or a temporary password, ends every session, and returns the account.
CREATE OR REPLACE FUNCTION sys.auth_password_set(p_realm text, p_token_hash bytea, p_password_hash text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE l record;
BEGIN
    l := auth.link_account(p_realm, p_token_hash);
    UPDATE auth.accounts SET password_hash = p_password_hash, password_temporary_until = NULL, password_changed_at = now(), failed_count = 0, locked_until = NULL
     WHERE id = l.account_id;
    UPDATE auth.one_time_tokens SET used_at = now() WHERE account_id = l.account_id AND used_at IS NULL;
    UPDATE core.users u SET status = 'active' FROM auth.accounts a WHERE a.id = l.account_id AND u.id = a.user_id AND u.status = 'invited';
    UPDATE core.platform_admins p SET status = 'active' FROM auth.accounts a WHERE a.id = l.account_id AND p.id = a.admin_id AND p.status = 'invited';
    PERFORM auth.end_sessions(l.account_id, 'password_reset');
    PERFORM auth.log(l.account_id, CASE l.kind WHEN 'invitation' THEN 'auth.invitation_accepted' WHEN 'new_password' THEN 'auth.password_changed' ELSE 'auth.password_reset' END);
    RETURN l.account_id;
END $$;

-- The API has checked the current password. Every other session ends.
CREATE OR REPLACE FUNCTION sys.auth_password_change(p_realm text, p_subject uuid, p_password_hash text, p_keep uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v uuid := auth.account_of(p_realm, p_subject);
BEGIN
    UPDATE auth.accounts SET password_hash = p_password_hash, password_temporary_until = NULL, password_changed_at = now(), failed_count = 0, locked_until = NULL WHERE id = v;
    UPDATE auth.one_time_tokens SET used_at = now() WHERE account_id = v AND used_at IS NULL;
    PERFORM auth.end_sessions(v, 'password_changed', p_keep);
    PERFORM auth.log(v, 'auth.password_changed');
END $$;

COMMIT;
