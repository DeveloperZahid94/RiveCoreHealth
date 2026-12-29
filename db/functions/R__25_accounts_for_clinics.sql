-- =============================================================================
-- The only doors from clinic functions to the auth schema (docs 2.1, decision 20).
-- SECURITY DEFINER, owned by rivecore_owner. Each one acts ONLY on a person of the current
-- clinic and checks that itself; the calling app function has checked the permission.
-- They never return a password hash, secret or token. Repeatable. Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;

CREATE OR REPLACE FUNCTION auth.clinic_person(p_user uuid) RETURNS auth.people
LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p auth.people%ROWTYPE;
BEGIN
    SELECT * INTO p FROM auth.people WHERE realm = 'staff' AND subject_id = p_user AND tenant_id = core.current_tenant();
    IF NOT FOUND THEN RAISE EXCEPTION 'Person not found' USING ERRCODE = 'RC404', HINT = 'not_found'; END IF;
    RETURN p;
END $$;

-- (Re)invites someone who has not joined yet. Returns what the email needs.
CREATE OR REPLACE FUNCTION core.account_invite(p_user uuid, p_invitation bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p auth.people%ROWTYPE;
BEGIN
    INSERT INTO auth.accounts (user_id)
    SELECT id FROM core.users WHERE id = p_user AND tenant_id = core.current_tenant() ON CONFLICT (user_id) DO NOTHING;
    p := auth.clinic_person(p_user);
    IF p.status <> 'invited' THEN
        RAISE EXCEPTION 'There is no open invitation for this person' USING ERRCODE = 'RC404', HINT = 'not_found';
    END IF;
    PERFORM auth.issue_token(p.account_id, 'invitation', p_invitation, interval '7 days');
    RETURN jsonb_build_object('id', p_user, 'email', p.email, 'fullName', p.full_name, 'organisation', p.organisation);
END $$;

-- A password given by hand, for somebody who has not joined or cannot get in. It replaces the old one, every
-- open link and session, and works for 7 days. The caller has checked that it is not the caller's own account.
CREATE OR REPLACE FUNCTION core.account_temporary_password(p_user uuid, p_password_hash text) RETURNS timestamptz
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE p auth.people%ROWTYPE; v_until timestamptz := now() + interval '7 days';
BEGIN
    INSERT INTO auth.accounts (user_id)
    SELECT id FROM core.users WHERE id = p_user AND tenant_id = core.current_tenant() ON CONFLICT (user_id) DO NOTHING;
    p := auth.clinic_person(p_user);
    IF p.status = 'disabled' THEN
        RAISE EXCEPTION 'Enable this person first' USING ERRCODE = 'RC409', HINT = 'person_disabled';
    END IF;
    UPDATE auth.accounts SET password_hash = p_password_hash, password_temporary_until = v_until, password_changed_at = now(), failed_count = 0, locked_until = NULL
     WHERE id = p.account_id;
    PERFORM core.account_end_sessions(p_user, 'temporary_password');
    RETURN v_until;
END $$;

CREATE OR REPLACE FUNCTION core.account_end_sessions(p_user uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v uuid := (auth.clinic_person(p_user)).account_id;
BEGIN
    PERFORM auth.end_sessions(v, p_reason);
    UPDATE auth.one_time_tokens SET used_at = now() WHERE account_id = v AND used_at IS NULL;
END $$;

-- For someone who lost the phone and the recovery codes.
CREATE OR REPLACE FUNCTION core.account_clear_two_step(p_user uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v uuid := (auth.clinic_person(p_user)).account_id;
BEGIN
    PERFORM auth.clear_totp(v);
    PERFORM auth.end_sessions(v, 'two_step_reset');
END $$;

-- joined: has a password they chose themselves.
DROP FUNCTION IF EXISTS core.account_states(); -- it had no last column before
CREATE FUNCTION core.account_states() RETURNS TABLE (user_id uuid, joined boolean, two_step boolean, last_sign_in_at timestamptz, temporary_until timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT p.subject_id, a.password_hash IS NOT NULL AND a.password_temporary_until IS NULL, a.totp_confirmed_at IS NOT NULL, a.last_sign_in_at, a.password_temporary_until
    FROM auth.people p JOIN auth.accounts a ON a.id = p.account_id
    WHERE p.realm = 'staff' AND p.tenant_id = core.current_tenant()
$$;

COMMIT;
