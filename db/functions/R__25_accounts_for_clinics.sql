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

CREATE OR REPLACE FUNCTION core.account_states() RETURNS TABLE (user_id uuid, joined boolean, two_step boolean, last_sign_in_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT p.subject_id, a.password_hash IS NOT NULL, a.totp_confirmed_at IS NOT NULL, a.last_sign_in_at
    FROM auth.people p JOIN auth.accounts a ON a.id = p.account_id
    WHERE p.realm = 'staff' AND p.tenant_id = core.current_tenant()
$$;

COMMIT;
