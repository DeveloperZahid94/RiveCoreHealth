-- =============================================================================
-- V014  Websites of the clinics (docs 5.11): the platform's templates. What a clinic chose and
--       wrote itself is in its settings, section "site".
-- =============================================================================
CREATE TABLE core.site_templates (
    code          text        PRIMARY KEY CHECK (code ~ '^[a-z_]{2,40}$'),
    name          text        NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
    description   text        NOT NULL DEFAULT '' CHECK (length(description) <= 300),
    design        text        NOT NULL CHECK (design IN ('smile', 'simple')), -- the page it is made with, in the web app
    look          text        NOT NULL CHECK (look ~ '^[a-z_]+$'),            -- its colours
    category_code text        REFERENCES core.clinic_categories (code),       -- empty: for every kind of clinic
    content       jsonb       NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(content) = 'object'), -- the words a clinic starts with
    position      int         NOT NULL DEFAULT 100, -- the first one that fits is what a clinic has until it chooses
    is_active     boolean     NOT NULL DEFAULT true,
    version       int         NOT NULL DEFAULT 1,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    edited_at     timestamptz -- changed in the console: the seed leaves it alone
);
CREATE TRIGGER site_templates_touch BEFORE UPDATE ON core.site_templates FOR EACH ROW EXECUTE FUNCTION core.tg_touch();
GRANT SELECT ON core.site_templates TO rivecore_exec;
