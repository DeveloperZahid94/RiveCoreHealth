-- =============================================================================
-- V003: sign-in, platform admins, clinic categories, per-clinic limits.
-- Credentials live in their own schema, `auth`, which rivecore_exec cannot use: no
-- clinic or portal function can ever read a password hash, a token or a two-step secret.
-- Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '003') THEN
        RAISE EXCEPTION 'Migration V003 is already applied';
    END IF;
END $$;

-- ---- Platform team (no tenant) -------------------------------------------------
CREATE TABLE core.platform_admins (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    email       text        NOT NULL UNIQUE CHECK (email = lower(email) AND length(email) <= 254 AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
    full_name   text        NOT NULL CHECK (length(full_name) BETWEEN 1 AND 120),
    role        text        NOT NULL CHECK (role IN ('super_admin', 'support', 'billing')),
    status      text        NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'disabled')),
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    version     int         NOT NULL DEFAULT 1
);
CREATE TRIGGER platform_admins_touch BEFORE UPDATE ON core.platform_admins FOR EACH ROW EXECUTE FUNCTION core.tg_touch();

-- Every platform action. Append-only. No foreign keys: it outlives a deleted clinic.
CREATE TABLE core.platform_audit (
    id           uuid        PRIMARY KEY DEFAULT uuidv7(),
    admin_id     uuid,       -- NULL: the command line
    about_tenant uuid,
    action       text        NOT NULL,
    entity_type  text        NOT NULL,
    entity_id    uuid,
    changes      jsonb       NOT NULL DEFAULT '{}',
    ip           inet,
    request_id   text,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_audit_tenant_idx ON core.platform_audit (about_tenant, id DESC);
CREATE TRIGGER platform_audit_append_only BEFORE UPDATE OR DELETE ON core.platform_audit
    FOR EACH ROW EXECUTE FUNCTION core.tg_append_only();

-- ---- Credentials ----------------------------------------------------------------
CREATE SCHEMA auth;

-- One per person who signs in with a password: a staff user or a platform admin.
CREATE TABLE auth.accounts (
    id                  uuid        PRIMARY KEY DEFAULT uuidv7(),
    user_id             uuid        UNIQUE REFERENCES core.users (id),
    admin_id            uuid        UNIQUE REFERENCES core.platform_admins (id),
    password_hash       text        CHECK (password_hash LIKE '$argon2id$%'),
    password_changed_at timestamptz,
    failed_count        int         NOT NULL DEFAULT 0,
    locked_until        timestamptz,
    totp_secret         text,       -- encrypted by the API; the key is not in the database
    totp_confirmed_at   timestamptz,
    totp_last_step      bigint      NOT NULL DEFAULT 0, -- a code works once
    last_sign_in_at     timestamptz,
    CHECK (num_nonnulls(user_id, admin_id) = 1),
    CHECK (totp_confirmed_at IS NULL OR totp_secret IS NOT NULL)
);
CREATE TABLE auth.recovery_codes (
    account_id  uuid        NOT NULL REFERENCES auth.accounts (id) ON DELETE CASCADE,
    code_hash   bytea       NOT NULL,
    used_at     timestamptz,
    PRIMARY KEY (account_id, code_hash)
);
-- One sign-in on one device. Its id is the `sid` in the access token.
CREATE TABLE auth.sessions (
    id           uuid        PRIMARY KEY DEFAULT uuidv7(),
    account_id   uuid        NOT NULL REFERENCES auth.accounts (id) ON DELETE CASCADE,
    device       text        CHECK (length(device) <= 300),
    ip           inet,
    created_at   timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now(),
    expires_at   timestamptz NOT NULL, -- moves forward with use
    ends_at      timestamptz NOT NULL, -- never moves
    ended_at     timestamptz,
    ended_reason text
);
CREATE INDEX sessions_account_idx ON auth.sessions (account_id) WHERE ended_at IS NULL;
-- Refresh tokens, only as SHA-256. A rotated one stays, so that its reuse is noticed.
CREATE TABLE auth.refresh_tokens (
    token_hash  bytea       PRIMARY KEY,
    session_id  uuid        NOT NULL REFERENCES auth.sessions (id) ON DELETE CASCADE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    rotated_at  timestamptz
);
CREATE INDEX refresh_tokens_session_idx ON auth.refresh_tokens (session_id);
-- Invitation and reset links, and the step between password and code.
CREATE TABLE auth.one_time_tokens (
    token_hash  bytea       PRIMARY KEY,
    account_id  uuid        NOT NULL REFERENCES auth.accounts (id) ON DELETE CASCADE,
    kind        text        NOT NULL CHECK (kind IN ('invitation', 'password_reset', 'sign_in')),
    created_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL,
    used_at     timestamptz
);
CREATE INDEX one_time_tokens_account_idx ON auth.one_time_tokens (account_id) WHERE used_at IS NULL;

-- ---- Clinic categories ------------------------------------------------------------
CREATE TABLE core.clinic_categories (
    code         text    PRIMARY KEY CHECK (code ~ '^[a-z_]+$'),
    name         text    NOT NULL,
    feature_code text    REFERENCES core.features (code), -- the module this kind of clinic needs
    position     int     NOT NULL DEFAULT 0,
    is_active    boolean NOT NULL DEFAULT true
);
CREATE TABLE core.tenant_categories (
    tenant_id     uuid NOT NULL REFERENCES core.tenants (id),
    category_code text NOT NULL REFERENCES core.clinic_categories (code),
    PRIMARY KEY (tenant_id, category_code)
);
CALL core.isolate_table('core.tenant_categories');
GRANT SELECT ON core.clinic_categories, core.tenant_categories TO rivecore_exec;

-- ---- Modules, plans and limits ------------------------------------------------------
ALTER TABLE core.features ADD COLUMN requires text REFERENCES core.features (code); -- Pharmacy needs Inventory
ALTER TABLE core.subscription_plans
    ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN version    int         NOT NULL DEFAULT 1;
CREATE TRIGGER subscription_plans_touch BEFORE UPDATE ON core.subscription_plans FOR EACH ROW EXECUTE FUNCTION core.tg_touch();

ALTER TABLE core.tenants
    ADD COLUMN trial_ends_at     timestamptz,
    ADD COLUMN status_reason     text        CHECK (length(status_reason) <= 500),
    ADD COLUMN status_changed_at timestamptz NOT NULL DEFAULT now(),
    -- Exceptions to the plan's limits; NULL = as in the plan.
    ADD COLUMN max_branches      int         CHECK (max_branches > 0),
    ADD COLUMN max_staff         int         CHECK (max_staff > 0),
    ADD COLUMN max_storage_mb    int         CHECK (max_storage_mb > 0);

-- A clinic function may edit the clinic's profile, never its plan, status or limits.
REVOKE UPDATE ON core.tenants FROM rivecore_exec;
GRANT UPDATE (name, locale, theme, settings) ON core.tenants TO rivecore_exec;

INSERT INTO meta.schema_migrations (version, name) VALUES ('003', 'identity');
COMMIT;
