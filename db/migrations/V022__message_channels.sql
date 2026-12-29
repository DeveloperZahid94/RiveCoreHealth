-- =============================================================================
-- V022: email and WhatsApp services of one clinic (docs 2.12), set by the Super Admin; messages by
-- WhatsApp next to email; "your appointment is confirmed"; staff sign-in with a code by email.
-- Run as rivecore_owner.
-- =============================================================================
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM meta.schema_migrations WHERE version = '022') THEN
        RAISE EXCEPTION 'Migration V022 is already applied';
    END IF;
END $$;

-- No row for email: it goes through the platform's own mail server. No row for WhatsApp: there is none.
CREATE TABLE core.message_channels (
    tenant_id     uuid        NOT NULL REFERENCES core.tenants (id),
    channel       text        NOT NULL CHECK (channel IN ('email', 'whatsapp')),
    provider      text        NOT NULL,
    config        jsonb       NOT NULL DEFAULT '{}', -- sender, address of the service, templates; never a secret
    sealed        text,       -- the key or password, encrypted by the API and bound to this clinic and channel
    hint          text        CHECK (length(hint) <= 4), -- its last characters, to recognise it
    enabled       boolean     NOT NULL DEFAULT true,
    kinds         text[],     -- the messages it can send; NULL: all
    sign_in_codes boolean     NOT NULL DEFAULT true, -- email: staff may sign in with a code
    sent_at       timestamptz, -- how it goes; not a change of the settings
    failed_at     timestamptz,
    error         text        CHECK (length(error) <= 40),
    version       int         NOT NULL DEFAULT 1,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, channel),
    CHECK (CASE channel WHEN 'email' THEN provider IN ('platform', 'smtp', 'brevo', 'sendgrid', 'mailgun', 'postmark', 'resend') ELSE provider IN ('meta', 'twilio') END),
    CHECK (sealed IS NOT NULL OR provider IN ('platform', 'smtp'))
);
CREATE TRIGGER message_channels_touch BEFORE UPDATE OF provider, config, sealed, enabled, sign_in_codes ON core.message_channels FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
CALL core.isolate_table('core.message_channels');
-- A clinic function may know that a channel is there, never its key or its account.
GRANT SELECT (tenant_id, channel, enabled, kinds) ON core.message_channels TO rivecore_exec;

-- WhatsApp only to who agreed to it.
ALTER TABLE patient.patients ADD COLUMN wants_whatsapp boolean NOT NULL DEFAULT false;

ALTER TABLE core.notifications
    ADD COLUMN channel text NOT NULL DEFAULT 'email' CHECK (channel IN ('email', 'whatsapp')),
    ADD COLUMN error   text CHECK (length(error) <= 40),
    DROP CONSTRAINT notifications_kind_check,
    ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('booked', 'confirmed', 'requested', 'moved', 'cancelled', 'reminder', 'day_sheet', 'stock', 'recall'));
DROP INDEX core.notifications_reminder_uq, core.notifications_recall_uq;
CREATE UNIQUE INDEX notifications_reminder_uq ON core.notifications (tenant_id, appointment_id, starts_at, hours_before, channel) WHERE kind = 'reminder';
CREATE UNIQUE INDEX notifications_recall_uq   ON core.notifications (tenant_id, recall_id, day, channel) WHERE kind = 'recall';

-- Six digits instead of the password. Not the codes of the portal: those open another kind of session.
CREATE TABLE auth.sign_in_codes (
    id         uuid        PRIMARY KEY DEFAULT uuidv7(),
    account_id uuid        NOT NULL REFERENCES auth.accounts (id) ON DELETE CASCADE,
    code_hash  bytea       NOT NULL CHECK (length(code_hash) = 32),
    attempts   int         NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    used_at    timestamptz
);
CREATE INDEX sign_in_codes_account_idx ON auth.sign_in_codes (account_id, created_at DESC);

INSERT INTO meta.schema_migrations (version, name) VALUES ('022', 'message_channels');
COMMIT;
