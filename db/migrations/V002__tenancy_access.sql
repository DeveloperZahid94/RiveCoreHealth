-- =============================================================================
-- V002: plans, modules, tenants, branches, staff, roles, audit log, outbox.
-- Credentials and sessions arrive with sign-in (Phase 1).
-- Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '002') THEN
        RAISE EXCEPTION 'Migration V002 is already applied';
    END IF;
END $$;

-- ---- Platform reference data (not tenant-owned) ------------------------------
CREATE TABLE core.features (
    code        text PRIMARY KEY CHECK (code ~ '^[a-z_]+$'),
    name        text NOT NULL
);
CREATE TABLE core.subscription_plans (
    code            text        PRIMARY KEY CHECK (code ~ '^[a-z_]+$'),
    name            text        NOT NULL,
    max_branches    int         NOT NULL CHECK (max_branches > 0),
    max_staff       int         NOT NULL CHECK (max_staff > 0),
    max_storage_mb  int         NOT NULL CHECK (max_storage_mb > 0),
    is_active       boolean     NOT NULL DEFAULT true
);
CREATE TABLE core.plan_features (
    plan_code       text NOT NULL REFERENCES core.subscription_plans (code) ON DELETE CASCADE,
    feature_code    text NOT NULL REFERENCES core.features (code),
    PRIMARY KEY (plan_code, feature_code)
);
CREATE TABLE core.permissions (
    code        text PRIMARY KEY CHECK (code ~ '^[a-z]+\.[a-z_]+$'),
    description text NOT NULL
);
CREATE TABLE core.roles (
    code        text PRIMARY KEY CHECK (code ~ '^[a-z_]+$'),
    name        text NOT NULL
);
CREATE TABLE core.role_permissions (
    role_code       text NOT NULL REFERENCES core.roles (code) ON DELETE CASCADE,
    permission_code text NOT NULL REFERENCES core.permissions (code) ON DELETE CASCADE,
    PRIMARY KEY (role_code, permission_code)
);

-- ---- Tenants: one clinic business each ----------------------------------------
CREATE TABLE core.tenants (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    name        text        NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
    slug        text        NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$'),
    status      text        NOT NULL DEFAULT 'trial'
                            CHECK (status IN ('trial', 'active', 'past_due', 'read_only', 'suspended', 'closed')),
    plan_code   text        NOT NULL REFERENCES core.subscription_plans (code),
    currency    text        NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    locale      text        NOT NULL DEFAULT 'en',
    theme       text        NOT NULL DEFAULT 'teal' CHECK (theme ~ '^[a-z_]+$'),
    settings    jsonb       NOT NULL DEFAULT '{}',
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    version     int         NOT NULL DEFAULT 1
);
CREATE TRIGGER tenants_touch BEFORE UPDATE ON core.tenants FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('core.tenants', 'id');

-- Per-clinic exceptions to the plan's modules.
CREATE TABLE core.tenant_features (
    tenant_id       uuid        NOT NULL REFERENCES core.tenants (id),
    feature_code    text        NOT NULL REFERENCES core.features (code),
    enabled         boolean     NOT NULL,
    updated_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, feature_code)
);
CALL core.isolate_table('core.tenant_features');

CREATE TABLE core.branches (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL REFERENCES core.tenants (id),
    name        text        NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
    timezone    text        NOT NULL,
    phone       text        CHECK (length(phone) <= 40),
    email       text        CHECK (length(email) <= 254),
    address     text        CHECK (length(address) <= 500),
    archived_at timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now(),
    created_by  uuid,
    updated_at  timestamptz NOT NULL DEFAULT now(),
    updated_by  uuid,
    version     int         NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX branches_name_uq ON core.branches (tenant_id, lower(name)) WHERE archived_at IS NULL;
CREATE TRIGGER branches_touch BEFORE UPDATE ON core.branches FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('core.branches');

-- ---- Staff. A person belongs to exactly one tenant and may hold several roles --
CREATE TABLE core.users (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL REFERENCES core.tenants (id),
    email       text        NOT NULL CHECK (email = lower(email) AND length(email) <= 254 AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
    full_name   text        NOT NULL CHECK (length(full_name) BETWEEN 1 AND 120),
    status      text        NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active', 'disabled')),
    archived_at timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    version     int         NOT NULL DEFAULT 1,
    UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX users_email_uq ON core.users (email) WHERE archived_at IS NULL;
CREATE TRIGGER users_touch BEFORE UPDATE ON core.users FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('core.users');

CREATE TABLE core.user_roles (
    tenant_id   uuid NOT NULL,
    user_id     uuid NOT NULL,
    role_code   text NOT NULL REFERENCES core.roles (code),
    PRIMARY KEY (tenant_id, user_id, role_code),
    FOREIGN KEY (tenant_id, user_id) REFERENCES core.users (tenant_id, id)
);
CALL core.isolate_table('core.user_roles');

CREATE TABLE core.user_branches (
    tenant_id   uuid NOT NULL,
    user_id     uuid NOT NULL,
    branch_id   uuid NOT NULL,
    PRIMARY KEY (tenant_id, user_id, branch_id),
    FOREIGN KEY (tenant_id, user_id)   REFERENCES core.users (tenant_id, id),
    FOREIGN KEY (tenant_id, branch_id) REFERENCES core.branches (tenant_id, id)
);
CREATE INDEX user_branches_branch_idx ON core.user_branches (tenant_id, branch_id);
CALL core.isolate_table('core.user_branches');

-- ---- Audit log: append-only ----------------------------------------------------
CREATE TABLE core.audit_log (
    id          uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id   uuid        NOT NULL REFERENCES core.tenants (id),
    branch_id   uuid,
    actor_type  text        NOT NULL CHECK (actor_type IN ('user', 'patient', 'platform_admin', 'system')),
    actor_id    uuid,
    action      text        NOT NULL,
    entity_type text        NOT NULL,
    entity_id   uuid,
    changes     jsonb       NOT NULL DEFAULT '{}',
    ip          inet,
    request_id  text,
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, branch_id) REFERENCES core.branches (tenant_id, id)
);
CREATE INDEX audit_log_time_idx   ON core.audit_log (tenant_id, created_at DESC);
CREATE INDEX audit_log_entity_idx ON core.audit_log (tenant_id, entity_type, entity_id);
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON core.audit_log
    FOR EACH ROW EXECUTE FUNCTION core.tg_append_only();
CALL core.isolate_table('core.audit_log');

-- ---- Outbox: events for realtime and jobs. IDs and statuses only (P-1) -----------
CREATE TABLE core.outbox (
    id           uuid        PRIMARY KEY DEFAULT uuidv7(),
    tenant_id    uuid        NOT NULL REFERENCES core.tenants (id),
    branch_id    uuid,
    event        text        NOT NULL CHECK (event ~ '^[a-z_]+\.[a-z_]+$'),
    payload      jsonb       NOT NULL DEFAULT '{}',
    created_at   timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz,
    UNIQUE (tenant_id, id),
    FOREIGN KEY (tenant_id, branch_id) REFERENCES core.branches (tenant_id, id)
);
CREATE INDEX outbox_pending_idx ON core.outbox (id) WHERE published_at IS NULL;
CALL core.isolate_table('core.outbox');

-- ---- What the app and portal functions may touch (still subject to RLS) ----------
GRANT SELECT ON core.features, core.subscription_plans, core.plan_features,
                core.permissions, core.roles, core.role_permissions, core.tenant_features TO rivecore_exec;
GRANT SELECT, UPDATE         ON core.tenants TO rivecore_exec;
GRANT SELECT, INSERT, UPDATE ON core.branches, core.users TO rivecore_exec;
-- Un-assigning a role or branch is recorded in the audit log, so the link itself may go.
GRANT SELECT, INSERT, DELETE ON core.user_roles, core.user_branches TO rivecore_exec;
GRANT SELECT, INSERT         ON core.audit_log TO rivecore_exec;
GRANT INSERT                 ON core.outbox TO rivecore_exec;

INSERT INTO meta.schema_migrations (version, name) VALUES ('002', 'tenancy_access');
COMMIT;
